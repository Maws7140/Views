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
import {
	MISSING,
	planClear,
	planCreate,
	planListAdd,
	planListRemove,
	planRemove,
	planRename,
	planSet,
	type ChangePlan,
	type PlannableRenameRow,
	type PlannableRow,
} from './logic/cmsChangePlan';
import type { CmsInspectorRow } from './logic/cmsInspector';
import {
	deserializeHistoryBatch,
	invertBatch,
	pushBatch,
	serializeHistoryBatch,
	type HistoryBatch,
} from './logic/cmsHistory';
import { CmsPropertyPanel, type CmsPropertyPanelDeps } from './cms/CmsPropertyPanel';
import { CmsPreviewModal } from './cms/CmsPreviewModal';
import { CmsHistoryPanel } from './cms/CmsHistoryPanel';
import { applyChangePlan, type CmsApplyResult } from './cms/CmsApplier';
import { CMS_HISTORY_CAPS, isPropertyColorEnabled, overrideColorsForProperty } from './settings/settings';
import { ColorAssigner, parseCustomPalette, resolveColorPalette } from './table-colors/palettes';
import { renderPropertyValue } from './ui/PropertyValueRenderer';
import { showFileMenu } from './ui/EntryInteractions';
import { writeBooleanProperty } from './ui/writeBooleanProperty';
import { readRawFrontmatter } from './ui/writeProperty';
import { RenderScheduler } from './performance/RenderScheduler';
import { TaskNotesBridge } from './integrations/TaskNotesBridge';
import type ViewsPlugin from './main';
import { reportPerformance } from './performance/metrics';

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
			onOpenHistory: () => this.openHistory(),
			onColumnWidthChange: (change) => this.persistColumnWidth(change),
			onColumnOrderChange: (fromIndex, toBoundary) => this.persistColumnOrder(fromIndex, toBoundary),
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
		const startedAt = performance.now();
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
		const model = this.buildModel(appearance);
		this.renderer.update(model);
		reportPerformance('cms update', startedAt, {
			rows: this.allMatchingPaths.length,
			groups: model.groups.length,
			columns: model.columns.length,
		});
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

	private openProperties(): void {
		if (this.selection.size === 0) return;
		const rows: CmsInspectorRow[] = [];
		for (const path of this.selection) {
			const entry = this.entriesByPath.get(path);
			if (!entry) continue;
			const values = new Map<BasesPropertyId, unknown>();
			for (const property of this.displayColumns) values.set(property, this.safeValue(entry, property)?.toString() ?? null);
			rows.push({ path, values });
		}
		const deps: CmsPropertyPanelDeps = {
			properties: this.displayColumns,
			displayName: (property) => this.config.getDisplayName(property),
			rows,
			selectedCount: this.selection.size,
			planSet: (property, value) => this.planFor(property, (rows) => planSet(rows, property, parsePlainValue(value))),
			planCreate: (property, value) => this.planFor(property, (rows) => planCreate(rows, property, parsePlainValue(value))),
			planRemove: (property) => this.planFor(property, (rows) => planRemove(rows, property)),
			planClear: (property) => this.planFor(property, (rows) => planClear(rows, property)),
			planRename: (property, toProperty) => this.planRenameFor(property, normalizePropertyId(toProperty)),
			planListAdd: (property, value) => this.planFor(property, (rows) => planListAdd(rows, property, parsePlainValue(value))),
			planListRemove: (property, value) => this.planFor(property, (rows) => planListRemove(rows, property, parsePlainValue(value))),
			onPlan: (plan) => this.openPreview(plan),
		};
		new CmsPropertyPanel(this.app, deps).open();
	}

	/**
	 * Every property action follows the same shape: resolve a `TFile` per
	 * selected path (never a cached `BasesEntry`, per the plan's rule that
	 * an action must survive a note dropping out of the current results),
	 * read the property's raw frontmatter value, hand the rows to whichever
	 * pure planner the caller names, and fold in the vault-level skips
	 * (file gone, not markdown) the planner itself has no way to know about.
	 */
	private planFor(property: BasesPropertyId, plan: (rows: PlannableRow[]) => ChangePlan): ChangePlan {
		const { rows, skipped } = this.resolvePlannableRows(property);
		const result = plan(rows);
		return { ...result, skipped: [...result.skipped, ...skipped] };
	}

	private planRenameFor(fromProperty: BasesPropertyId, toProperty: BasesPropertyId): ChangePlan {
		const rows: PlannableRenameRow[] = [];
		const skipped: { path: string; reason: string }[] = [];
		for (const path of this.selection) {
			const file = this.fileForPath(path);
			if (!file) {
				skipped.push({ path, reason: 'The file could not be found.' });
				continue;
			}
			const current = readRawFrontmatter(this.app, file, fromProperty);
			const currentTarget = readRawFrontmatter(this.app, file, toProperty);
			rows.push({
				path,
				current: current === undefined ? MISSING : current,
				currentTarget: currentTarget === undefined ? MISSING : currentTarget,
			});
		}
		const result = planRename(rows, fromProperty, toProperty);
		return { ...result, skipped: [...result.skipped, ...skipped] };
	}

	/** Resolves every selected path to a live file and its current raw value
	 * for one property. A path the vault no longer has, or that resolves to
	 * something other than a markdown note, is reported as a skip rather
	 * than silently dropped, so the preview accounts for every selected
	 * note somewhere. */
	private resolvePlannableRows(property: BasesPropertyId): { rows: PlannableRow[]; skipped: { path: string; reason: string }[] } {
		const rows: PlannableRow[] = [];
		const skipped: { path: string; reason: string }[] = [];
		for (const path of this.selection) {
			const file = this.fileForPath(path);
			if (!file) {
				skipped.push({ path, reason: 'The file could not be found.' });
				continue;
			}
			if (file.extension !== 'md') {
				skipped.push({ path, reason: 'Only markdown notes can be edited.' });
				continue;
			}
			const current = readRawFrontmatter(this.app, file, property);
			rows.push({ path, current: current === undefined ? MISSING : current });
		}
		return { rows, skipped };
	}

	private openPreview(plan: ChangePlan): void {
		new CmsPreviewModal(this.app, plan, {
			onApply: () => this.applyPlan(plan),
			onCancel: () => { /* Nothing changed; there is nothing to undo. */ },
		}).open();
	}

	private applyPlan(plan: ChangePlan): void {
		if (!plan.changes.length) {
			new Notice('Nothing to apply.');
			return;
		}
		void this.runApply(plan);
	}

	/**
	 * The one call site in this view that reaches `CmsApplier`. Runs through
	 * TaskNotes when the note it touches is one it manages, the same routing
	 * `writeProperty` already gives a Kanban drag, so a bulk edit does not
	 * silently skip TaskNotes' own completion stamps and automations.
	 */
	private async runApply(plan: ChangePlan): Promise<void> {
		const taskNotes = TaskNotesBridge.resolve(this.app);
		let result: CmsApplyResult;
		try {
			result = await applyChangePlan(this.app, plan, taskNotes);
		} catch (error) {
			console.error('[Views] CMS apply failed', error);
			new Notice('Applying the change failed. See the console for details.');
			return;
		}
		await this.recordHistory(result.batch);
		new Notice(this.describeApplyResult(result));
	}

	private describeApplyResult(result: CmsApplyResult): string {
		const noteCount = new Set(result.batch.changes.map((change) => change.path)).size;
		const parts: string[] = [];
		if (noteCount) parts.push(`${noteCount} note${noteCount === 1 ? '' : 's'} updated`);
		if (result.conflicts.length) parts.push(`${result.conflicts.length} conflict${result.conflicts.length === 1 ? '' : 's'} skipped`);
		if (result.errors.length) parts.push(`${result.errors.length} error${result.errors.length === 1 ? '' : 's'}`);
		return parts.length ? parts.join(', ') : 'Nothing changed.';
	}

	/** A batch with nothing in it (every change conflicted or errored) is not
	 * recorded: there would be nothing for `invertBatch` to undo, and an
	 * empty entry in the history list would only be confusing. Uses
	 * `persistSettings`, not `saveSettings`, per the plan: writing history
	 * must not repaint every open view the way a settings-tab save does. */
	private async recordHistory(batch: HistoryBatch): Promise<void> {
		if (!batch.changes.length) return;
		const current = this.readHistory();
		const next = pushBatch(current, batch, CMS_HISTORY_CAPS);
		this.plugin.settings.cmsHistory = next.map((entry) => serializeHistoryBatch(entry));
		await this.plugin.persistSettings();
	}

	private readHistory(): HistoryBatch[] {
		return this.plugin.settings.cmsHistory
			.map((raw) => deserializeHistoryBatch(raw))
			.filter((batch): batch is HistoryBatch => batch !== null);
	}

	private openHistory(): void {
		new CmsHistoryPanel(this.app, {
			batches: this.readHistory(),
			now: () => Date.now(),
			// Undo is a plan like any other: it goes back through the same
			// preview, so it gets the same conflict detection, and applying
			// it records its own batch, which is what makes an undo itself
			// undoable.
			onUndo: (batch) => this.openPreview(invertBatch(batch)),
		}).open();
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

	/**
	 * Writes a dragged column order back to the Base's own `order` key, the
	 * same list `config.getOrder()` reads and the same list the Bases
	 * properties menu edits, so a reorder made here is the reorder every
	 * other view of this Base sees. `toBoundary` is a boundary index (see
	 * `CmsCallbacks.onColumnOrderChange`), which becomes a destination index
	 * only after the moved column has been spliced out and the slots to its
	 * right have shifted down by one.
	 *
	 * The full `order` is rebuilt slot by slot rather than replaced with the
	 * display columns alone: `order` also holds the title property, which is
	 * filtered out of `displayColumns` and has no header to drag, and dropping
	 * it here would silently remove the title column from the Base for every
	 * other view.
	 */
	private persistColumnOrder(fromIndex: number, toBoundary: number): void {
		const moved = [...this.displayColumns];
		const [column] = moved.splice(fromIndex, 1);
		if (!column) return;
		moved.splice(toBoundary > fromIndex ? toBoundary - 1 : toBoundary, 0, column);

		const displayed = new Set(this.displayColumns);
		let cursor = 0;
		const next = this.config.getOrder().map((property) => {
			if (!displayed.has(property)) return property;
			const replacement = moved[cursor];
			cursor += 1;
			return replacement ?? property;
		});
		this.config.set('order', next);
		// `config.set` does not itself trigger a data update, and the header
		// has to repaint now rather than whenever the vault next changes.
		// `buildModel` re-reads `getOrder()`, so what paints is what was
		// actually stored, never an optimistic local copy that could disagree.
		this.onDataUpdated();
	}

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

/** A bare property name typed into the panel's "Rename to" field means a
 * note property, the same shorthand `KanbanView`'s own order list accepts. */
function normalizePropertyId(property: string): BasesPropertyId {
	const trimmed = property.trim();
	return (/^(?:note|file|formula)\./.test(trimmed) ? trimmed : `note.${trimmed}`) as BasesPropertyId;
}

/**
 * The panel's inputs are always plain text, but a frontmatter value is
 * rarely meant to be a string: typing `true` or `42` into "Set to" should
 * write a boolean or a number, not the literal text, or a bulk edit would
 * quietly change every affected note's value type. Kept intentionally
 * narrow (no date or list parsing) since a case this misjudges is a typed
 * value the user can simply requote; a case a wider parser misjudges is a
 * bulk write to hundreds of notes.
 */
function parsePlainValue(text: string): unknown {
	if (text === 'true') return true;
	if (text === 'false') return false;
	if (text !== '' && Number.isFinite(Number(text))) return Number(text);
	return text;
}
