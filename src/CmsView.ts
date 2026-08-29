import {
	BasesEntry,
	BasesPropertyId,
	BasesView,
	BooleanValue,
	ListValue,
	Notice,
	QueryController,
	SliderOption,
	TFile,
	Value,
	ViewOption,
} from 'obsidian';
import {
	CmsRenderer,
	type CmsColumn,
	type CmsColumnWidthChange,
	type CmsFooterModel,
	type CmsGroup,
	type CmsModel,
	type CmsRow,
} from './cms/CmsRenderer';
import {
	automaticColorPalette,
	colorViewOptions,
	iconViewOptions,
	readAppearanceConfig,
	renderCollectionIcon,
	resolveCardColor,
	resolveEntryIcons,
	type CollectionAppearanceConfig,
} from './collection/appearance';
import { clear, emptySelection, partition, selectAll, selectVisible, setRange, toggle, type CmsSelection } from './logic/cmsSelection';
import { isPropertyColorEnabled, overrideColorsForProperty } from './settings/settings';
import { ColorAssigner, parseCustomPalette, resolveColorPalette } from './table-colors/palettes';
import { renderPropertyValue } from './ui/PropertyValueRenderer';
import { showFileMenu } from './ui/EntryInteractions';
import { writeBooleanProperty } from './ui/writeBooleanProperty';
import { RenderScheduler } from './performance/RenderScheduler';
import type ViewsPlugin from './main';

/**
 * The CMS view, per `TaskNotes/Tasks/CMS View.md`: a Bases view that turns
 * the query into a bulk-management surface instead of just a way to look at
 * notes. The pipeline the note asks for is `Base query -> Base results ->
 * CMS renderer -> SelectionManager -> ActionRunner`, and this class is the
 * `CmsView` box in that pipeline: it owns the config reads, the entries the
 * Base handed over, and the selection, and it is the only thing that ever
 * calls into `CmsApplier` to actually change anything.
 *
 * The one invariant everything else in this file exists to protect: the
 * selection is independent from the Base. It is keyed on file path, not on
 * a `BasesEntry` or a row, so a note that drops out of the current query
 * results (a filter changed underneath it) stays selected until the user
 * clears it, and every action resolves `path -> TFile` fresh at plan time
 * rather than trusting a cached entry, since Bases recreates entries on
 * every data update.
 */
export const CmsViewType = 'views-cms';

/** Same threshold `SearchView` uses: above this many rows, pagination turns
 * itself on unless the user has explicitly set it either way. */
const LARGE_RESULT_THRESHOLD = 200;

export class CmsView extends BasesView {
	type = CmsViewType;
	private readonly containerEl: HTMLElement;
	private readonly renderer: CmsRenderer;
	private readonly scheduler = new RenderScheduler(() => this.flushDataUpdate());
	private readonly entriesByPath = new Map<string, BasesEntry>();
	private selection: CmsSelection = emptySelection();
	/** The path of the row a shift-click range should extend from: the last
	 * row toggled by a plain click, cleared whenever the selection is
	 * changed some other way (select all, clear) so a stale anchor from
	 * before cannot produce a surprising range later. */
	private rangeAnchorPath: string | null = null;
	private colors: ColorAssigner | null = null;
	private displayColumns: BasesPropertyId[] = [];
	private titleProp: BasesPropertyId = 'file.name' as BasesPropertyId;
	/** Every path the current query returns, across every page, not just the
	 * one on screen: what "select all" and the footer's "not in the current
	 * results" count are measured against. */
	private allMatchingPaths: string[] = [];

	constructor(
		private readonly plugin: ViewsPlugin,
		controller: QueryController,
		scrollEl: HTMLElement,
	) {
		super(controller);
		this.containerEl = scrollEl.createDiv({ cls: 'views-cms-host' });
		this.renderer = new CmsRenderer(this.containerEl, {
			open: (path, newLeaf) => this.openPath(path, newLeaf),
			menu: (path, anchor) => this.openMenu(path, anchor),
			renderIcon: (containerEl, icons) => this.renderIcon(containerEl, icons),
			renderProperties: (containerEl, path) => this.renderProperties(containerEl, path),
			onToggleRow: (path, index, visiblePaths, shiftKey) => this.handleToggleRow(path, index, visiblePaths, shiftKey),
			onToggleAllOnPage: (checked, visiblePaths) => this.handleToggleAllOnPage(checked, visiblePaths),
			onOpenProperties: () => this.openProperties(),
			onClearSelection: () => this.setSelection(clear()),
			onSelectAllMatching: () => this.setSelection(selectAll(this.allMatchingPaths)),
			onColumnWidthChange: (change) => this.persistColumnWidth(change),
		});
		this.register(this.plugin.onPropertyColorSettingsChanged(() => this.onDataUpdated()));
	}

	onunload(): void {
		this.scheduler.cancel();
		this.renderer.destroy();
	}

	static getViewOptions(): ViewOption[] {
		return [
			{
				displayName: 'CMS',
				type: 'group',
				items: [
					{
						displayName: 'Title',
						type: 'property',
						key: 'titleProperty',
						default: 'file.name',
					},
					{
						displayName: 'Row density',
						type: 'dropdown',
						key: 'density',
						default: 'comfortable',
						options: { comfortable: 'Comfortable', compact: 'Compact' },
					},
					{
						// Below this many notes, an action can apply directly; at or
						// above it, the preview is forced open regardless. Preview is
						// still always one click away either way; this only decides
						// when it is the only path.
						displayName: 'Always preview above',
						type: 'slider',
						key: 'confirmThreshold',
						default: 25,
						min: 1,
						max: 500,
						step: 1,
						instant: false,
					} as SliderOption,
				],
			},
			{
				displayName: 'Display',
				type: 'group',
				items: [
					{
						displayName: 'Paginate',
						type: 'toggle',
						key: 'paginate',
						default: false,
					},
					{
						displayName: 'Rows per page',
						type: 'slider',
						key: 'pageSize',
						default: 50,
						min: 1,
						max: 500,
						step: 1,
						instant: false,
						shouldHide: (config: { get(key: string): unknown }) => config.get('paginate') !== true,
					} as SliderOption & { shouldHide(config: { get(key: string): unknown }): boolean },
				],
			},
			colorViewOptions('Row colors'),
			iconViewOptions(),
		];
	}

	onDataUpdated(): void {
		// A vault modify anywhere re-queries the Base and reaches here,
		// including every modify an applied batch itself causes; coalescing
		// into one scheduled rebuild is what keeps a 200-note apply from
		// triggering 200 renders, and scheduling rather than rebuilding
		// synchronously is what keeps this handler from ever touching the
		// selection itself, so a bulk apply cannot reset it mid-flight.
		this.scheduler.schedule();
	}

	private flushDataUpdate(): void {
		this.titleProp = this.config.getAsPropertyId('titleProperty') ?? ('file.name' as BasesPropertyId);
		this.displayColumns = this.config.getOrder().filter((property) => property !== this.titleProp);
		const palette = this.valuePalette();
		this.colors = palette ? new ColorAssigner(palette) : null;
		const appearance = readAppearanceConfig(this.config);
		if (this.colors) {
			for (const property of [this.titleProp, ...this.displayColumns]) {
				if (!isPropertyColorEnabled(this.plugin.settings, property)) continue;
				for (const hex of overrideColorsForProperty(this.plugin.settings.propertyValueColorOverrides, property)) {
					this.colors.reserve(property, hex);
				}
			}
		}
		this.renderer.update(this.buildModel(appearance));
	}

	private buildModel(appearance: CollectionAppearanceConfig): CmsModel {
		this.entriesByPath.clear();
		this.allMatchingPaths = [];
		const groups: CmsGroup[] = [];
		for (const group of this.data?.groupedData ?? []) {
			const rows: CmsRow[] = [];
			let rowIndex = 0;
			for (const entry of group.entries) {
				this.entriesByPath.set(entry.file.path, entry);
				this.allMatchingPaths.push(entry.file.path);
				const row = this.buildRow(entry, appearance);
				row.key = `${groups.length}:${rowIndex}:${row.path}`;
				rows.push(row);
				rowIndex += 1;
			}
			if (rows.length) groups.push({ key: group.key?.toString() ?? '', rows });
		}

		const rowCount = this.allMatchingPaths.length;
		const paginateOption = this.config.get('paginate');
		// As `SearchView.buildModel` documents: a declared option default is
		// not materialized by Bases, so `undefined` reliably means "the user
		// never touched this."
		const auto = paginateOption === undefined && rowCount > LARGE_RESULT_THRESHOLD;
		const paginate = paginateOption === true || auto;
		const density = this.stringConfig('density', 'comfortable') === 'compact' ? 'compact' : 'comfortable';

		const columnSize = this.widthMap('columnSize');
		const columns: CmsColumn[] = this.displayColumns.map((property) => ({
			id: property as string,
			label: this.config.getDisplayName(property),
			storedWidth: columnSize[property as string] ?? null,
		}));

		const { inResults, missing } = partition(this.selection, this.allMatchingPaths);
		return {
			groups,
			showGroupHeadings: groups.length > 1 || Boolean(groups[0]?.key),
			columns,
			titleLabel: this.config.getDisplayName(this.titleProp),
			titleColumnWidth: columnSize[this.titleProp as string] ?? null,
			density,
			pageSize: paginate ? this.numberOption('pageSize', 50, 1, 500) : 0,
			autoPaginated: auto,
			emptyNotice: 'This base returned no notes.',
			selectedOnPage: inResults.length,
			totalOnPage: rowCount,
			footer: this.buildFooter(missing.length),
		};
	}

	private buildFooter(missingCount: number): CmsFooterModel {
		const total = this.selection.size;
		const hasSelection = total > 0;
		let summary: string;
		if (!hasSelection) {
			summary = 'No notes selected.';
		} else if (missingCount > 0) {
			summary = `${total} selected, ${missingCount} not in the current results.`;
		} else {
			summary = `${total} selected.`;
		}
		return {
			summary,
			hasSelection,
			propertiesLabel: 'Properties',
			selectAllLabel: `Select all ${this.allMatchingPaths.length} notes`,
		};
	}

	private buildRow(entry: BasesEntry, appearance: CollectionAppearanceConfig): CmsRow {
		const title = this.rowTitle(entry);
		const path = entry.file.path;
		const palette = automaticColorPalette(appearance);
		const color = resolveCardColor(entry, appearance, title, this.app, palette, this.colors ?? undefined) ?? undefined;
		return {
			path,
			key: '',
			title,
			icons: resolveEntryIcons(this.app, entry, appearance),
			selected: this.selection.has(path),
			color,
		};
	}

	private rowTitle(entry: BasesEntry): string {
		const value = this.safeValue(entry, this.titleProp);
		const title = value === null || value === undefined ? '' : String(value).trim();
		return title || entry.file.basename;
	}

	/** A stale or renamed property in the column list must not take the view
	 * down; same guard `KanbanView.safeValue` uses for the same reason. */
	private safeValue(entry: BasesEntry, property: BasesPropertyId): Value | null {
		try {
			return entry.getValue(property);
		} catch {
			return null;
		}
	}

	private renderProperties(rowEl: HTMLElement, path: string): boolean {
		const entry = this.entriesByPath.get(path);
		if (!entry) return false;
		let hasList = false;
		for (const property of this.displayColumns) {
			const valueEl = rowEl.createDiv({ cls: 'views-cms-prop' });
			const value = this.safeValue(entry, property);
			if (value === null || value === undefined) continue;
			const isBoolean = value instanceof BooleanValue;
			if (!isBoolean && !value.toString().trim()) continue;
			if (value instanceof ListValue) hasList = true;
			const colorsEnabled = isPropertyColorEnabled(this.plugin.settings, property);
			renderPropertyValue(valueEl, value, {
				app: this.app,
				property,
				displayName: this.config.getDisplayName(property),
				valueColorPalette: colorsEnabled ? this.valuePalette() : undefined,
				valueColors: colorsEnabled ? this.colors ?? undefined : undefined,
				valueColorOverrides: colorsEnabled ? this.plugin.settings.propertyValueColorOverrides : undefined,
				onBooleanChange: property.startsWith('note.')
					? (checked) => writeBooleanProperty(this.app, entry, property, checked)
					: undefined,
			});
		}
		return hasList;
	}

	private renderIcon(containerEl: HTMLElement, icons: string[]): void {
		renderCollectionIcon(containerEl, icons, this.app);
	}

	// --- Selection ------------------------------------------------------

	private handleToggleRow(path: string, index: number, visiblePaths: readonly string[], shiftKey: boolean): void {
		if (shiftKey && this.rangeAnchorPath) {
			const anchorIndex = visiblePaths.indexOf(this.rangeAnchorPath);
			if (anchorIndex >= 0 && index >= 0) {
				this.setSelection(setRange(this.selection, visiblePaths, anchorIndex, index), false);
				return;
			}
		}
		this.setSelection(toggle(this.selection, path), false);
		this.rangeAnchorPath = path;
	}

	private handleToggleAllOnPage(checked: boolean, visiblePaths: readonly string[]): void {
		if (checked) {
			this.setSelection(selectVisible(this.selection, visiblePaths));
			return;
		}
		const next = new Set(this.selection);
		for (const path of visiblePaths) next.delete(path);
		this.setSelection(next);
	}

	/** `resetAnchor` defaults to true: any change to the selection that did
	 * not come from a plain row click (select all, clear, the header
	 * checkbox) invalidates a shift-click range in progress, since there is
	 * no longer a single "last clicked row" the user would expect it to
	 * extend from. */
	private setSelection(next: CmsSelection, resetAnchor = true): void {
		this.selection = next;
		if (resetAnchor) this.rangeAnchorPath = null;
		this.renderer.update(this.buildModel(readAppearanceConfig(this.config)));
	}

	/**
	 * The Properties panel is `CmsPropertyPanel`, added in the plan's next
	 * step (bulk property management planning against `cmsInspector.ts`).
	 * Stubbed here rather than left unreachable, so the footer's own button
	 * has something to click while that step is being built and tested
	 * against a working selection.
	 */
	private openProperties(): void {
		if (this.selection.size === 0) return;
		new Notice(`${this.selection.size} note${this.selection.size === 1 ? '' : 's'} selected. The Properties panel is not wired up yet.`);
	}

	// --- File operations, shared with Search/Kanban conventions ---------

	private fileForPath(path: string): TFile | null {
		const file = this.app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? file : null;
	}

	private openPath(path: string, newLeaf: boolean): void {
		const file = this.fileForPath(path);
		if (!file) return;
		void this.app.workspace.getLeaf(newLeaf).openFile(file);
	}

	private openMenu(path: string, anchor: HTMLElement): void {
		const file = this.fileForPath(path);
		if (!file) return;
		const rect = anchor.getBoundingClientRect();
		const event = new MouseEvent('contextmenu', { clientX: rect.left + 24, clientY: rect.bottom });
		showFileMenu(this.app, file, event);
	}

	// --- Config plumbing, same conventions as SearchView/KanbanView -----

	private persistColumnWidth(change: CmsColumnWidthChange): void {
		const key = change.kind === 'title' ? this.titleProp : (change.id as string);
		this.setStoredWidth(key, change.width);
	}

	private setStoredWidth(id: string, width: number | null): void {
		const current = this.widthMap('columnSize');
		const next = { ...current };
		if (width === null) delete next[id];
		else next[id] = width;
		this.config.set('columnSize', next);
	}

	private widthMap(key: string): Record<string, number> {
		const value = this.config.get(key);
		if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
		const result: Record<string, number> = {};
		for (const [id, width] of Object.entries(value as Record<string, unknown>)) {
			if (typeof width === 'number' && Number.isFinite(width)) result[id] = width;
		}
		return result;
	}

	private valuePalette(): string[] | undefined {
		if (!this.plugin.settings.tableColorsEnabled) return undefined;
		return resolveColorPalette(this.plugin.settings.colorPack, parseCustomPalette(this.plugin.settings.customPalette));
	}

	private stringConfig(key: string, fallback: string): string {
		const value = this.config.get(key);
		return typeof value === 'string' && value ? value : fallback;
	}

	private numberOption(key: string, fallback: number, min: number, max: number): number {
		const value = this.config.get(key);
		if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
		return Math.min(max, Math.max(min, value));
	}
}
