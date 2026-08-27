import { setIcon } from 'obsidian';
import { isInteractiveTarget } from '../ui/EntryInteractions';
import { reportPerformance } from '../performance/metrics';

// This view was called Raycast before it was renamed to Search. The DOM class
// prefix stays `views-ray-*`: renaming it touches roughly 40 selectors in
// styles.css for no user-visible gain and risks a missed one.

export interface SearchRow {
	path: string;
	/** Position within this render, `${groupIndex}:${rowIndex}:${path}`. A file
	 * that belongs to two groups (a list property grouping) produces two rows
	 * with the same path, so DOM identity and selection have to key on this
	 * instead of the path alone. */
	key: string;
	title: string;
	subtitle: string;
	/** Ordered icon candidates from the shared resolver, most specific first.
	 * Empty when the view has icons switched off. */
	icons: string[];
	/** Everything the query is matched against, lowercased once when built. */
	searchText: string;
}

export interface SearchGroup {
	key: string;
	rows: SearchRow[];
}

/** One property or content column, in render order after the title. The
 * title itself is not in this list (it is rendered separately, in
 * `.views-ray-row-main`), but it gets a resize grip and a stored width the
 * same way every other column does; see `SearchRenderer`'s column-0
 * handling. */
export interface SearchColumn {
	/** Storage key the caller persists a dragged width under: a
	 * `BasesPropertyId` for a property column, the raw `contentColumns`
	 * selector text for a content column. Opaque to the renderer, which only
	 * ever hands it back unchanged in `ColumnWidthChange`. */
	id: string;
	kind: 'property' | 'content';
	/** Display text for the header cell: the property's resolved display name,
	 * or the content column's derived label (`contentSelectorLabel`, which is
	 * the raw selector text itself when the selector failed to parse, so a
	 * typo shows up as its own header rather than disappearing). */
	label: string;
	/** Width in pixels if the caller has one stored (already clamped), or
	 * null to let the renderer decide: a property column with nothing
	 * stored is measured against its content, same as before per-column
	 * storage existed; a content column with nothing stored gets a fixed
	 * default and is never measured, since a wrapped paragraph's
	 * `max-content` width is not a useful thing to size a column to. */
	storedWidth: number | null;
}

export interface SearchModel {
	groups: SearchGroup[];
	showGroupHeadings: boolean;
	/** Nothing but the search field until something is typed. */
	launcher: boolean;
	showProperties: boolean;
	/** Property and content columns, in render order. */
	columns: SearchColumn[];
	/** Whether the header row is shown at all. Off means no header element in
	 * the DOM, not just a hidden one: see `SearchRenderer.renderResults`. */
	showHeaderRow: boolean;
	/** Display text for the title column's own header cell, resolved the same
	 * way a property column's label is (`config.getDisplayName`). */
	titleLabel: string;
	density: 'comfortable' | 'compact';
	placeholder: string;
	/** Why the result list is empty when the base itself returned nothing. */
	emptyNotice: string;
	/** 0 means off: every filtered row renders, same as before pagination existed. */
	pageSize: number;
	/** Pagination turned itself on because the base is large and the user never
	 * touched the setting. Surfaced in the pagination bar so it is not mysterious. */
	autoPaginated: boolean;
	/** Everything that changes the resolved width of a property column: the
	 * property set, density, whether values are shown, whether colors are on.
	 * Column measurement is re-run only when this changes, never on scroll or
	 * paging. Column widths a user has stored are not part of this: dragging
	 * one column must never trigger a re-measure of the others. */
	columnSignature: string;
	/** Whether at least one content column is configured. Gates
	 * `onVisibleRowsChange` entirely: with no content column the callback
	 * would only ever do nothing on the other end, so it is not worth firing
	 * on every render, page and keystroke. */
	hasContentColumns: boolean;
	/** Title column width in pixels if the caller has one stored (already
	 * clamped), or null to use `DEFAULT_TITLE_COLUMN_WIDTH`. */
	titleColumnWidth: number | null;
	/** How many lines a content column's cell clamps to before truncating,
	 * written to `--views-ray-content-lines`. Meaningless with no content
	 * column, but harmless to always set. */
	contentLines: number;
}

/** Fired once, on pointer release (or a double-click reset), never on every
 * pointer move: a config write is not something a drag should pay for sixty
 * times a second. `width: null` is the double-click case: clear whatever is
 * stored and let the column go back to being measured (property) or its
 * fixed default (title, content). `id` is '' for the title column, whose
 * storage key (the title property) only the caller knows. */
export interface ColumnWidthChange {
	kind: 'title' | 'property' | 'content';
	id: string;
	width: number | null;
}

export interface SearchCallbacks {
	open(path: string, newLeaf: boolean): void;
	create(name: string): void;
	copyLink(path: string): void;
	reveal(path: string): void;
	menu(path: string, anchor: HTMLElement): void;
	/** Returns true when the row has a list-valued property, so the caller can
	 * mark the row without the style engine tracking a `:has()` invalidation on
	 * every row subtree. */
	renderProperties(containerEl: HTMLElement, path: string): boolean;
	/** Paints the first candidate in the chain that resolves. The renderer
	 * holds the specs but not the resolution rules, which live in one place
	 * (`renderCollectionIcon`) for the whole plugin. */
	renderIcon(containerEl: HTMLElement, icons: string[]): void;
	/** Fired after every render pass that draws a page, with the paths on that
	 * page right now: first render, a page change, and a query change that
	 * reshuffles the page all funnel through the same call site in
	 * `renderResults`. Only fired when `SearchModel.hasContentColumns` is
	 * true. Optional so a caller with no content columns configured pays
	 * nothing extra. */
	onVisibleRowsChange?(paths: string[]): void;
	/** See `ColumnWidthChange`. */
	onColumnWidthChange?(change: ColumnWidthChange): void;
}

/** Title column width, in pixels. `DEFAULT` matches the rem value the CSS
 * itself falls back to before any drag has ever happened, so a base that
 * never touched the column looks identical to one that did. The min/max pair
 * is the same clamp applied on drag and, in `SearchView`, on whatever a
 * hand-edited base file claims for the title's `columnSize` entry. */
export const DEFAULT_TITLE_COLUMN_WIDTH = 224;
export const MIN_TITLE_COLUMN_WIDTH = 128;
export const MAX_TITLE_COLUMN_WIDTH = 640;

/** Property and content columns share one clamp range, wider than the
 * title's: a content column has to be draggable wide enough to hold a
 * paragraph, and a property column only needs enough room not to vanish. */
export const MIN_COLUMN_WIDTH = 60;
export const MAX_COLUMN_WIDTH = 960;

/** A content column is never measured against its own text (a wrapped
 * paragraph's `max-content` width is enormous, see `measureAndFreezeColumns`),
 * so it starts here instead and the user drags from there. In rem, not
 * pixels, so it scales with the user's font size the way the title column's
 * own CSS fallback does. */
export const DEFAULT_CONTENT_COLUMN_WIDTH_REM = 24;

function clampTitleColumnWidth(width: number): number {
	return Math.min(MAX_TITLE_COLUMN_WIDTH, Math.max(MIN_TITLE_COLUMN_WIDTH, width));
}

function clampColumnWidth(width: number): number {
	return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width));
}

/** Resolves a rem length against the document's own font size rather than a
 * hardcoded 16, so a user who has changed Obsidian's base font size gets a
 * default content column width that still means "24 characters-ish," not a
 * fixed pixel count that stops meaning that. */
function remToPx(rem: number): number {
	const rootFontSize = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
	return rem * (Number.isFinite(rootFontSize) ? rootFontSize : 16);
}

const EMPTY_MODEL: SearchModel = {
	groups: [],
	showGroupHeadings: false,
	launcher: false,
	showProperties: true,
	columns: [],
	showHeaderRow: true,
	titleLabel: '',
	density: 'comfortable',
	placeholder: 'Search',
	emptyNotice: '',
	pageSize: 0,
	autoPaginated: false,
	columnSignature: '',
	hasContentColumns: false,
	titleColumnWidth: null,
	contentLines: 3,
};

/** Below this many rows on one page, everything renders synchronously in one
 * pass, same as before progressive rendering existed. At or above it, a
 * bounded sample renders immediately and the rest streams in behind a
 * frame-budgeted queue, pulled forward by an IntersectionObserver sentinel. */
const LARGE_RESULT_THRESHOLD = 200;
/** Rows (or headings) rendered synchronously before the queue takes over. */
const INITIAL_SYNC_ITEMS = 60;
const ROWS_PER_FRAME = 24;
const FRAME_BUDGET_MS = 8;
/** Real debounce, not a per-frame scheduler: a keystroke should not pay for a
 * DOM rebuild until typing actually pauses. */
const INPUT_DEBOUNCE_MS = 120;

type RenderItem =
	| { kind: 'heading'; text: string; continued: boolean }
	| { kind: 'row'; row: SearchRow };

/**
 * The search field is created once and never rebuilt, only the results below it
 * are. A field replaced mid-render loses focus and caret position, which in a
 * view whose entire premise is typing would be felt on every keystroke.
 */
export class SearchRenderer {
	private readonly rootEl: HTMLElement;
	private readonly inputEl: HTMLInputElement;
	private readonly resultsEl: HTMLElement;
	/** Sticky header row, not a result row: never touches `rowEls`, `visible`,
	 * the progressive-render queue, selection or keyboard navigation, and is
	 * never counted toward pagination totals. Lives outside all of that the
	 * same way the resize grips do, and for the same reason `resultsEl.empty()`
	 * wipes it every `renderResults` pass: it is re-appended explicitly, only
	 * when `model.showHeaderRow` is on, rather than ever being hidden with CSS
	 * (an off header is not in the DOM at all). Its cell contents are rebuilt
	 * in `syncHeader`, called from `update()` since they only depend on the
	 * column list and labels, never on the query or the current page, so a
	 * keystroke's `renderResults` does not pay to rebuild them. */
	private readonly headerEl: HTMLElement;
	private readonly paginationEl: HTMLElement;
	private readonly footerEl: HTMLElement;
	private model: SearchModel = EMPTY_MODEL;
	private query = '';
	/** Rows currently on screen, in the order the arrows walk them. Holds the
	 * current page, not the whole filtered set, so End and the selection never
	 * point at a row that is not drawn. Populated in full even while progressive
	 * rendering has not built the DOM for every one of them yet. */
	private visible: SearchRow[] = [];
	private selected = 0;
	private selectedKey: string | null = null;
	private page = 0;
	/** Absolute index of the first row on the current page. The anchor, not the
	 * page number, is what survives a page-size change: re-deriving `page` from
	 * it after `pageSize` changes keeps the user near the rows they were on. */
	private anchorIndex = 0;
	private lastFilteredTotal = 0;
	private readonly rowEls = new Map<string, HTMLElement>();

	/** Incremental refine: when the new query extends the previous one, the new
	 * result set is a subset of it, so filtering the previous filtered groups
	 * costs O(surviving rows) instead of O(all rows). Invalidated on every data
	 * update ( `update()` clears it), never on typing alone. */
	private lastQuery = '';
	private lastFilteredGroups: SearchGroup[] = [];
	private filterDebounceTimer: number | null = null;

	/** Bumped on every render so a queued or observed callback from a previous
	 * render can recognise itself as stale and do nothing. */
	private renderGeneration = 0;
	private pendingItems: RenderItem[] = [];
	private pendingIndex = 0;
	private pendingGeneration = 0;
	private queueFrame: number | null = null;
	private queueObserver: IntersectionObserver | null = null;
	private sentinelEl: HTMLElement | null = null;
	private visibleRowsNotifyFrame: number | null = null;

	private readonly resizeObserver: ResizeObserver;
	private measuredSignature = '';
	private measuredWidth = 0;
	private measureFrame: number | null = null;
	/** Last width measured for an unstored property column, by column id.
	 * Survives across ordinary updates (an update whose `columnSignature`
	 * has not changed reuses these rather than re-measuring), and is only
	 * written by `measureAndFreezeColumns`, never by a drag. Pruned to the
	 * current column set on every measurement pass so it does not grow
	 * without bound across many base edits. */
	private readonly measuredPropertyWidthsPx = new Map<string, number>();

	/** One grip per column boundary: title|column-0, column-0|column-1, and
	 * so on. Grown or shrunk to match `model.columns.length` in
	 * `syncResizeHandles`, reusing as many existing elements as still fit so
	 * a render mid-drag never has to re-wire the listener the drag has
	 * pointer capture on. Absolutely positioned children of
	 * `.views-ray-results`, not grid items: the grid declares an explicit
	 * column template and no row template, so `grid-row: 1 / -1` would
	 * resolve `-1` against the first line of the explicit grid and collapse
	 * the span to one row. An absolutely positioned child travels with the
	 * scrolled content on both axes instead, and only its height has to be
	 * set in script (`syncResizeHandleHeight`), since `height: 100%` would
	 * resolve against the visible box, not the scrollable content. */
	private readonly resizeHandleEls: HTMLElement[] = [];
	/** Resolved pixel width of every track, title first: index 0 is the
	 * title, index `i + 1` is `model.columns[i]`. The one array both
	 * `grid-template-columns` and every grip's `left` are built from in
	 * `applyColumnLayout`, so the two can never disagree about where a
	 * boundary actually is. */
	private columnWidthsPx: number[] = [];
	/** `.views-ray-results`'s own left padding and column gap, in pixels.
	 * Resolved once per `update()` (a real layout read), never inside
	 * `applyColumnLayout`, since that runs on every pointer-move sample of a
	 * drag and a forced layout read there would be paid dozens of times a
	 * second. */
	private paddingLeftPx = 0;
	private gapPx = 0;

	constructor(containerEl: HTMLElement, private readonly callbacks: SearchCallbacks) {
		this.rootEl = containerEl.createDiv({ cls: 'views-ray' });
		const searchEl = this.rootEl.createDiv({ cls: 'views-ray-search' });
		setIcon(searchEl.createSpan({ cls: 'views-ray-search-icon' }), 'lucide-search');
		this.inputEl = searchEl.createEl('input', {
			cls: 'views-ray-input',
			attr: { type: 'text', placeholder: 'Search', spellcheck: 'false' },
		});
		this.resultsEl = this.rootEl.createDiv({ cls: 'views-ray-results' });
		this.headerEl = document.createElement('div');
		this.headerEl.className = 'views-ray-header';
		this.paginationEl = this.rootEl.createDiv({ cls: 'views-ray-pagination' });
		this.footerEl = this.rootEl.createDiv({ cls: 'views-ray-footer' });
		this.renderFooter();
		this.inputEl.addEventListener('input', () => {
			this.query = this.inputEl.value;
			this.selected = 0;
			this.selectedKey = null;
			this.page = 0;
			this.anchorIndex = 0;
			this.scheduleFilter();
		});
		// Bound to the root, not the field: clicking Prev/Next or a row moves
		// focus off the input, and the view's entire keyboard language depends on
		// a keydown listener that still fires from wherever focus lands.
		this.rootEl.addEventListener('keydown', (event) => this.handleKey(event));
		this.resultsEl.addEventListener('click', (event) => {
			if (isInteractiveTarget(event)) return;
			const rowEl = event.target instanceof Element ? event.target.closest<HTMLElement>('.views-ray-row') : null;
			const key = rowEl?.dataset.key;
			if (!key) return;
			const index = this.visible.findIndex((row) => row.key === key);
			if (index < 0) return;
			this.select(index);
			this.callbacks.open(this.visible[index].path, event.metaKey || event.ctrlKey);
		});
		this.resultsEl.addEventListener('contextmenu', (event) => {
			const rowEl = event.target instanceof Element ? event.target.closest<HTMLElement>('.views-ray-row') : null;
			if (!rowEl?.dataset.path) return;
			event.preventDefault();
			this.callbacks.menu(rowEl.dataset.path, rowEl);
		});
		this.resizeObserver = new ResizeObserver(() => {
			if (Math.abs(this.resultsEl.clientWidth - this.measuredWidth) > 1) this.measureAndFreezeColumns();
		});
		this.resizeObserver.observe(this.resultsEl);
		// Pulls the next slice of on-screen content into resolve range as the
		// user scrolls, the other half of bounding `notifyVisibleRows` to the
		// viewport: without this, a row scrolled into view would sit unresolved
		// until the next unrelated render.
		this.resultsEl.addEventListener('scroll', () => this.scheduleVisibleRowsNotify());
	}

	update(model: SearchModel): void {
		this.model = model;
		this.inputEl.placeholder = model.placeholder;
		this.rootEl.toggleClass('is-compact', model.density === 'compact');
		this.resultsEl.style.setProperty('--views-ray-content-lines', String(model.contentLines));
		// A real layout read, deliberately not done inside `applyColumnLayout`:
		// this runs once per data refresh or config change, not on every
		// pointer-move sample of a drag.
		this.refreshLayoutMetrics();
		// With no property or content column there is nothing to drag against,
		// so grips for boundaries that no longer exist are torn down rather
		// than just hidden, same as a row that no longer exists is removed
		// rather than hidden.
		this.syncResizeHandles(this.trackColumns().length);
		this.recomputeColumnWidths();
		this.applyColumnLayout();
		// Header content only depends on the column list and labels, never on
		// the query or the current page, so it is rebuilt here rather than in
		// `renderResults` (which every keystroke runs). It walks
		// `trackColumns`, the same list the template and the grips are built
		// from, so a header cell exists exactly where a track does.
		this.syncHeader();
		// A data refresh means the group contents may no longer match whatever the
		// incremental filter cache holds, so it is invalidated here and rebuilt on
		// the next `renderResults`, not carried forward from before this update.
		this.lastQuery = '';
		this.lastFilteredGroups = [];
		this.renderResults();
		if (model.columnSignature !== this.measuredSignature
			|| Math.abs(this.resultsEl.clientWidth - this.measuredWidth) > 1) {
			this.measureAndFreezeColumns();
		}
	}

	focusSearch(): void {
		this.inputEl.focus();
	}

	destroy(): void {
		if (this.filterDebounceTimer !== null) window.clearTimeout(this.filterDebounceTimer);
		this.cancelPendingRowQueue();
		if (this.measureFrame !== null) window.cancelAnimationFrame(this.measureFrame);
		if (this.visibleRowsNotifyFrame !== null) window.cancelAnimationFrame(this.visibleRowsNotifyFrame);
		this.resizeObserver.disconnect();
		for (const handleEl of this.resizeHandleEls) handleEl.remove();
		this.resizeHandleEls.length = 0;
		this.rootEl.remove();
	}

	private handleKey(event: KeyboardEvent): void {
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				// The field holds focus for the life of the view, so paging past the
				// last row of a page is the only gesture available for "next page".
				if (this.selected >= this.visible.length - 1 && this.goToPage(this.page + 1)) return;
				this.select(this.selected + 1);
				return;
			case 'ArrowUp':
				event.preventDefault();
				// Mirrors ArrowDown: walking up off the first row of a page pages
				// backwards and lands on the last row of what is now on screen, so
				// the user can retrace their own path instead of hitting a wall.
				if (this.selected <= 0 && this.goToPage(this.page - 1, 'last')) return;
				this.select(this.selected - 1);
				return;
			case 'PageDown':
				event.preventDefault();
				this.goToPage(this.page + 1);
				return;
			case 'PageUp':
				event.preventDefault();
				this.goToPage(this.page - 1);
				return;
			case 'Home':
				if (!this.visible.length) return;
				event.preventDefault();
				this.select(0);
				return;
			case 'End':
				if (!this.visible.length) return;
				event.preventDefault();
				this.select(this.visible.length - 1);
				return;
			case 'Enter': {
				event.preventDefault();
				// Alt+Enter creates whatever was typed, so it is the one action that
				// works with no result under the cursor.
				if (event.altKey) {
					const name = this.query.trim();
					if (name) this.callbacks.create(name);
					return;
				}
				const current = this.visible[this.selected];
				if (current) this.callbacks.open(current.path, event.shiftKey);
				return;
			}
			case 'Escape':
				if (!this.query) return;
				event.preventDefault();
				this.setQuery('');
				return;
			default:
				break;
		}
		// The field holds focus for the life of the view, so a bare letter is a
		// letter. Alt keeps the spec's E/C/R reachable mid-word.
		if (!event.altKey) return;
		const current = this.visible[this.selected];
		if (!current) return;
		const rowEl = this.rowEls.get(current.key);
		switch (event.key.toLowerCase()) {
			case 'e':
				if (!rowEl) return;
				event.preventDefault();
				this.callbacks.menu(current.path, rowEl);
				return;
			case 'c':
				event.preventDefault();
				this.callbacks.copyLink(current.path);
				return;
			case 'r':
				event.preventDefault();
				this.callbacks.reveal(current.path);
				return;
			default:
				break;
		}
	}

	private setQuery(value: string): void {
		if (this.filterDebounceTimer !== null) {
			window.clearTimeout(this.filterDebounceTimer);
			this.filterDebounceTimer = null;
		}
		this.query = value;
		this.inputEl.value = value;
		this.selected = 0;
		this.selectedKey = null;
		this.page = 0;
		this.anchorIndex = 0;
		this.renderResults();
	}

	private scheduleFilter(): void {
		if (this.filterDebounceTimer !== null) window.clearTimeout(this.filterDebounceTimer);
		this.filterDebounceTimer = window.setTimeout(() => {
			this.filterDebounceTimer = null;
			this.renderResults();
		}, INPUT_DEBOUNCE_MS);
	}

	/** Returns false at either end, so a caller can fall back to its own edge
	 * behavior. `landOn` places the selection after the new page renders: 'last'
	 * is what lets ArrowUp retrace its way back across a page boundary. */
	private goToPage(page: number, landOn: 'first' | 'last' = 'first'): boolean {
		if (this.model.pageSize <= 0) return false;
		const pageSize = this.model.pageSize;
		const pageCount = Math.max(1, Math.ceil(this.lastFilteredTotal / pageSize));
		const clamped = Math.max(0, Math.min(page, pageCount - 1));
		if (clamped === this.page) return false;
		this.anchorIndex = clamped * pageSize;
		this.renderResults();
		// Incidental collapse-to-zero from emptying the container is not
		// guaranteed once rows are appended progressively instead of destroyed
		// wholesale, so the reset is explicit.
		this.resultsEl.scrollTop = 0;
		this.selected = landOn === 'last' ? Math.max(0, this.visible.length - 1) : 0;
		const row = this.visible[this.selected];
		if (row) this.ensureRendered(row.key);
		this.selectedKey = row?.key ?? null;
		this.paintSelection();
		// A click on Prev/Next moved focus onto the button; without this the
		// keyboard is dead until the user clicks back into the field.
		this.inputEl.focus();
		return true;
	}

	private select(index: number): void {
		if (!this.visible.length) return;
		this.selected = Math.max(0, Math.min(index, this.visible.length - 1));
		const row = this.visible[this.selected];
		if (row) this.ensureRendered(row.key);
		this.selectedKey = row?.key ?? null;
		this.paintSelection();
	}

	private paintSelection(): void {
		const current = this.visible[this.selected];
		for (const [key, rowEl] of this.rowEls) {
			rowEl.toggleClass('is-selected', key === current?.key);
		}
		if (!current) return;
		const rowEl = this.rowEls.get(current.key);
		if (!rowEl) return;
		// `scrollIntoView` walks up and scrolls every scrollable ancestor, not
		// just the nearest one, which shoves the whole Bases pane. Scrolling
		// `resultsEl` directly, and only when the row is actually out of view,
		// keeps the motion inside the list and skips two forced layouts per key.
		const rowTop = rowEl.offsetTop;
		const rowBottom = rowTop + rowEl.offsetHeight;
		const viewTop = this.resultsEl.scrollTop;
		const viewBottom = viewTop + this.resultsEl.clientHeight;
		if (rowTop < viewTop) this.resultsEl.scrollTop = rowTop;
		else if (rowBottom > viewBottom) this.resultsEl.scrollTop = rowBottom - this.resultsEl.clientHeight;
	}

	/** Rebuilds the header row's cells: the title's own label first, then one
	 * cell per column, in the same order `buildRowEl` places a row's cells.
	 * Cheap (a handful of text nodes) and only called from `update()`, never
	 * per keystroke. Does not touch the DOM attachment of `headerEl` itself,
	 * which `renderResults` controls: this only ever mutates its children so
	 * the element can be reused across a wipe-and-reappend without losing
	 * anything but stale text. */
	private syncHeader(): void {
		this.headerEl.empty();
		this.headerEl.createDiv({ cls: 'views-ray-header-cell', text: this.model.titleLabel });
		for (const column of this.trackColumns()) {
			this.headerEl.createDiv({ cls: 'views-ray-header-cell', text: column.label });
		}
	}

	private renderResults(): void {
		const startedAt = performance.now();
		this.resultsEl.empty();
		this.rowEls.clear();
		this.visible = [];
		this.renderGeneration += 1;
		this.cancelPendingRowQueue();
		// `resultsEl.empty()` above just removed every grip and the header along
		// with every row: none of them is a row and none must be treated as one
		// by anything that walks `resultsEl`'s children, but they still have to
		// come back every render. The header comes back first (or not at all,
		// per `showHeaderRow`) so it lands in the grid's first row track ahead
		// of any heading or row appended below.
		if (this.model.showHeaderRow) this.resultsEl.appendChild(this.headerEl);
		for (const handleEl of this.resizeHandleEls) this.resultsEl.appendChild(handleEl);
		const query = this.query.trim().toLowerCase();

		// Launcher mode is a state, not a layout: the results are withheld until
		// there is a query, and everything else about the view is unchanged.
		if (this.model.launcher && !query) {
			this.renderNotice('Type to search');
			this.renderPagination(0, 0, 0);
			this.renderFooter();
			this.lastQuery = '';
			this.lastFilteredGroups = [];
			this.syncResizeHandleHeight();
		this.notifyVisibleRows();
			reportPerformance('search render', startedAt, { rows: 0 });
			return;
		}

		// Filtered first, across every group, so paging counts and slices
		// exactly what the row list is about to show. When the new query extends
		// the previous one, refining the previous filtered groups instead of the
		// full model turns this from O(all rows) into O(surviving rows).
		const source = query && this.lastQuery && query.startsWith(this.lastQuery)
			? this.lastFilteredGroups
			: this.model.groups;
		const filteredGroups: SearchGroup[] = [];
		let total = 0;
		for (const group of source) {
			const rows = query
				? group.rows.filter((row) => row.searchText.includes(query))
				: group.rows;
			if (!rows.length) continue;
			filteredGroups.push({ key: group.key, rows });
			total += rows.length;
		}
		this.lastQuery = query;
		this.lastFilteredGroups = filteredGroups;
		this.lastFilteredTotal = total;

		const pageSize = this.model.pageSize;
		const pageCount = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
		// The anchor, not the page index, is the source of truth (A2): re-deriving
		// `page` from it here is what keeps the visible rows roughly put when
		// `pageSize` changes out from under an unrelated page index.
		this.page = pageSize > 0 ? Math.max(0, Math.min(Math.floor(this.anchorIndex / pageSize), pageCount - 1)) : 0;
		this.anchorIndex = this.page * pageSize;
		const start = pageSize > 0 ? this.page * pageSize : 0;
		const end = pageSize > 0 ? start + pageSize : total;

		// Everything the base handed over, within the page, is rendered. How many
		// rows the base returned in total is the base's own limit to state; a
		// second cap here only slices what pagination itself asked for.
		const items: RenderItem[] = [];
		let index = 0;
		for (const group of filteredGroups) {
			const groupStart = index;
			index += group.rows.length;
			if (index <= start || groupStart >= end) continue;
			const pageRows = group.rows.slice(Math.max(0, start - groupStart), Math.min(group.rows.length, end - groupStart));
			if (!pageRows.length) continue;
			if (this.model.showGroupHeadings) {
				const continued = Math.max(0, start - groupStart) > 0;
				items.push({ kind: 'heading', text: group.key || 'Ungrouped', continued });
			}
			for (const row of pageRows) items.push({ kind: 'row', row });
			this.visible.push(...pageRows);
		}

		if (!total) {
			this.renderNotice(query
				? `No result for "${this.query.trim()}"`
				: this.model.emptyNotice || 'Nothing to show');
		} else if (items.length >= LARGE_RESULT_THRESHOLD) {
			const synchronousCount = Math.min(items.length, INITIAL_SYNC_ITEMS);
			this.renderItemsRange(items, 0, synchronousCount);
			if (synchronousCount < items.length) this.queueRemainingItems(items, synchronousCount, this.renderGeneration);
		} else {
			this.renderItemsRange(items, 0, items.length);
		}

		// Re-resolve the selection by the row's own identity rather than its slot:
		// a data refresh, a filter change or a page change all rebuild `visible`,
		// and a stale numeric index would silently highlight a different note.
		if (this.selectedKey) {
			const resolved = this.visible.findIndex((row) => row.key === this.selectedKey);
			this.selected = resolved >= 0 ? resolved : 0;
		} else {
			this.selected = 0;
		}
		this.selectedKey = this.visible[this.selected]?.key ?? null;
		const selectedRow = this.visible[this.selected];
		if (selectedRow) this.ensureRendered(selectedRow.key);
		this.paintSelection();
		this.renderPagination(start, total, pageSize);
		this.renderFooter();
		this.syncResizeHandleHeight();
		this.notifyVisibleRows();
		reportPerformance('search render', startedAt, { rows: this.visible.length, groups: filteredGroups.length });
	}

	/** The single call site for `onVisibleRowsChange`, reached from both exits
	 * of `renderResults`: the launcher's "nothing shown yet" path (with an
	 * empty page) and the normal path once `visible` holds the page that was
	 * just drawn. First render, paging and a query change that reshuffles the
	 * page all go through `renderResults`, so this covers all three without a
	 * separate call site for each. */
	/** Every grip is absolutely positioned, so its height cannot come from the
	 * layout: `height: 100%` and `bottom: 0` both resolve against the scroll
	 * container's visible box, not its scrollable content. It is set here
	 * instead, after a render pass settles and after each progressive batch, so
	 * every grip spans every row rather than only the ones on screen when it
	 * was drawn.
	 *
	 * Called only after the rows it measures already exist in the DOM: a
	 * multi-line content cell (`.views-ray-prop.is-content`) makes its row
	 * taller than a single-line row, and `resultsEl.scrollHeight` only
	 * reflects that once the taller rows have actually been appended, not
	 * before. Every call site in this file already runs after `appendItem`,
	 * never before it.
	 *
	 * `grid-row: 1 / -1` cannot do this job: `.views-ray-results` declares an
	 * explicit column template and no row template, so every row sits in an
	 * implicit track and `-1` resolves to the first line of the explicit grid.
	 * The span would collapse to a single row. */
	private syncResizeHandleHeight(): void {
		if (!this.resizeHandleEls.length) return;
		// Collapsed before the read, not after: an absolutely positioned child
		// still contributes to its scroll container's scrollable overflow, so a
		// grip left tall by a previous, larger render would hold `scrollHeight`
		// at the old height forever, and the list could only ever grow, never
		// shrink (e.g. turning the rows-per-page slider down). One read either
		// way, since the collapse itself is a write, not a read.
		for (const handleEl of this.resizeHandleEls) handleEl.style.height = '0px';
		const height = `${this.resultsEl.scrollHeight}px`;
		for (const handleEl of this.resizeHandleEls) handleEl.style.height = height;
	}

	/** Reported set is bounded to what is actually on screen plus a scroll
	 * margin, not every row `visible` holds: with pagination off, `visible` is
	 * the entire filtered result, and resolving content for all of it up front
	 * (a `cachedRead` per note) is the unbounded cost that made "show all"
	 * slow. Scrolling calls this again (see the `scroll` listener below), so a
	 * row not yet within the margin still fills in once it comes into view. */
	private notifyVisibleRows(): void {
		if (!this.model.hasContentColumns) return;
		this.callbacks.onVisibleRowsChange?.(this.computeOnScreenPaths());
	}

	/** Rows within the viewport plus one viewport's worth of margin on each
	 * side, restricted to rows that already have an element (progressive
	 * rendering may not have built the rest of the page yet; those get their
	 * own call to this once they are appended, see `flushQueueBudgeted`).
	 * `offsetTop` is a layout read, but only across rows already in the DOM,
	 * which the margin keeps to a small, bounded set regardless of how many
	 * rows the page actually holds. */
	private computeOnScreenPaths(): string[] {
		const marginPx = Math.max(this.resultsEl.clientHeight, 400);
		const top = this.resultsEl.scrollTop - marginPx;
		const bottom = this.resultsEl.scrollTop + this.resultsEl.clientHeight + marginPx;
		const paths: string[] = [];
		for (const rowEl of this.rowEls.values()) {
			const rowTop = rowEl.offsetTop;
			// `rowEls` is insertion ordered and rows are appended in document
			// order, so `offsetTop` only increases: once past the bottom of the
			// window there is nothing further to find. Without this the walk is
			// the whole page on every scroll frame, and with pagination off the
			// page is the whole base.
			if (rowTop > bottom) break;
			if (rowTop + rowEl.offsetHeight < top) continue;
			const path = rowEl.dataset.path;
			if (path) paths.push(path);
		}
		return paths;
	}

	/** Throttled to one pass per frame: a fast scroll fires many `scroll`
	 * events, and each pass here is a batch of `offsetTop` layout reads. */
	private scheduleVisibleRowsNotify(): void {
		if (this.visibleRowsNotifyFrame !== null) return;
		this.visibleRowsNotifyFrame = window.requestAnimationFrame(() => {
			this.visibleRowsNotifyFrame = null;
			this.notifyVisibleRows();
		});
	}

	private renderPagination(start: number, total: number, pageSize: number): void {
		this.paginationEl.empty();
		this.paginationEl.toggleClass('is-visible', pageSize > 0 && total > 0);
		if (pageSize <= 0 || !total) return;
		const shown = Math.min(pageSize, total - start);
		const pageCount = Math.max(1, Math.ceil(total / pageSize));
		const infoEl = this.paginationEl.createDiv({ cls: 'views-ray-page-info' });
		infoEl.createSpan({
			cls: 'views-ray-page-count',
			text: `${start + 1} to ${start + shown} of ${total}`,
		});
		infoEl.createSpan({
			cls: 'views-ray-page-position',
			text: `Page ${this.page + 1} of ${pageCount}`,
		});
		if (this.model.autoPaginated) {
			infoEl.createSpan({ cls: 'views-ray-page-auto', text: 'Paginated automatically' });
		}
		const navEl = this.paginationEl.createDiv({ cls: 'views-ray-page-nav' });
		const atStart = this.page <= 0;
		const atEnd = start + shown >= total;
		const firstEl = this.createPageButton(navEl, 'First');
		firstEl.disabled = atStart;
		firstEl.addEventListener('click', () => this.goToPage(0));
		const prevEl = this.createPageButton(navEl, 'Prev');
		prevEl.disabled = atStart;
		prevEl.addEventListener('click', () => this.goToPage(this.page - 1));
		const nextEl = this.createPageButton(navEl, 'Next');
		nextEl.disabled = atEnd;
		nextEl.addEventListener('click', () => this.goToPage(this.page + 1));
		const lastEl = this.createPageButton(navEl, 'Last');
		lastEl.disabled = atEnd;
		lastEl.addEventListener('click', () => this.goToPage(pageCount - 1));
	}

	/** `type="button"` keeps a stray Enter from resubmitting anything, and
	 * `tabindex="-1"` keeps Tab from walking into the bar and stranding focus
	 * off the search field, the same way a click already can. */
	private createPageButton(parentEl: HTMLElement, text: string): HTMLButtonElement {
		return parentEl.createEl('button', {
			cls: 'views-ray-page-btn',
			text,
			attr: { type: 'button', tabindex: '-1' },
		});
	}

	private renderItemsRange(items: RenderItem[], start: number, end: number): void {
		for (let i = start; i < end; i += 1) this.appendItem(items[i]);
	}

	/** Inserts before the load-more sentinel when one exists, so a queued batch
	 * lands in document order instead of after it. With no sentinel this is a
	 * plain append. */
	private appendItem(item: RenderItem): void {
		const el = item.kind === 'heading' ? this.buildHeadingEl(item) : this.buildRowEl(item.row);
		this.resultsEl.insertBefore(el, this.sentinelEl);
	}

	private buildHeadingEl(item: { text: string; continued: boolean }): HTMLElement {
		const headingEl = document.createElement('div');
		headingEl.className = 'views-ray-group';
		headingEl.textContent = item.continued ? `${item.text} (continued)` : item.text;
		headingEl.classList.toggle('is-continued', item.continued);
		return headingEl;
	}

	private buildRowEl(row: SearchRow): HTMLElement {
		const rowEl = document.createElement('div');
		rowEl.className = 'views-ray-row';
		rowEl.dataset.key = row.key;
		rowEl.dataset.path = row.path;
		const mainEl = rowEl.createDiv({ cls: 'views-ray-row-main' });
		if (row.icons.length) this.callbacks.renderIcon(mainEl.createSpan({ cls: 'views-ray-icon' }), row.icons);
		mainEl.createSpan({ cls: 'views-ray-title', text: row.title });
		if (row.subtitle) mainEl.createSpan({ cls: 'views-ray-subtitle', text: row.subtitle });
		// The cells go straight into the row: a wrapper around them would be one
		// grid item and the columns inside it would be its own, not the list's.
		if (this.model.showProperties) {
			const hasList = this.callbacks.renderProperties(rowEl, row.path);
			rowEl.toggleClass('has-list', hasList);
		}
		this.rowEls.set(row.key, rowEl);
		return rowEl;
	}

	private queueRemainingItems(items: RenderItem[], start: number, generation: number): void {
		this.pendingItems = items;
		this.pendingIndex = start;
		this.pendingGeneration = generation;
		this.sentinelEl = this.resultsEl.createDiv({ cls: 'views-ray-load-more' });
		this.queueObserver = new IntersectionObserver((records) => {
			if (records.some((record) => record.isIntersecting)) this.scheduleQueueFrame();
		}, { root: this.resultsEl, rootMargin: '600px 0px', threshold: 0.01 });
		this.queueObserver.observe(this.sentinelEl);
		this.scheduleQueueFrame();
	}

	private scheduleQueueFrame(): void {
		if (this.queueFrame !== null || this.pendingIndex >= this.pendingItems.length) return;
		const generation = this.pendingGeneration;
		this.queueFrame = window.requestAnimationFrame(() => {
			this.queueFrame = null;
			if (generation !== this.renderGeneration) return;
			this.flushQueueBudgeted();
		});
	}

	private flushQueueBudgeted(): void {
		const startedAt = performance.now();
		let count = 0;
		while (
			this.pendingIndex < this.pendingItems.length
			&& count < ROWS_PER_FRAME
			&& (count === 0 || performance.now() - startedAt < FRAME_BUDGET_MS)
		) {
			this.appendItem(this.pendingItems[this.pendingIndex]);
			this.pendingIndex += 1;
			count += 1;
		}
		// Newly appended rows may have pulled some of them within the resolve
		// margin, so this is what lets content fill in as the queue streams
		// past the viewport, not just on the next unrelated render.
		this.scheduleVisibleRowsNotify();
		if (this.pendingIndex >= this.pendingItems.length) {
			// The grip height sync (a forced `scrollHeight` reflow) used to run
			// here every frame, which on a long queue meant one forced reflow
			// per batch for the life of the load. Nothing reads a grip's height
			// while rows are still streaming in (a drag mid-load is possible but
			// rare, and `applyColumnLayout` never depends on it), so it is
			// deferred to here, once, when the queue actually drains.
			this.syncResizeHandleHeight();
			this.finishQueue();
		} else {
			this.scheduleQueueFrame();
		}
	}

	/** Guarantees keyboard navigation stays correct even mid-progressive-render:
	 * jumping to a row (Home, End, a page boundary) that has not streamed in yet
	 * forces the queue forward, in order, up to and including that row, instead
	 * of leaving the selection on a row with nothing to paint. */
	private ensureRendered(key: string): void {
		if (this.rowEls.has(key) || !this.pendingItems.length || this.pendingGeneration !== this.renderGeneration) return;
		while (this.pendingIndex < this.pendingItems.length) {
			const item = this.pendingItems[this.pendingIndex];
			this.appendItem(item);
			this.pendingIndex += 1;
			if (item.kind === 'row' && item.row.key === key) break;
		}
		if (this.pendingIndex >= this.pendingItems.length) this.finishQueue();
	}

	private finishQueue(): void {
		this.queueObserver?.disconnect();
		this.queueObserver = null;
		this.sentinelEl?.remove();
		this.sentinelEl = null;
	}

	private cancelPendingRowQueue(): void {
		this.pendingItems = [];
		this.pendingIndex = 0;
		if (this.queueFrame !== null) {
			window.cancelAnimationFrame(this.queueFrame);
			this.queueFrame = null;
		}
		this.queueObserver?.disconnect();
		this.queueObserver = null;
		this.sentinelEl = null;
	}

	/**
	 * A `max-content` property column has to be measured against every row in
	 * it, every time anything in the grid changes; that cost is what makes the
	 * view slow non-linearly rather than linearly. Measuring the resolved width
	 * once, against the bounded sample that has already rendered, and writing
	 * it back as an explicit pixel track turns every later render into
	 * independent, unmeasured rows.
	 *
	 * Only ever measures a property column with nothing stored: a column the
	 * user has dragged, or a content column (always its own fixed default,
	 * see `DEFAULT_CONTENT_COLUMN_WIDTH_REM`), keeps the width
	 * `columnWidthPx` already resolved for it and is not re-measured here.
	 * That composition is what keeps a drag on one column from reshuffling
	 * its neighbours: dragging never calls this method at all (see
	 * `handleResizePointerDown`), and when something else does call it
	 * (a data refresh, a resize past the measured width), the stored and
	 * content columns' tracks are held fixed through the natural-sizing pass
	 * below rather than reset to `max-content` alongside the rest.
	 */
	private measureAndFreezeColumns(): void {
		if (this.measureFrame !== null) return;
		this.measureFrame = window.requestAnimationFrame(() => {
			this.measureFrame = null;
			if (!this.rootEl.isConnected || !this.visible.length) return;
			this.refreshLayoutMetrics();
			// Pruned to the columns that still exist before use below, so a
			// property removed from the view (or renamed) does not keep its old
			// measured width alive in the map forever.
			const currentIds = new Set(this.model.columns.map((column) => column.id));
			for (const id of this.measuredPropertyWidthsPx.keys()) {
				if (!currentIds.has(id)) this.measuredPropertyWidthsPx.delete(id);
			}
			// Natural sizing first, and only for columns with nothing stored: a
			// frozen pixel track from a previous, differently shaped render
			// would otherwise be measured against itself, but a stored or
			// content column already knows its own width and does not need to
			// be unfrozen to find out.
			// The same track list the template, the grips and the header use: an
			// ungated `model.columns` here would lay out one set of tracks to
			// measure and another to render whenever `showProperties` is off.
			const trackColumns = this.trackColumns();
			const naturalTracks = [
				`${this.titleWidthPx()}px`,
				...trackColumns.map((column) => (
					this.isMeasuredColumn(column) ? 'max-content' : `${this.columnWidthPx(column)}px`
				)),
			];
			this.resultsEl.style.gridTemplateColumns = naturalTracks.join(' ');
			const resolved = window.getComputedStyle(this.resultsEl).gridTemplateColumns;
			const tracks = resolved.split(' ').filter(Boolean);
			trackColumns.forEach((column, i) => {
				if (!this.isMeasuredColumn(column)) return;
				// +1 to skip the title track at index 0.
				const px = parseFloat(tracks[i + 1]);
				if (Number.isFinite(px)) this.measuredPropertyWidthsPx.set(column.id, px);
			});
			this.measuredSignature = this.model.columnSignature;
			this.measuredWidth = this.resultsEl.clientWidth;
			this.rootEl.addClass('is-columns-frozen');
			this.recomputeColumnWidths();
			this.applyColumnLayout();
		});
	}

	/** True only for a property column with nothing stored: the one kind of
	 * column this view still measures against its own content. A content
	 * column is never measured (see `DEFAULT_CONTENT_COLUMN_WIDTH_REM`), and
	 * a column with a stored width already knows its width. */
	private isMeasuredColumn(column: SearchColumn): boolean {
		return column.kind === 'property' && column.storedWidth === null;
	}

	/** Resolves one column's current pixel width: the stored width if the
	 * caller has one, the fixed default for an unstored content column, or
	 * the last measured width for an unstored property column (falling back
	 * to a generic guess until the first measurement pass lands, which
	 * happens within the same frame on a fresh render). */
	private columnWidthPx(column: SearchColumn): number {
		if (column.storedWidth !== null) return clampColumnWidth(column.storedWidth);
		if (column.kind === 'content') return remToPx(DEFAULT_CONTENT_COLUMN_WIDTH_REM);
		return this.measuredPropertyWidthsPx.get(column.id) ?? remToPx(10);
	}

	private titleWidthPx(): number {
		return this.model.titleColumnWidth !== null
			? clampTitleColumnWidth(this.model.titleColumnWidth)
			: DEFAULT_TITLE_COLUMN_WIDTH;
	}

	/** Rebuilds `columnWidthsPx` from the model: the title, then every
	 * column in order. Called on every `update()` and after a measurement
	 * pass, never during a drag, which mutates the one entry being dragged
	 * directly instead (see `handleResizePointerDown`). */
	/** The columns that actually occupy a grid track. With `showProperties`
	 * off, a row leaves every property cell unbuilt, so reserving tracks for
	 * them would spend the pane's width on permanently empty columns and stand
	 * header labels over nothing. The one source of truth for the track list,
	 * so the template, the grips and the header cannot disagree about it. */
	private trackColumns(): SearchColumn[] {
		return this.model.showProperties ? this.model.columns : [];
	}

	private recomputeColumnWidths(): void {
		this.columnWidthsPx = [
			this.titleWidthPx(),
			...this.trackColumns().map((column) => this.columnWidthPx(column)),
		];
	}

	/** Writes `columnWidthsPx` to the DOM: the grid template, and every
	 * grip's `left`. The one place both are built from the same numbers, so
	 * they can never disagree about where a boundary actually is. Cheap
	 * enough to call on every pointer-move sample of a drag, since it does
	 * no layout reads of its own (`refreshLayoutMetrics` is the layout read,
	 * and it is never called from here). */
	private applyColumnLayout(): void {
		this.resultsEl.style.gridTemplateColumns = this.columnWidthsPx.map((width) => `${width}px`).join(' ');
		let widthSum = 0;
		for (let i = 0; i < this.resizeHandleEls.length; i += 1) {
			widthSum += this.columnWidthsPx[i] ?? 0;
			// Grip i sits on the boundary right after track i, centered in the
			// gap that follows it: i full gaps already passed, plus half of
			// this one.
			const left = this.paddingLeftPx + widthSum + this.gapPx * i + this.gapPx / 2;
			this.resizeHandleEls[i].style.left = `${left}px`;
		}
	}

	private refreshLayoutMetrics(): void {
		const style = window.getComputedStyle(this.resultsEl);
		this.paddingLeftPx = parseFloat(style.paddingLeft) || 0;
		this.gapPx = parseFloat(style.columnGap) || 0;
	}

	/** Grows or shrinks the grip pool to `count`, reusing as many existing
	 * elements as still fit so a render mid-drag never has to re-wire the
	 * listener the drag has pointer capture on. Trims from the end, keeping
	 * earlier grips' identity (and thus their column index) stable when the
	 * column list only shrinks or only grows. */
	private syncResizeHandles(count: number): void {
		while (this.resizeHandleEls.length < count) {
			this.resizeHandleEls.push(this.createResizeHandle(this.resizeHandleEls.length));
		}
		while (this.resizeHandleEls.length > count) {
			this.resizeHandleEls.pop()?.remove();
		}
	}

	/** `index` is the boundary this grip sits on: 0 is title|column-0, 1 is
	 * column-0|column-1, and so on. Fixed for the life of the element, not
	 * re-derived on every drag, since `syncResizeHandles` only ever grows or
	 * shrinks the pool from the end. */
	private createResizeHandle(index: number): HTMLElement {
		const handleEl = document.createElement('div');
		handleEl.className = 'views-ray-resize-handle';
		// Decorative and pointer-only: nothing about it is announced or
		// reachable by keyboard, since a column's width is not information,
		// only layout.
		handleEl.setAttribute('aria-hidden', 'true');
		handleEl.addEventListener('pointerdown', (event) => this.handleResizePointerDown(event, index));
		handleEl.addEventListener('dblclick', (event) => this.handleResizeDoubleClick(event, index));
		return handleEl;
	}

	/** Pointer capture on the grip itself, same pattern as
	 * `CollectionScrollbar`'s thumb drag: listeners live on the element that
	 * captured the pointer, not on `window`, so they are torn down with the
	 * drag rather than needing a separate cleanup path. */
	private handleResizePointerDown(event: PointerEvent, index: number): void {
		if (event.button !== 0) return;
		const handleEl = this.resizeHandleEls[index];
		if (!handleEl) return;
		event.preventDefault();
		event.stopPropagation();
		const startX = event.clientX;
		const startWidth = this.columnWidthsPx[index];
		const clamp = index === 0 ? clampTitleColumnWidth : clampColumnWidth;
		handleEl.setPointerCapture(event.pointerId);
		handleEl.addClass('is-dragging');
		const move = (moveEvent: PointerEvent): void => {
			this.columnWidthsPx[index] = clamp(startWidth + (moveEvent.clientX - startX));
			// The one pass that rewrites the template also repositions every
			// grip, since a column to the left of another grip changing width
			// moves that grip too.
			this.applyColumnLayout();
		};
		const end = (): void => {
			handleEl.removeEventListener('pointermove', move);
			handleEl.removeEventListener('pointerup', end);
			handleEl.removeEventListener('pointercancel', end);
			handleEl.removeClass('is-dragging');
			// Persisted once, here, not on every `move` above: a drag should not
			// cost the base file a write on every pointer sample.
			this.emitColumnWidthChange(index, this.columnWidthsPx[index]);
		};
		handleEl.addEventListener('pointermove', move);
		handleEl.addEventListener('pointerup', end);
		handleEl.addEventListener('pointercancel', end);
	}

	private handleResizeDoubleClick(event: MouseEvent, index: number): void {
		event.preventDefault();
		event.stopPropagation();
		if (index === 0) {
			this.columnWidthsPx[0] = DEFAULT_TITLE_COLUMN_WIDTH;
		} else {
			const column = this.model.columns[index - 1];
			this.columnWidthsPx[index] = column ? this.columnWidthPx({ ...column, storedWidth: null }) : this.columnWidthsPx[index];
		}
		this.applyColumnLayout();
		this.emitColumnWidthChange(index, null);
	}

	/** `index` 0 is the title; the caller resolves its own storage key for
	 * that case (the title property), since the renderer has no notion of
	 * `titleProperty`. Every other index maps to `model.columns[index - 1]`. */
	private emitColumnWidthChange(index: number, width: number | null): void {
		if (index === 0) {
			this.callbacks.onColumnWidthChange?.({ kind: 'title', id: '', width });
			return;
		}
		const column = this.model.columns[index - 1];
		if (!column) return;
		this.callbacks.onColumnWidthChange?.({ kind: column.kind, id: column.id, width });
	}

	private renderNotice(text: string): void {
		this.resultsEl.createDiv({ cls: 'views-ray-notice', text });
	}

	/** The keyboard language is only useful if it is written down where it is used. */
	private renderFooter(): void {
		this.footerEl.empty();
		const hints: [string, string][] = [
			['↑ ↓', 'navigate'],
			['↵', 'open'],
			['⇧ ↵', 'new pane'],
			['alt ↵', 'create'],
			['alt E', 'actions'],
			['alt C', 'copy link'],
			['alt R', 'reveal'],
		];
		for (const [keys, label] of hints) {
			const hintEl = this.footerEl.createSpan({ cls: 'views-ray-hint' });
			hintEl.createSpan({ cls: 'views-ray-key', text: keys });
			hintEl.createSpan({ cls: 'views-ray-hint-label', text: label });
		}
	}
}
