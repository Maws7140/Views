import { isInteractiveTarget } from '../ui/EntryInteractions';
import { reportPerformance } from '../performance/metrics';

/**
 * DOM only. Modelled on `SearchRenderer`: the same subgrid-per-row layout so
 * a value lands in the same column in every row, the same key scheme so a
 * duplicated row (a file that a list-valued `groupBy` puts in two groups)
 * paints its checkbox state consistently, and the same callbacks-out shape
 * so `CmsView` never has to reach into this file's DOM to find out what
 * happened.
 *
 * Unlike `SearchRenderer`, a CMS column never measures itself against its
 * own content: a bulk-edit table's job is to look the same shape every time
 * it renders, not to hug whatever text happens to be in the selection this
 * time, so every property column starts at one fixed default and the user
 * drags it from there, exactly the way a content column in Search already
 * does. There is also no progressive render queue: a page is capped by
 * `pageSize` the same way Search's is, so the row count actually on screen
 * at once is already bounded by the time this ever has to draw it.
 */

export interface CmsRow {
	path: string;
	/** `${groupIndex}:${rowIndex}:${path}`, the same scheme `SearchRow.key`
	 * uses and for the same reason: a file duplicated across two groups
	 * produces two rows sharing one path, so DOM identity has to be finer
	 * than the path while selection (owned by `CmsView`) stays keyed on it. */
	key: string;
	title: string;
	icons: string[];
	selected: boolean;
	/** Resolved by `CmsView.appearance()`'s colour pipeline, same vocabulary
	 * as a Kanban card or Collection card. `undefined` means no colour, the
	 * plain row. */
	color?: string;
}

export interface CmsGroup {
	key: string;
	rows: CmsRow[];
}

export interface CmsColumn {
	id: string;
	label: string;
	storedWidth: number | null;
}

export interface CmsModel {
	groups: CmsGroup[];
	showGroupHeadings: boolean;
	columns: CmsColumn[];
	titleLabel: string;
	titleColumnWidth: number | null;
	density: 'comfortable' | 'compact';
	/** 0 means off: every row in every group renders on one page. */
	pageSize: number;
	autoPaginated: boolean;
	emptyNotice: string;
	/** How many of the selection are painted somewhere on the current page,
	 * used to drive the header checkbox's indeterminate state; the actual
	 * counting for the footer text lives in `CmsView` (`cmsSelection.partition`). */
	selectedOnPage: number;
	totalOnPage: number;
	/** Footer text, built by `CmsView` from `cmsSelection.partition` and the
	 * property inspector, so this file never has to know the selection
	 * algebra, only how to print a line and wire up its buttons. */
	footer: CmsFooterModel;
}

export interface CmsFooterModel {
	summary: string;
	/** Disabled (and, when there is nothing selected, simply not very useful)
	 * rather than hidden: a bulk-editor toolbar that appears and disappears
	 * as the selection changes is harder to find with the mouse than one
	 * that stays put and greys out. */
	hasSelection: boolean;
	propertiesLabel: string;
	/** 'Select all 214 notes': always enabled (unlike the other two buttons),
	 * since it is exactly as useful with nothing selected as with everything
	 * selected. */
	selectAllLabel: string;
}

export const DEFAULT_TITLE_COLUMN_WIDTH = 224;
export const MIN_TITLE_COLUMN_WIDTH = 128;
export const MAX_TITLE_COLUMN_WIDTH = 640;
export const MIN_COLUMN_WIDTH = 60;
export const MAX_COLUMN_WIDTH = 960;
/** A property column's untouched width, in rem so it scales with the user's
 * font size the way Search's content-column default does. */
const DEFAULT_COLUMN_WIDTH_REM = 12;
/** Fixed and not part of the resizable track set: a checkbox never needs
 * more room and giving it a grip would only invite an accidental drag right
 * at the row's most-clicked pixel. */
const CHECKBOX_COLUMN_WIDTH = 36;
/** How far a pointer has to travel sideways on a header before the gesture
 * counts as a column drag rather than a stray click or the start of a pan. */
const REORDER_DRAG_THRESHOLD_PX = 6;

function clampTitleColumnWidth(width: number): number {
	return Math.min(MAX_TITLE_COLUMN_WIDTH, Math.max(MIN_TITLE_COLUMN_WIDTH, width));
}

function clampColumnWidth(width: number): number {
	return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width));
}

function remToPx(rem: number): number {
	const rootFontSize = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
	return rem * (Number.isFinite(rootFontSize) ? rootFontSize : 16);
}

/** `index` 0 is the title; the caller resolves its own storage key for that
 * case, the same convention `SearchRenderer.ColumnWidthChange` uses. */
export interface CmsColumnWidthChange {
	kind: 'title' | 'property';
	id: string;
	width: number | null;
}

export interface CmsCallbacks {
	open(path: string, newLeaf: boolean): void;
	menu(path: string, anchor: HTMLElement): void;
	renderIcon(containerEl: HTMLElement, icons: string[]): void;
	/** Same contract as `SearchCallbacks.renderProperties`: paints the row's
	 * property cells and reports whether any of them is a list value, so the
	 * row can be marked without a `:has()` selector. */
	renderProperties(containerEl: HTMLElement, path: string): boolean;
	/** A row's own checkbox. `shiftKey` and `visibleIndex` are passed through
	 * untouched, along with the exact flattened path order this page is
	 * showing right now, so `CmsView` can decide between `toggle` and
	 * `setRange` (`cmsSelection.ts`) over that same order without this file
	 * knowing selection exists, and without the two ever risking a different
	 * idea of what "the visible order" means. */
	onToggleRow(path: string, visibleIndex: number, visiblePaths: readonly string[], shiftKey: boolean): void;
	/** The header checkbox: true means "select everything on this page,"
	 * false means "clear everything on this page." Whether that is
	 * indeterminate right now is the model's `selectedOnPage`, not state this
	 * file tracks itself, and `visiblePaths` is this page's exact path order
	 * for the same reason `onToggleRow` carries it. */
	onToggleAllOnPage(checked: boolean, visiblePaths: readonly string[]): void;
	onOpenProperties(): void;
	onClearSelection(): void;
	onSelectAllMatching(): void;
	/** Always reachable, selection or not: history is about what was already
	 * done, not what is selected right now. */
	onOpenHistory(): void;
	onColumnWidthChange?(change: CmsColumnWidthChange): void;
	/** A property column was dragged to a new place. `fromIndex` indexes
	 * `model.columns`; `toBoundary` is a *boundary* index in `0..columns.length`,
	 * where boundary `b` means "immediately before the column currently at `b`"
	 * and `columns.length` means "at the end". Reporting the boundary rather
	 * than a destination index keeps the ambiguous cases (dropping a column on
	 * its own left or right edge, both of which are no-ops) decidable by the
	 * caller instead of guessed at here. */
	onColumnOrderChange?(fromIndex: number, toBoundary: number): void;
}

const EMPTY_MODEL: CmsModel = {
	groups: [],
	showGroupHeadings: false,
	columns: [],
	titleLabel: '',
	titleColumnWidth: null,
	density: 'comfortable',
	pageSize: 0,
	autoPaginated: false,
	emptyNotice: '',
	selectedOnPage: 0,
	totalOnPage: 0,
	footer: { summary: '', hasSelection: false, propertiesLabel: 'Properties', selectAllLabel: 'Select all' },
};

export class CmsRenderer {
	private readonly rootEl: HTMLElement;
	private readonly resultsEl: HTMLElement;
	private readonly headerEl: HTMLElement;
	private readonly headerCheckboxEl: HTMLInputElement;
	private readonly paginationEl: HTMLElement;
	private readonly footerEl: HTMLElement;
	private readonly footerSummaryEl: HTMLElement;
	private readonly footerPropertiesBtn: HTMLButtonElement;
	private readonly footerSelectAllBtn: HTMLButtonElement;
	private readonly footerClearBtn: HTMLButtonElement;

	private model: CmsModel = EMPTY_MODEL;
	/** Absolute index within the flattened, on-page row order: what
	 * `onToggleRow` reports so `CmsView` can build a shift-click range over
	 * exactly the rows this page is showing, the same flattening
	 * `cmsSelection.setRange` expects. */
	private visiblePaths: string[] = [];
	private page = 0;
	private readonly rowEls = new Map<string, HTMLElement>();
	private readonly resizeHandleEls: HTMLElement[] = [];
	private columnWidthsPx: number[] = [];
	private paddingLeftPx = 0;
	private gapPx = 0;
	/** The x offset of each drop boundary, in the scroll container's own
	 * coordinates. Boundary `i` is the same place resize grip `i` sits, so
	 * this is filled in by `applyColumnLayout` alongside the grip positions
	 * rather than recomputed during a drag. */
	private boundaryLeftsPx: number[] = [];
	private readonly dropIndicatorEl: HTMLElement;
	private readonly resizeObserver: ResizeObserver;

	constructor(containerEl: HTMLElement, private readonly callbacks: CmsCallbacks) {
		this.rootEl = containerEl.createDiv({ cls: 'views-cms' });
		this.resultsEl = this.rootEl.createDiv({ cls: 'views-cms-results' });
		this.headerEl = document.createElement('div');
		this.headerEl.className = 'views-cms-header';
		const headerCheckboxCell = this.headerEl.createDiv({ cls: 'views-cms-header-cell views-cms-checkbox-cell' });
		this.headerCheckboxEl = headerCheckboxCell.createEl('input', {
			type: 'checkbox',
			attr: { 'aria-label': 'Select all on this page' },
		});
		this.headerCheckboxEl.addEventListener('click', () => {
			this.callbacks.onToggleAllOnPage(this.headerCheckboxEl.checked, this.visiblePaths);
		});
		this.dropIndicatorEl = document.createElement('div');
		this.dropIndicatorEl.className = 'views-cms-drop-indicator';
		this.dropIndicatorEl.setAttribute('aria-hidden', 'true');
		this.paginationEl = this.rootEl.createDiv({ cls: 'views-cms-pagination' });
		this.footerEl = this.rootEl.createDiv({ cls: 'views-cms-footer' });
		this.footerSummaryEl = this.footerEl.createDiv({ cls: 'views-cms-footer-summary' });
		const actionsEl = this.footerEl.createDiv({ cls: 'views-cms-footer-actions' });
		const historyBtn = actionsEl.createEl('button', { cls: 'views-cms-footer-btn', text: 'History', attr: { type: 'button' } });
		historyBtn.addEventListener('click', () => this.callbacks.onOpenHistory());
		this.footerPropertiesBtn = actionsEl.createEl('button', {
			cls: 'views-cms-footer-btn mod-cta',
			text: 'Properties',
			attr: { type: 'button' },
		});
		this.footerPropertiesBtn.addEventListener('click', () => this.callbacks.onOpenProperties());
		this.footerSelectAllBtn = actionsEl.createEl('button', {
			cls: 'views-cms-footer-btn',
			text: this.model.footer.selectAllLabel,
			attr: { type: 'button' },
		});
		this.footerSelectAllBtn.addEventListener('click', () => this.callbacks.onSelectAllMatching());
		this.footerClearBtn = actionsEl.createEl('button', {
			cls: 'views-cms-footer-btn',
			text: 'Clear selection',
			attr: { type: 'button' },
		});
		this.footerClearBtn.addEventListener('click', () => this.callbacks.onClearSelection());

		this.resultsEl.addEventListener('click', (event) => this.handleResultsClick(event));
		this.resultsEl.addEventListener('contextmenu', (event) => {
			const rowEl = event.target instanceof Element ? event.target.closest<HTMLElement>('.views-cms-row') : null;
			if (!rowEl?.dataset.path) return;
			event.preventDefault();
			this.callbacks.menu(rowEl.dataset.path, rowEl);
		});
		this.resizeObserver = new ResizeObserver(() => this.applyColumnLayout());
		this.resizeObserver.observe(this.resultsEl);
	}

	update(model: CmsModel): void {
		this.model = model;
		this.rootEl.toggleClass('is-compact', model.density === 'compact');
		this.refreshLayoutMetrics();
		// One grip for the title column plus one per property column: see
		// `applyColumnLayout`'s indexing convention.
		this.syncResizeHandles(model.columns.length + 1);
		this.recomputeColumnWidths();
		this.syncHeader();
		this.renderResults();
		this.applyColumnLayout();
		this.syncFooter();
	}

	destroy(): void {
		this.resizeObserver.disconnect();
		for (const handleEl of this.resizeHandleEls) handleEl.remove();
		this.resizeHandleEls.length = 0;
		this.dropIndicatorEl.remove();
		this.rootEl.remove();
	}

	private handleResultsClick(event: MouseEvent): void {
		const rowEl = event.target instanceof Element ? event.target.closest<HTMLElement>('.views-cms-row') : null;
		const path = rowEl?.dataset.path;
		if (!path) return;
		// The row's own checkbox toggles selection before the general
		// interactive-target check below, since it would otherwise match
		// that check (it is an `input`) and do nothing at all.
		const checkboxHit = event.target instanceof Element && event.target.closest('.views-cms-row-checkbox');
		if (checkboxHit) {
			this.callbacks.onToggleRow(path, this.visiblePaths.indexOf(path), this.visiblePaths, event.shiftKey);
			return;
		}
		// Anything else interactive (a rendered boolean property's own
		// checkbox, a link) handles its own click and must not also open the
		// file underneath it.
		if (isInteractiveTarget(event)) return;
		this.callbacks.open(path, event.metaKey || event.ctrlKey);
	}

	private syncHeader(): void {
		// Rebuilt from the checkbox cell down: the checkbox cell itself is
		// created once in the constructor and never touched here, since
		// clearing it would drop the listener along with the element.
		for (const child of Array.from(this.headerEl.children).slice(1)) child.remove();
		const titleCell = this.headerEl.createDiv({ cls: 'views-cms-header-cell', text: this.model.titleLabel });
		titleCell.addClass('views-cms-title-cell');
		this.model.columns.forEach((column, index) => {
			const cellEl = this.headerEl.createDiv({ cls: 'views-cms-header-cell is-reorderable', text: column.label });
			cellEl.setAttr('title', `${column.label} (drag to move this column)`);
			cellEl.addEventListener('pointerdown', (event) => this.handleReorderPointerDown(event, index, cellEl));
		});
		const allSelected = this.model.totalOnPage > 0 && this.model.selectedOnPage === this.model.totalOnPage;
		const someSelected = this.model.selectedOnPage > 0 && !allSelected;
		this.headerCheckboxEl.checked = allSelected;
		this.headerCheckboxEl.indeterminate = someSelected;
		this.headerCheckboxEl.disabled = this.model.totalOnPage === 0;
	}

	private renderResults(): void {
		const startedAt = performance.now();
		this.resultsEl.empty();
		this.rowEls.clear();
		this.visiblePaths = [];
		this.resultsEl.appendChild(this.headerEl);
		for (const handleEl of this.resizeHandleEls) this.resultsEl.appendChild(handleEl);
		this.resultsEl.appendChild(this.dropIndicatorEl);

		const pageSize = this.model.pageSize;
		const total = this.model.groups.reduce((sum, group) => sum + group.rows.length, 0);
		const pageCount = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
		this.page = Math.max(0, Math.min(this.page, pageCount - 1));
		const start = pageSize > 0 ? this.page * pageSize : 0;
		const end = pageSize > 0 ? start + pageSize : total;

		if (!total) {
			this.resultsEl.createDiv({ cls: 'views-cms-notice', text: this.model.emptyNotice || 'Nothing to show' });
			this.renderPagination(0, 0, 0);
			return;
		}

		let index = 0;
		for (const group of this.model.groups) {
			const groupStart = index;
			index += group.rows.length;
			if (index <= start || groupStart >= end) continue;
			const pageRows = group.rows.slice(Math.max(0, start - groupStart), Math.min(group.rows.length, end - groupStart));
			if (!pageRows.length) continue;
			if (this.model.showGroupHeadings) {
				const headingEl = this.resultsEl.createDiv({ cls: 'views-cms-group', text: group.key || 'Ungrouped' });
				headingEl.classList.toggle('is-continued', Math.max(0, start - groupStart) > 0);
			}
			for (const row of pageRows) {
				this.resultsEl.appendChild(this.buildRowEl(row));
				this.visiblePaths.push(row.path);
			}
		}
		this.renderPagination(start, total, pageSize);
		reportPerformance('cms rows render', startedAt, {
			total,
			mounted: this.visiblePaths.length,
			pageSize,
		});
	}

	private buildRowEl(row: CmsRow): HTMLElement {
		const rowEl = document.createElement('div');
		rowEl.className = 'views-cms-row';
		rowEl.dataset.key = row.key;
		rowEl.dataset.path = row.path;
		rowEl.toggleClass('is-selected', row.selected);
		if (row.color) {
			rowEl.addClass('has-value-color');
			rowEl.style.setProperty('--views-property-color', row.color);
		}

		const checkboxCell = rowEl.createDiv({ cls: 'views-cms-checkbox-cell' });
		const checkboxEl = checkboxCell.createEl('input', {
			cls: 'views-cms-row-checkbox',
			type: 'checkbox',
			attr: { 'aria-label': `Select ${row.title}` },
		});
		checkboxEl.checked = row.selected;

		const titleCell = rowEl.createDiv({ cls: 'views-cms-title-cell' });
		if (row.icons.length) this.callbacks.renderIcon(titleCell.createSpan({ cls: 'views-cms-icon' }), row.icons);
		titleCell.createSpan({ cls: 'views-cms-title', text: row.title });

		const hasList = this.callbacks.renderProperties(rowEl, row.path);
		rowEl.toggleClass('has-list', hasList);

		this.rowEls.set(row.key, rowEl);
		return rowEl;
	}

	private renderPagination(start: number, total: number, pageSize: number): void {
		this.paginationEl.empty();
		this.paginationEl.toggleClass('is-visible', pageSize > 0 && total > 0);
		if (pageSize <= 0 || !total) return;
		const shown = Math.min(pageSize, total - start);
		const pageCount = Math.max(1, Math.ceil(total / pageSize));
		const infoEl = this.paginationEl.createDiv({ cls: 'views-cms-page-info' });
		infoEl.createSpan({ text: `${start + 1} to ${start + shown} of ${total}` });
		if (this.model.autoPaginated) {
			infoEl.createSpan({ cls: 'views-cms-page-auto', text: 'Paginated automatically' });
		}
		const navEl = this.paginationEl.createDiv({ cls: 'views-cms-page-nav' });
		const atStart = this.page <= 0;
		const atEnd = start + shown >= total;
		const prevEl = this.pageButton(navEl, 'Prev');
		prevEl.disabled = atStart;
		prevEl.addEventListener('click', () => this.goToPage(this.page - 1));
		const positionEl = navEl.createSpan({ cls: 'views-cms-page-position', text: `Page ${this.page + 1} of ${pageCount}` });
		positionEl.setAttr('aria-hidden', 'true');
		const nextEl = this.pageButton(navEl, 'Next');
		nextEl.disabled = atEnd;
		nextEl.addEventListener('click', () => this.goToPage(this.page + 1));
	}

	private pageButton(parentEl: HTMLElement, text: string): HTMLButtonElement {
		return parentEl.createEl('button', { cls: 'views-cms-page-btn', text, attr: { type: 'button', tabindex: '-1' } });
	}

	private goToPage(page: number): void {
		this.page = Math.max(0, page);
		this.renderResults();
		this.applyColumnLayout();
		this.syncFooter();
		this.resultsEl.scrollTop = 0;
	}

	private syncFooter(): void {
		this.footerSummaryEl.setText(this.model.footer.summary);
		this.footerPropertiesBtn.disabled = !this.model.footer.hasSelection;
		this.footerClearBtn.disabled = !this.model.footer.hasSelection;
		this.footerPropertiesBtn.setText(this.model.footer.propertiesLabel);
		this.footerSelectAllBtn.setText(this.model.footer.selectAllLabel);
	}

	// --- Column layout: fixed widths, drag to resize, no content measuring.
	// See the file banner comment for why this deliberately does not follow
	// SearchRenderer's measure-and-freeze pass.

	private refreshLayoutMetrics(): void {
		const style = window.getComputedStyle(this.resultsEl);
		this.paddingLeftPx = parseFloat(style.paddingLeft) || 0;
		this.gapPx = parseFloat(style.columnGap) || 0;
	}

	private recomputeColumnWidths(): void {
		this.columnWidthsPx = [
			CHECKBOX_COLUMN_WIDTH,
			this.model.titleColumnWidth !== null ? clampTitleColumnWidth(this.model.titleColumnWidth) : DEFAULT_TITLE_COLUMN_WIDTH,
			...this.model.columns.map((column) => (
				column.storedWidth !== null ? clampColumnWidth(column.storedWidth) : remToPx(DEFAULT_COLUMN_WIDTH_REM)
			)),
		];
	}

	/** Grip `i` sits on the boundary right after track `i + 1` (index 0 in
	 * `columnWidthsPx` is the fixed checkbox column, which never gets a
	 * grip): grip 0 is title|column-0, grip 1 is column-0|column-1, and so
	 * on, the same offset-by-one-for-the-title convention `SearchRenderer`
	 * uses for its own title-then-columns track list. */
	private applyColumnLayout(): void {
		this.resultsEl.style.gridTemplateColumns = this.columnWidthsPx.map((width) => `${width}px`).join(' ');
		let widthSum = this.columnWidthsPx[0] ?? 0;
		this.boundaryLeftsPx = [];
		for (let i = 0; i < this.resizeHandleEls.length; i += 1) {
			widthSum += this.columnWidthsPx[i + 1] ?? 0;
			const left = this.paddingLeftPx + widthSum + this.gapPx * (i + 1) + this.gapPx / 2;
			this.resizeHandleEls[i].style.left = `${left}px`;
			this.boundaryLeftsPx.push(left);
		}
		this.syncResizeHandleHeight();
	}

	private syncResizeHandleHeight(): void {
		if (!this.resizeHandleEls.length) return;
		// Measured with the overlays collapsed, since an overlay already
		// sized to the old scroll height would keep that height alive and the
		// measurement would never shrink back.
		for (const handleEl of this.resizeHandleEls) handleEl.style.height = '0px';
		this.dropIndicatorEl.style.height = '0px';
		const height = `${this.resultsEl.scrollHeight}px`;
		for (const handleEl of this.resizeHandleEls) handleEl.style.height = height;
		this.dropIndicatorEl.style.height = height;
	}

	/** One grip per boundary after the title column: title|column-0,
	 * column-0|column-1, and so on. `count` is `model.columns.length`. */
	private syncResizeHandles(count: number): void {
		while (this.resizeHandleEls.length < count) {
			this.resizeHandleEls.push(this.createResizeHandle(this.resizeHandleEls.length));
		}
		while (this.resizeHandleEls.length > count) {
			this.resizeHandleEls.pop()?.remove();
		}
	}

	private createResizeHandle(index: number): HTMLElement {
		const handleEl = document.createElement('div');
		handleEl.className = 'views-cms-resize-handle';
		handleEl.setAttribute('aria-hidden', 'true');
		handleEl.addEventListener('pointerdown', (event) => this.handleResizePointerDown(event, index));
		handleEl.addEventListener('dblclick', (event) => this.handleResizeDoubleClick(event, index));
		return handleEl;
	}

	/** `index` 0 is the title grip; `index` i (i >= 1) resizes
	 * `model.columns[i - 1]`. `columnWidthsPx[index + 1]` is the track it
	 * resizes either way (checkbox occupies slot 0, title slot 1, so the
	 * title grip at `index` 0 already lines up with `+ 1`). */
	private handleResizePointerDown(event: PointerEvent, index: number): void {
		if (event.button !== 0) return;
		const handleEl = this.resizeHandleEls[index];
		if (!handleEl) return;
		event.preventDefault();
		event.stopPropagation();
		const startX = event.clientX;
		const trackIndex = index + 1;
		const startWidth = this.columnWidthsPx[trackIndex];
		const clamp = index === 0 ? clampTitleColumnWidth : clampColumnWidth;
		handleEl.setPointerCapture(event.pointerId);
		handleEl.addClass('is-dragging');
		const move = (moveEvent: PointerEvent): void => {
			this.columnWidthsPx[trackIndex] = clamp(startWidth + (moveEvent.clientX - startX));
			this.applyColumnLayout();
		};
		const end = (): void => {
			handleEl.removeEventListener('pointermove', move);
			handleEl.removeEventListener('pointerup', end);
			handleEl.removeEventListener('pointercancel', end);
			handleEl.removeClass('is-dragging');
			this.emitColumnWidthChange(index, this.columnWidthsPx[trackIndex]);
		};
		handleEl.addEventListener('pointermove', move);
		handleEl.addEventListener('pointerup', end);
		handleEl.addEventListener('pointercancel', end);
	}

	private handleResizeDoubleClick(event: MouseEvent, index: number): void {
		event.preventDefault();
		event.stopPropagation();
		const trackIndex = index + 1;
		this.columnWidthsPx[trackIndex] = index === 0 ? DEFAULT_TITLE_COLUMN_WIDTH : remToPx(DEFAULT_COLUMN_WIDTH_REM);
		this.applyColumnLayout();
		this.emitColumnWidthChange(index, null);
	}

	// --- Column reorder: drag a property header onto a boundary.

	/**
	 * Deliberately pointer-driven rather than HTML5 drag and drop. The header
	 * lives inside the same scroll container as the rows, and a native drag
	 * would give us a drag image of a grid cell plus a `dragover` stream in
	 * viewport coordinates that still has to be translated back through
	 * `scrollLeft` anyway, for none of the benefit.
	 *
	 * The drag does not begin on `pointerdown`: it waits for
	 * `REORDER_DRAG_THRESHOLD_PX` of horizontal movement first. Until that
	 * point nothing is captured and nothing is prevented, so a touch that was
	 * really a pan of a table wider than the pane still scrolls the way it
	 * always did, and the browser cancels our pointer stream on its own.
	 */
	private handleReorderPointerDown(event: PointerEvent, index: number, cellEl: HTMLElement): void {
		if (event.button !== 0) return;
		const startX = event.clientX;
		let dragging = false;

		const move = (moveEvent: PointerEvent): void => {
			if (!dragging) {
				if (Math.abs(moveEvent.clientX - startX) < REORDER_DRAG_THRESHOLD_PX) return;
				dragging = true;
				cellEl.setPointerCapture(moveEvent.pointerId);
				cellEl.addClass('is-reordering');
				this.dropIndicatorEl.addClass('is-visible');
			}
			this.showDropBoundary(this.boundaryForClientX(moveEvent.clientX));
		};
		const end = (endEvent: PointerEvent): void => {
			cellEl.removeEventListener('pointermove', move);
			cellEl.removeEventListener('pointerup', end);
			cellEl.removeEventListener('pointercancel', end);
			if (!dragging) return;
			cellEl.removeClass('is-reordering');
			this.dropIndicatorEl.removeClass('is-visible');
			// `pointercancel` means the gesture was taken over (a scroll, a
			// system gesture), which is a cancellation and not a drop.
			if (endEvent.type === 'pointercancel') return;
			const boundary = this.boundaryForClientX(endEvent.clientX);
			// Either edge of the column being dragged puts it back exactly
			// where it started, so neither is worth a config write.
			if (boundary === index || boundary === index + 1) return;
			this.callbacks.onColumnOrderChange?.(index, boundary);
		};
		cellEl.addEventListener('pointermove', move);
		cellEl.addEventListener('pointerup', end);
		cellEl.addEventListener('pointercancel', end);
	}

	/** Nearest drop boundary to a viewport x. `boundaryLeftsPx` is in the
	 * scroll container's own coordinates, so the pointer has to be translated
	 * into them through the container's box and `scrollLeft` before the
	 * comparison means anything. */
	private boundaryForClientX(clientX: number): number {
		const rect = this.resultsEl.getBoundingClientRect();
		const x = clientX - rect.left + this.resultsEl.scrollLeft;
		let best = 0;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (let i = 0; i < this.boundaryLeftsPx.length; i += 1) {
			const distance = Math.abs(this.boundaryLeftsPx[i] - x);
			if (distance >= bestDistance) continue;
			bestDistance = distance;
			best = i;
		}
		return best;
	}

	private showDropBoundary(boundary: number): void {
		const left = this.boundaryLeftsPx[boundary];
		if (left === undefined) return;
		this.dropIndicatorEl.style.left = `${left}px`;
	}

	private emitColumnWidthChange(index: number, width: number | null): void {
		if (index === 0) {
			this.callbacks.onColumnWidthChange?.({ kind: 'title', id: '', width });
			return;
		}
		const column = this.model.columns[index - 1];
		if (!column) return;
		this.callbacks.onColumnWidthChange?.({ kind: 'property', id: column.id, width });
	}
}
