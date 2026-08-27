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
	iconViewOptions,
	readAppearanceConfig,
	renderCollectionIcon,
	resolveEntryIcons,
	type CollectionAppearanceConfig,
} from './collection/appearance';
import {
	SearchRenderer,
	type ColumnWidthChange,
	type SearchColumn,
	type SearchGroup,
	type SearchModel,
	type SearchRow,
} from './search/SearchRenderer';
import {
	ContentIndex,
	contentSelectorLabel,
	extractContentValue,
	parseContentSelector,
	type ContentFacts,
	type ContentSelector,
} from './logic/contentIndex';
import { isPropertyColorEnabled, overrideColorsForProperty } from './settings/settings';
import { ColorAssigner, parseCustomPalette, resolveColorPalette } from './table-colors/palettes';
import { renderPropertyValue } from './ui/PropertyValueRenderer';
import { showFileMenu } from './ui/EntryInteractions';
import { writeBooleanProperty } from './ui/writeBooleanProperty';
import { RenderScheduler } from './performance/RenderScheduler';
import { reportPerformance } from './performance/metrics';
import type ViewsPlugin from './main';

// This view was called Raycast before it was renamed to Search, and its wire
// value was 'more-bases-raycast' before the 2026-08 rename to Views. The
// value has to stay 'views-search' forever now: it is written into every
// .base file that already uses this view, and changing it would orphan them.
export const SearchViewType = 'views-search';

/** Above this many rows, pagination turns itself on unless the user has
 * explicitly set it either way. See `buildModel`. */
const LARGE_RESULT_THRESHOLD = 200;

/** Safety net only, not the laziness mechanism: content sections are resolved
 * for whatever `SearchRenderer` reports as visible after a render, which is
 * already bounded to one page (`pageSize` tops out at 500, see
 * `getViewOptions`). This just stops something pathological (a config that
 * somehow reports far more rows as visible than any page size allows) from
 * turning one resolve pass into an unbounded `Promise.all`. */
const CONTENT_RESOLVE_SAFETY_CAP = 2000;

/**
 * Revealing a file is the file explorer's own job and is not in the public API,
 * so the one method needed is declared here rather than casting the app to any.
 */
interface RevealCapableExplorer {
	revealInFolder(file: TFile): void;
}

interface AppWithInternalPlugins {
	internalPlugins?: { getEnabledPluginById(id: string): unknown };
}

interface SearchTextCacheEntry {
	mtime: number;
	text: string;
}

/** A rendered column is either a real Bases property or a content column
 * derived from a `contentColumns` entry. Content columns always render after
 * the real properties (plan decision), so the two are kept in one ordered
 * list rather than as parallel arrays that a caller has to interleave. */
type DisplayColumn =
	| { kind: 'property'; property: BasesPropertyId }
	| { kind: 'content'; raw: string; selector: ContentSelector; label: string };

/**
 * Everything a single render's `renderProperties` calls need that does not
 * change per row: the column list, the palette, and whether colors are on
 * for each property. Built once per render instead of recomputed per row,
 * which is what made a large base's render cost scale with
 * rows x properties x enabled-property checks.
 */
interface SearchRenderContext {
	columns: DisplayColumn[];
	palette: string[] | undefined;
	colorEnabled: Map<BasesPropertyId, boolean>;
	displayNames: Map<BasesPropertyId, string>;
}

export class SearchView extends BasesView {
	type = SearchViewType;
	private readonly containerEl: HTMLElement;
	private readonly renderer: SearchRenderer;
	private readonly entriesByPath = new Map<string, BasesEntry>();
	/** Rebuilt per render, so two values of a property never share a color. */
	private colors: ColorAssigner | null = null;
	private context: SearchRenderContext | null = null;
	/** Values already resolved while building a row's search text, keyed by
	 * path, reused by `renderProperties` instead of calling `entry.getValue`
	 * again for the same property in the same render. Cleared and rebuilt on
	 * every `buildModel`; a cache miss (a row whose search text came from the
	 * per-file cache below) simply falls back to `entry.getValue`. */
	private valuesByPath = new Map<string, Map<BasesPropertyId, Value | null>>();
	/** Per-file, survives across renders. A row's search text only depends on
	 * the file's content and the current title/search-scope/property-order
	 * configuration, so an unrelated vault edit no longer costs every other
	 * row a rebuild, just the one file that actually changed. */
	private readonly searchTextCache = new Map<string, SearchTextCacheEntry>();
	private searchTextSignature = '';
	private readonly scheduler = new RenderScheduler(() => this.flushDataUpdate());
	/** Body-content facts, lazy and bounded: built only for the files a render
	 * is about to show, never swept across the vault. */
	private readonly contentIndex: ContentIndex;
	/** Bumped on every `flushDataUpdate`, so a content-index resolution that is
	 * still in flight when a newer update starts recognises itself as stale
	 * and skips its re-render instead of clobbering the newer one. This is the
	 * same problem `SearchRenderer`'s own `renderGeneration` solves for its
	 * progressive row queue, one level up: here the async step resolves
	 * content column values, not a filtered row set. */
	private contentGeneration = 0;
	/** Resolved content column values, per file path, keyed by the column's
	 * raw selector text. Survives across renders like `searchTextCache`: a
	 * file only needs re-extracting when its own mtime moves, not on every
	 * unrelated data update. Read live by `renderProperties` rather than
	 * carried on the model, since a row's cell can go from empty to filled
	 * without anything else about the model changing. */
	private readonly contentValues = new Map<string, Map<string, { display: string; full: string }>>();
	/** The model from the most recent `flushDataUpdate`, kept so
	 * `handleVisibleRowsChange` can repaint it once a resolve lands without
	 * rebuilding it: nothing about the model itself changes when a content
	 * cell goes from empty to filled, only what `renderProperties` reads live
	 * off `contentValues` when the renderer redraws. */
	private currentModel: SearchModel | null = null;
	/** Set once the title column's width has been read from `columnSize`, or
	 * migrated there from the legacy `titleColumnWidth` key. See
	 * `resolveTitleColumnWidth` for why a reset needs this. */
	private titleWidthMigrated = false;

	constructor(
		private readonly plugin: ViewsPlugin,
		controller: QueryController,
		scrollEl: HTMLElement,
	) {
		super(controller);
		this.containerEl = scrollEl.createDiv({ cls: 'views-raycast-host' });
		this.renderer = new SearchRenderer(this.containerEl, {
			open: (path, newLeaf) => this.openPath(path, newLeaf),
			create: (name) => void this.createNote(name),
			copyLink: (path) => void this.copyLink(path),
			reveal: (path) => this.reveal(path),
			menu: (path, anchor) => this.openMenu(path, anchor),
			renderProperties: (containerEl, path) => this.renderProperties(containerEl, path),
			renderIcon: (containerEl, icons) => renderCollectionIcon(containerEl, icons, this.app),
			onVisibleRowsChange: (paths) => this.handleVisibleRowsChange(paths),
			onColumnWidthChange: (change) => this.persistColumnWidth(change),
		});
		this.register(this.plugin.onPropertyColorSettingsChanged(() => this.onDataUpdated()));
		this.contentIndex = new ContentIndex(this.app);
		this.registerEvent(this.app.metadataCache.on('changed', (file) => this.contentIndex.invalidate(file.path)));
	}

	onunload(): void {
		this.scheduler.cancel();
		this.renderer.destroy();
	}

	static getViewOptions(): ViewOption[] {
		return [
			{
				displayName: 'Search',
				type: 'group',
				items: [
					{
						displayName: 'Title',
						type: 'property',
						key: 'titleProperty',
						default: 'file.name',
					},
					{
						displayName: 'Subtitle',
						type: 'dropdown',
						key: 'subtitle',
						default: 'folder',
						options: { folder: 'Folder', path: 'Full path', none: 'None' },
					},
					{
						displayName: 'Search matches',
						type: 'dropdown',
						key: 'searchScope',
						default: 'all',
						options: { all: 'Everything', title: 'Name and title only' },
					},
					{
						// The spec's "search bar only": the field and nothing under it
						// until something is typed.
						displayName: 'Launcher mode',
						type: 'toggle',
						key: 'launcher',
						default: false,
					},
				],
			},
			{
				displayName: 'Content',
				type: 'group',
				items: [
					{
						// A content column is specific to this plugin's own views: Bases
						// has no API to register a property, so a value shown here cannot
						// be sorted, filtered or shown by the built-in table, only by
						// this plugin's own Search view (Collection, Kanban and Timeline
						// once each is wired up). One entry per column: a heading
						// (`## Overview`, `# *` for the first heading at that level), a
						// callout type (`[!summary]`, `[!*]` for any), a code language
						// (` ```python `, ` ``` ` for any) or tasks (`- [ ]` open,
						// `- [x]` done, `- [?]` all).
						displayName: 'Content columns',
						type: 'multitext',
						key: 'contentColumns',
						default: [],
					},
					{
						// A visual dimension, not a rebuild-the-model one, so it takes
						// effect while dragging rather than only once released: only a
						// CSS custom property changes (see `--views-ray-content-lines`),
						// unlike Rows per page, which re-queries the whole list on every
						// tick.
						displayName: 'Content lines',
						type: 'slider',
						key: 'contentLines',
						default: 3,
						min: 1,
						max: 8,
						step: 1,
						instant: true,
					} as SliderOption,
				],
			},
			{
				displayName: 'Display',
				type: 'group',
				items: [
					{
						displayName: 'Show properties',
						type: 'toggle',
						key: 'showProperties',
						default: true,
					},
					{
						displayName: 'Row density',
						type: 'dropdown',
						key: 'density',
						default: 'comfortable',
						options: { comfortable: 'Comfortable', compact: 'Compact' },
					},
					{
						displayName: 'Color property values',
						type: 'toggle',
						key: 'propertyValueColors',
						default: true,
					},
					{
						displayName: 'Show column headers',
						type: 'toggle',
						key: 'showHeaderRow',
						default: true,
					},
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
						// A visual dimension like card width wants live feedback while
						// dragging. This is not that: every tick re-queries and rebuilds
						// the whole list (see `SearchRenderer.renderResults`), so `instant`
						// here turned a drag on a large base into a freeze.
						instant: false,
						shouldHide: (config: { get(key: string): unknown }) => config.get('paginate') !== true,
					} as SliderOption & { shouldHide(config: { get(key: string): unknown }): boolean },
				],
			},
			iconViewOptions([], 'Show row icons'),
		];
	}

	onDataUpdated(): void {
		// A burst of vault events (any modify, anywhere in the vault, since this
		// re-queries on every one of them) collapses into a single rebuild on the
		// next frame instead of one rebuild per event.
		this.scheduler.schedule();
	}

	private flushDataUpdate(): void {
		const modelStartedAt = performance.now();
		const palette = this.valuePalette();
		this.colors = palette ? new ColorAssigner(palette) : null;
		const columns = this.displayColumns();
		this.context = this.createRenderContext(columns, palette);
		// Reserved before anything else resolves, so the automatic picker never
		// lands a different value on a color the user already chose for it.
		if (this.colors) {
			for (const column of columns) {
				if (column.kind !== 'property') continue;
				if (!this.context.colorEnabled.get(column.property)) continue;
				for (const hex of overrideColorsForProperty(this.plugin.settings.propertyValueColorOverrides, column.property)) {
					this.colors.reserve(column.property, hex);
				}
			}
		}

		// Bumped once per data update, not once per resolve: a resolve kicked
		// off from `handleVisibleRowsChange` while this generation is still
		// current is allowed to land, however many pages it has walked across,
		// but a resolve left over from a *previous* data update is not.
		this.contentGeneration += 1;
		const model = this.buildModel(columns);
		this.currentModel = model;
		reportPerformance('search model', modelStartedAt, { rows: model.groups.reduce((sum, g) => sum + g.rows.length, 0), properties: columns.length });
		// Renders with whatever content values are already cached (possibly
		// none), and `SearchRenderer` reports back exactly which paths ended up
		// on screen via `onVisibleRowsChange`, which is what actually resolves
		// content sections: see `handleVisibleRowsChange`. There is no separate
		// resolve pass here, because "the rows about to render" is a page, and
		// only the renderer knows what is on the current page once its own
		// query filter and pagination have run.
		this.renderer.update(model);
	}

	/**
	 * Fired by `SearchRenderer` with the paths on the page it just drew:
	 * after the first render, after paging, after a query change that
	 * reshuffles the page. Content sections need `vault.cachedRead`, which is
	 * async, so a page cannot be fully resolved on the same synchronous pass
	 * that drew it; this resolves the gap and repaints once it lands.
	 *
	 * The loop guard: only paths that are not already fresh in
	 * `ContentIndex`'s cache are resolved, and an empty result after that
	 * filter returns immediately, before touching the index or the renderer
	 * at all. Without it, resolving would repaint, the repaint would report
	 * the same page as visible again, and that would resolve again, forever.
	 * Once a page's paths are all fresh, this filter is what breaks the cycle.
	 */
	private handleVisibleRowsChange(paths: string[]): void {
		const contentColumns = this.context?.columns.filter((column): column is Extract<DisplayColumn, { kind: 'content' }> =>
			column.kind === 'content' && column.selector.kind !== 'invalid') ?? [];
		if (!contentColumns.length) return;

		const files: TFile[] = [];
		for (const path of paths) {
			const file = this.fileForPath(path);
			if (!file) continue;
			if (this.contentIndex.hasFresh(path, file.stat.mtime)) continue;
			files.push(file);
			if (files.length >= CONTENT_RESOLVE_SAFETY_CAP) break;
		}
		if (!files.length) return;

		const generation = this.contentGeneration;
		void this.contentIndex.resolve(files).then((facts) => {
			// A newer `flushDataUpdate` ran while this resolve was in flight (a
			// vault edit, a config change): its own render owns the page now,
			// and patching values in here would either duplicate that render or
			// race it.
			if (generation !== this.contentGeneration) return;
			this.applyContentValues(facts, contentColumns);
			if (this.currentModel) this.renderer.update(this.currentModel);
		});
	}

	private applyContentValues(
		facts: Map<string, ContentFacts>,
		contentColumns: Extract<DisplayColumn, { kind: 'content' }>[],
	): void {
		for (const [path, fileFacts] of facts) {
			const columnValues = this.contentValues.get(path) ?? new Map<string, { display: string; full: string }>();
			for (const column of contentColumns) {
				columnValues.set(column.raw, extractContentValue(fileFacts.sections, fileFacts.rawLines, column.selector));
			}
			this.contentValues.set(path, columnValues);
		}
	}

	private createRenderContext(columns: DisplayColumn[], palette: string[] | undefined): SearchRenderContext {
		const colorEnabled = new Map<BasesPropertyId, boolean>();
		const displayNames = new Map<BasesPropertyId, string>();
		for (const column of columns) {
			if (column.kind !== 'property') continue;
			colorEnabled.set(column.property, isPropertyColorEnabled(this.plugin.settings, column.property));
			displayNames.set(column.property, this.config.getDisplayName(column.property));
		}
		return { columns, palette, colorEnabled, displayNames };
	}

	private buildModel(columns: DisplayColumn[]): SearchModel {
		this.entriesByPath.clear();
		this.valuesByPath = new Map();
		const titleProp = this.config.getAsPropertyId('titleProperty');
		const subtitle = this.stringConfig('subtitle', 'folder');
		const searchProperties = this.stringConfig('searchScope', 'all') !== 'title';
		const properties = columns
			.filter((column): column is Extract<DisplayColumn, { kind: 'property' }> => column.kind === 'property')
			.map((column) => column.property);

		// Read once for the whole model: every row asks the same resolver the
		// same configuration question.
		const appearance = readAppearanceConfig(this.config);

		const signature = JSON.stringify([this.config.getOrder(), titleProp, searchProperties]);
		if (signature !== this.searchTextSignature) {
			this.searchTextCache.clear();
			this.searchTextSignature = signature;
		}

		const groups: SearchGroup[] = [];
		for (const group of this.data?.groupedData ?? []) {
			const rows: SearchRow[] = [];
			let rowIndex = 0;
			for (const entry of group.entries) {
				this.entriesByPath.set(entry.file.path, entry);
				const row = this.buildRow(entry, titleProp, subtitle, searchProperties, properties, appearance);
				row.key = `${groups.length}:${rowIndex}:${row.path}`;
				rows.push(row);
				rowIndex += 1;
			}
			if (rows.length) groups.push({ key: group.key?.toString() ?? '', rows });
		}

		const rowCount = groups.reduce((sum, group) => sum + group.rows.length, 0);
		const paginateOption = this.config.get('paginate');
		// Bases does not auto-apply declared view-option defaults in this plugin's
		// experience, so `undefined` reliably means "the user never touched this",
		// which is the only signal safe to override. Only `false` is treated as an
		// explicit opt-out.
		const auto = paginateOption === undefined && rowCount > LARGE_RESULT_THRESHOLD;
		const paginate = paginateOption === true || auto;
		const density = this.stringConfig('density', 'comfortable') === 'compact' ? 'compact' : 'comfortable';
		const showProperties = this.config.get('showProperties') !== false;
		// Column widths are deliberately not part of this: dragging one column
		// must never trigger a re-measure of the others, and `columnSignature`
		// is exactly what `SearchRenderer` decides to re-measure against.
		const columnSignature = JSON.stringify([
			columns.map((column) => (column.kind === 'property' ? column.property : `content:${column.raw}`)),
			density,
			showProperties,
			Boolean(this.context?.palette),
			this.plugin.settings.tableColorsEnabled,
		]);

		return {
			groups,
			showGroupHeadings: groups.length > 1 || Boolean(groups[0]?.key),
			launcher: this.config.get('launcher') === true,
			showProperties,
			columns: this.rendererColumns(columns),
			showHeaderRow: this.config.get('showHeaderRow') !== false,
			titleLabel: this.config.getDisplayName(titleProp ?? ('file.name' as BasesPropertyId)),
			density,
			placeholder: 'Search',
			emptyNotice: 'This base returned no notes.',
			pageSize: paginate ? this.numberOption('pageSize', 50, 1, 500) : 0,
			autoPaginated: auto,
			columnSignature,
			hasContentColumns: columns.some((column) => column.kind === 'content' && column.selector.kind !== 'invalid'),
			titleColumnWidth: this.resolveTitleColumnWidth(titleProp ?? ('file.name' as BasesPropertyId)),
			contentLines: this.numberOption('contentLines', 3, 1, 8),
		};
	}

	/**
	 * Pairs each display column with whatever width the user has stored for
	 * it: a property column's id is a key into `columnSize`, Bases' own
	 * key (a real base in this vault already has `columnSize: {file.name:
	 * 1078}` from the built-in table, and a width dragged here has to show
	 * up there too). A content column has no property id to key on, so its
	 * width lives separately under `contentColumnSize`, keyed by the raw
	 * selector text exactly as it appears in `contentColumns`. Neither map
	 * is touched here: this only reads.
	 */
	private rendererColumns(columns: DisplayColumn[]): SearchColumn[] {
		const columnSize = this.widthMap('columnSize');
		const contentColumnSize = this.widthMap('contentColumnSize');
		return columns.map((column) => (
			column.kind === 'property'
				? {
					id: column.property as string,
					kind: 'property' as const,
					label: this.context?.displayNames.get(column.property) ?? String(column.property),
					storedWidth: columnSize[column.property as string] ?? null,
				}
				: {
					id: column.raw,
					kind: 'content' as const,
					label: column.label,
					storedWidth: contentColumnSize[column.raw] ?? null,
				}
		));
	}

	/**
	 * `columnSize[titleId]` wins once it exists. Until then, an older base's
	 * `titleColumnWidth` (added before per-column storage existed) is
	 * migrated in place: seeded into `columnSize` under the title's own
	 * property id and used for this read, so the column does not jump on the
	 * next drag. The old key is left in the file rather than deleted, so an
	 * older build of this plugin that still expects it keeps working.
	 * `null` (neither key set) means "no stored width," which
	 * `SearchRenderer` reads as "use the default."
	 *
	 * `titleWidthMigrated` guards one edge that "migrate on read" does not
	 * otherwise cover: a double-click reset clears the `columnSize` entry
	 * (see `persistColumnWidth`) while the legacy key is still sitting right
	 * there, so the next read would migrate it back and undo the reset. The
	 * flag is written into the base file rather than kept in memory, so the
	 * reset survives reopening the view. The legacy key itself stays put, so
	 * an older build of this plugin still opens the base.
	 */
	private resolveTitleColumnWidth(titleId: BasesPropertyId): number | null {
		const columnSize = this.widthMap('columnSize');
		const stored = columnSize[titleId as string];
		const legacy = this.config.get('titleColumnWidth');
		const hasLegacy = typeof legacy === 'number' && Number.isFinite(legacy);
		const migrated = this.titleWidthMigrated || this.config.get('titleWidthMigrated') === true;

		if (typeof stored === 'number') {
			// A base that carries both keys has already moved on from the legacy
			// one, but nothing has said so in the file yet. Say it now, while the
			// stored width is the one in use: without this, a later reset would
			// clear `columnSize` and the legacy key would seed itself straight
			// back in on the next read.
			if (hasLegacy && !migrated) this.markTitleWidthMigrated();
			return stored;
		}
		if (migrated || !hasLegacy) return null;
		this.config.set('columnSize', { ...columnSize, [titleId as string]: legacy });
		this.markTitleWidthMigrated();
		return legacy;
	}

	/** Records the legacy-to-`columnSize` migration in the base file itself, not
	 * just in memory. A reset clears the `columnSize` entry but deliberately
	 * leaves `titleColumnWidth` in place so an older build still opens the base,
	 * so something durable has to mark the legacy key as spent. Without it a
	 * reset survives only until the view is reopened. */
	private markTitleWidthMigrated(): void {
		this.titleWidthMigrated = true;
		this.config.set('titleWidthMigrated', true);
	}

	private buildRow(
		entry: BasesEntry,
		titleProp: BasesPropertyId | null,
		subtitle: string,
		searchProperties: boolean,
		properties: BasesPropertyId[],
		appearance: CollectionAppearanceConfig,
	): SearchRow {
		const title = (titleProp ? entry.getValue(titleProp)?.toString().trim() : '')
			|| entry.file.basename;
		const folder = entry.file.parent?.path ?? '';
		const path = entry.file.path;
		const mtime = entry.file.stat.mtime;
		const cached = this.searchTextCache.get(path);

		let searchText: string;
		if (cached && cached.mtime === mtime) {
			// The file has not changed since this was last computed, so neither has
			// anything the search text or the display values are derived from.
			searchText = cached.text;
		} else {
			// Identity fields are not a display concern, so they are matched
			// unconditionally: file name and path stay searchable even when Title
			// points at a different property or file.name is off the property list.
			const terms = [...new Set([title, entry.file.basename, entry.file.name, entry.file.path])];
			// Matched against what the row actually shows, plus the identity fields
			// above, so a search answers what is on screen and what the file is.
			if (searchProperties) {
				const values = new Map<BasesPropertyId, Value | null>();
				for (const property of properties) {
					const value = entry.getValue(property);
					values.set(property, value);
					const text = value?.toString();
					if (text) terms.push(text);
				}
				// Kept for `renderProperties` to reuse in this same render, so the
				// most expensive primitive in the view (`entry.getValue`, which
				// evaluates a formula property) is not paid twice per row.
				this.valuesByPath.set(path, values);
			}
			searchText = terms.join(' ').toLowerCase();
			this.searchTextCache.set(path, { mtime, text: searchText });
		}

		return {
			path,
			key: '', // assigned by the caller once the row's position in the model is known
			title,
			subtitle: subtitle === 'none' ? '' : subtitle === 'path' ? entry.file.path : folder === '' ? '' : folder,
			searchText,
			icons: resolveEntryIcons(this.app, entry, appearance),
		};
	}

	/**
	 * The properties the user put in the view's own property list (minus the
	 * one already used as the title, so it does not appear twice in one row),
	 * followed by the content columns parsed from `contentColumns`, in the
	 * order the user typed them. Content columns always come after the real
	 * properties, so a base with both keeps the property block stable and
	 * the content block predictable.
	 */
	private displayColumns(): DisplayColumn[] {
		const titleProp = this.config.getAsPropertyId('titleProperty');
		const properties = this.config.getOrder().filter((property) => property !== titleProp);
		const columns: DisplayColumn[] = properties.map((property) => ({ kind: 'property', property }));
		for (const raw of this.stringListConfig('contentColumns')) {
			const trimmed = raw.trim();
			if (!trimmed) continue;
			const selector = parseContentSelector(trimmed);
			columns.push({ kind: 'content', raw: trimmed, selector, label: contentSelectorLabel(selector) });
		}
		return columns;
	}

	/**
	 * One cell per column, always, and in the same order. A row that skipped a
	 * cell it does not have would shift every later value into the wrong
	 * column. Returns whether any cell in the row holds a list value, so the
	 * caller can mark the row directly instead of leaning on a `:has()`
	 * selector.
	 */
	private renderProperties(rowEl: HTMLElement, path: string): boolean {
		const entry = this.entriesByPath.get(path);
		if (!entry || !this.context) return false;
		const cached = this.valuesByPath.get(path);
		let hasList = false;
		this.context.columns.forEach((column) => {
			if (column.kind === 'content') {
				const valueEl = rowEl.createDiv({ cls: 'views-ray-prop is-content' });
				this.renderContentCell(valueEl, path, column);
				// A content cell always gets the row's top-alignment treatment,
				// not just a row whose content happens to be long right now: the
				// row's height is set by the tallest cell in it, and reserving
				// that room only when a cell has already grown into it would mean
				// every row shifting down the instant the async content resolve
				// lands. Reuses `has-list`'s own top-align CSS rather than adding
				// a second mechanism for the same effect.
				hasList = true;
				return;
			}
			const valueEl = rowEl.createDiv({ cls: 'views-ray-prop' });
			const property = column.property;
			const value = cached ? cached.get(property) : entry.getValue(property);
			if (value === null || value === undefined) return;
			const isBoolean = value instanceof BooleanValue;
			// An unset boolean is still a real checkbox to click, not a value to
			// skip the way a blank text or date property is.
			if (!isBoolean && !value.toString().trim()) return;
			if (value instanceof ListValue) hasList = true;
			const colorsEnabled = this.context?.colorEnabled.get(property) ?? false;
			renderPropertyValue(valueEl, value, {
				app: this.app,
				property,
				displayName: this.context?.displayNames.get(property),
				valueColorPalette: this.context?.palette && colorsEnabled ? this.context.palette : undefined,
				valueColors: colorsEnabled ? this.colors ?? undefined : undefined,
				valueColorOverrides: colorsEnabled ? this.plugin.settings.propertyValueColorOverrides : undefined,
				onBooleanChange: property.startsWith('note.')
					? (checked) => writeBooleanProperty(this.app, entry, property, checked)
					: undefined,
			});
		});
		return hasList;
	}

	/**
	 * A malformed selector always renders an empty cell (the raw text still
	 * shows as the column's accessible label, so a typo is visible, not
	 * silent). A well-formed selector renders empty until its file's content
	 * has been resolved, and empty again if the file genuinely has nothing
	 * matching it: neither case is the string "undefined" or a placeholder.
	 */
	private renderContentCell(valueEl: HTMLElement, path: string, column: Extract<DisplayColumn, { kind: 'content' }>): void {
		valueEl.setAttribute('aria-label', column.label);
		if (column.selector.kind === 'invalid') return;
		const value = this.contentValues.get(path)?.get(column.raw);
		if (!value || !value.display) return;
		valueEl.setText(value.display);
		valueEl.setAttribute('title', value.full);
	}

	private valuePalette(): string[] | undefined {
		if (this.config.get('propertyValueColors') === false) return undefined;
		if (!this.plugin.settings.tableColorsEnabled) return undefined;
		return resolveColorPalette(
			this.plugin.settings.colorPack,
			parseCustomPalette(this.plugin.settings.customPalette),
		);
	}

	private fileForPath(path: string): TFile | null {
		const file = this.app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? file : null;
	}

	private openPath(path: string, newLeaf: boolean): void {
		const file = this.fileForPath(path);
		if (!file) return;
		void this.app.workspace.getLeaf(newLeaf).openFile(file);
	}

	/**
	 * Alt+Enter creates what was typed. The folder is Obsidian's own answer for
	 * where a new note belongs, so the view does not invent a location of its own.
	 */
	private async createNote(name: string): Promise<void> {
		const parent = this.app.fileManager.getNewFileParent('');
		const folder = parent.path === '/' ? '' : `${parent.path}/`;
		const base = name.replace(/[\\/:*?"<>|]/g, '-').trim();
		if (!base) return;
		let path = `${folder}${base}.md`;
		// A name that is already taken gets a suffix rather than an error, since
		// the point of the action is that typing a name is enough.
		for (let suffix = 1; this.app.vault.getAbstractFileByPath(path); suffix += 1) {
			path = `${folder}${base} ${suffix}.md`;
		}
		try {
			const file = await this.app.vault.create(path, '');
			await this.app.workspace.getLeaf(false).openFile(file);
		} catch (error) {
			new Notice(`Could not create "${base}": ${error instanceof Error ? error.message : error}`);
		}
	}

	private async copyLink(path: string): Promise<void> {
		const file = this.fileForPath(path);
		if (!file) return;
		const link = this.app.fileManager.generateMarkdownLink(file, '');
		await navigator.clipboard.writeText(link);
		new Notice('Link copied');
	}

	/** The file explorer's own reveal, so the note lands selected in the tree. */
	private reveal(path: string): void {
		const file = this.fileForPath(path);
		if (!file) return;
		const internal = (this.app as unknown as AppWithInternalPlugins).internalPlugins;
		const explorer = internal?.getEnabledPluginById('file-explorer') as RevealCapableExplorer | null;
		if (!explorer?.revealInFolder) {
			new Notice('The file explorer is not enabled.');
			return;
		}
		explorer.revealInFolder(file);
	}

	private openMenu(path: string, anchor: HTMLElement): void {
		const file = this.fileForPath(path);
		if (!file) return;
		const rect = anchor.getBoundingClientRect();
		const event = new MouseEvent('contextmenu', {
			clientX: rect.left + 24,
			clientY: rect.bottom,
		});
		showFileMenu(this.app, file, event);
	}

	/** Written once per drag (or double-click reset), on release, never per
	 * pointer move: see `SearchRenderer.handleResizePointerDown`. Same
	 * `config.set` persistence pattern as `KanbanView.persistColumnOrder`.
	 *
	 * The title case resolves its own storage key here rather than in
	 * `SearchRenderer`, which has no notion of `titleProperty`: the width
	 * always lands in `columnSize`, the same map a property column's width
	 * does, under whatever property the title currently points at.
	 * `width: null` (a double-click reset) clears the stored entry rather
	 * than writing back a default, so the column goes back to being
	 * measured (property) or its fixed default (title, content) exactly as
	 * an untouched column already would.
	 */
	private persistColumnWidth(change: ColumnWidthChange): void {
		if (change.kind === 'title') {
			const titleId = this.config.getAsPropertyId('titleProperty') ?? ('file.name' as BasesPropertyId);
			this.setStoredWidth('columnSize', titleId as string, change.width);
			return;
		}
		const key = change.kind === 'property' ? 'columnSize' : 'contentColumnSize';
		this.setStoredWidth(key, change.id, change.width);
	}

	/** Merges into whichever width map is named, never overwrites it whole:
	 * `columnSize` is Bases' own key and may already hold widths (this
	 * view's title, or a width the built-in table wrote) that have nothing
	 * to do with the one column being updated here. */
	private setStoredWidth(key: 'columnSize' | 'contentColumnSize', id: string, width: number | null): void {
		const current = this.widthMap(key);
		const next = { ...current };
		if (width === null) delete next[id];
		else next[id] = width;
		this.config.set(key, next);
	}

	/** Reads a `{propertyId or selector: pixels}` map from the config,
	 * tolerating anything a hand-edited base file might claim there: a
	 * non-object value, an array, or a non-numeric entry is dropped rather
	 * than trusted, since this is written back with `setStoredWidth` and a
	 * garbage value surviving a round trip would only get worse. */
	private widthMap(key: string): Record<string, number> {
		const value = this.config.get(key);
		if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
		const result: Record<string, number> = {};
		for (const [id, width] of Object.entries(value as Record<string, unknown>)) {
			if (typeof width === 'number' && Number.isFinite(width)) result[id] = width;
		}
		return result;
	}

	private stringConfig(key: string, fallback: string): string {
		const value = this.config.get(key);
		return typeof value === 'string' && value ? value : fallback;
	}

	private stringListConfig(key: string): string[] {
		const value = this.config.get(key);
		return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
	}

	private numberOption(key: string, fallback: number, min: number, max: number): number {
		const value = this.config.get(key);
		if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
		return Math.min(max, Math.max(min, value));
	}

}
