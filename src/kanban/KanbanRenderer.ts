import { App, setIcon, type BasesPropertyId, type Value } from 'obsidian';
import { renderCollectionIcon } from '../collection/appearance';
import { CollectionScrollbar } from '../collection/CollectionScrollbar';
import { reportPerformance } from '../performance/metrics';
import { RenderScheduler } from '../performance/RenderScheduler';
import { renderPropertyValue } from '../ui/PropertyValueRenderer';
import type { ColorAssigner } from '../table-colors/palettes';
import { NO_LANE_KEY } from '../logic/lanes';
import { kanbanCellKey } from './cellKey';
import {
	calculateKanbanCardWindow,
	calculateKanbanColumnWindow,
	insertionIndexForVisibleCards,
	normalizeDraggedInsertionIndex,
	reconcileKeyedWindow,
} from './windowing';
import { markIconPickable } from '../ui/iconPickTarget';

export interface KanbanCardProperty {
	property: string;
	displayName: string;
	value: unknown;
	palette?: string[];
	/** Set when the board wants two values of one property to differ. */
	colors?: ColorAssigner;
}

export interface KanbanCard {
	id: string;
	title: string;
	laneKey: string;
	icons: string[];
	properties: KanbanCardProperty[];
	color?: string;
	cover?: string | null;
}

export interface KanbanColumn {
	key: string;
	label: string;
	color?: string;
	/** Frontmatter icon of a note matching this value, when one exists. */
	icon?: string;
	count: number;
	/**
	 * Lane key to card ids, ordered by the native sort. Ids only: building a
	 * card model means resolving icons and every property, which must not
	 * happen for cards that are nowhere near the viewport.
	 */
	cards: Map<string, string[]>;
}

export interface KanbanLane {
	key: string;
	label: string;
	color?: string;
	count: number;
}

export interface KanbanModel {
	columns: KanbanColumn[];
	lanes: KanbanLane[];
	hasLanes: boolean;
	columnWidth: number;
	coverHeight: number;
	/** Fixed board height in pixels; 0 fills the available space. */
	viewportHeight: number;
	showCounts: boolean;
	compact: boolean;
	canDrag: boolean;
	dragDisabledReason: string;
	canReorder: boolean;
	collapsedLanes: string[];
	/** Reversible global experiment; false keeps the established renderer. */
	windowed: boolean;
}

export interface KanbanDropTarget {
	cardId: string;
	columnKey: string;
	laneKey: string;
	/** Index within the destination cell, in visual order. */
	index: number;
}

export interface KanbanRendererCallbacks {
	/** Resolved only for cards that are actually being rendered. */
	resolveCard: (cardId: string, laneKey: string) => KanbanCard | null;
	onDrop?: (target: KanbanDropTarget) => Promise<void> | void;
	onColumnReorder?: (order: string[]) => void;
	onSwimlaneReorder?: (order: string[]) => void;
	onLaneToggle?: (laneKey: string, collapsed: boolean) => void;
}

const DRAG_THRESHOLD = 4;
const AUTOSCROLL_EDGE = 72;
const AUTOSCROLL_SPEED = 18;
/** Cards rendered per cell up front, and per reveal as the cell is scrolled. */
const CARD_CHUNK = 25;
const CARD_POOL_LIMIT = 40;
const HEADER_POOL_LIMIT = 8;
const CELL_POOL_LIMIT = 12;

export class KanbanRenderer {
	private rootEl: HTMLElement;
	private boardEl!: HTMLElement;
	private headerEl!: HTMLElement;
	private bodyEl!: HTMLElement;
	private noticeEl!: HTMLElement;
	private model: KanbanModel | null = null;
	private scrollbars: CollectionScrollbar[] = [];
	private readonly collapsedLanes = new Set<string>();
	private dragState: DragState | null = null;
	private suppressLaneClick = false;
	private autoScrollFrame: number | null = null;
	private readonly revealed = new Map<string, number>();
	private revealObserver!: IntersectionObserver;
	private readonly scheduler = new RenderScheduler(() => this.draw());
	private modelRevision = 0;
	private windowedRevision = -1;
	private readonly columnHeads = new Map<string, HTMLElement>();
	private readonly laneViews = new Map<string, WindowedLaneView>();
	private readonly cardPool: HTMLElement[] = [];
	private readonly headerPool: HTMLElement[] = [];
	private readonly cellPool: WindowedCellView[] = [];

	constructor(
		private readonly hostEl: HTMLElement,
		private readonly app: App,
		private readonly callbacks: KanbanRendererCallbacks,
	) {
		this.rootEl = this.createDom();
	}

	update(model: KanbanModel): void {
		this.model = model;
		this.modelRevision += 1;
		// Collapse state is owned by the view config, so it survives reloads.
		this.collapsedLanes.clear();
		for (const laneKey of model.collapsedLanes) this.collapsedLanes.add(laneKey);
		this.scheduler.schedule();
	}

	destroy(): void {
		this.scheduler.cancel();
		this.cancelDrag();
		this.revealObserver.disconnect();
		for (const scrollbar of this.scrollbars) scrollbar.destroy();
		this.scrollbars = [];
		this.rootEl.removeEventListener('pointerdown', this.handlePointerDown);
		this.rootEl.removeEventListener('click', this.handleClick);
		this.boardEl.removeEventListener('scroll', this.handleBoardScroll);
		this.hostEl.empty();
	}

	private createDom(): HTMLElement {
		this.hostEl.empty();
		const root = this.hostEl.createDiv({ cls: 'views-kanban' });
		this.noticeEl = root.createDiv({ cls: 'views-kanban-notice' });
		this.boardEl = root.createDiv({ cls: 'views-kanban-board', attr: { tabIndex: 0 } });
		this.headerEl = this.boardEl.createDiv({ cls: 'views-kanban-header' });
		this.bodyEl = this.boardEl.createDiv({ cls: 'views-kanban-body' });
		root.addEventListener('pointerdown', this.handlePointerDown);
		root.addEventListener('click', this.handleClick);
		this.boardEl.addEventListener('scroll', this.handleBoardScroll, { passive: true });
		this.revealObserver = new IntersectionObserver(this.handleReveal, {
			root: this.boardEl,
			rootMargin: '200px',
		});
		this.scrollbars = [
			new CollectionScrollbar(this.boardEl, root, 'horizontal'),
			new CollectionScrollbar(this.boardEl, root, 'vertical'),
		];
		return root;
	}

	private draw(): void {
		const model = this.model;
		if (!model) return;
		const startedAt = performance.now();

		this.rootEl.toggleClass('is-compact', model.compact);
		this.rootEl.style.setProperty('--views-kanban-column-width', `${model.columnWidth}px`);
		this.rootEl.style.setProperty('--views-kanban-cover-height', `${model.coverHeight}px`);
		this.rootEl.toggleClass('is-coverless', model.coverHeight <= 0);
		// 0 fills the leaf; any other value caps the board and lets it scroll.
		this.rootEl.toggleClass('is-fixed-height', model.viewportHeight > 0);
		this.rootEl.style.height = model.viewportHeight > 0 ? `${model.viewportHeight}px` : '';
		this.noticeEl.toggleClass('is-visible', !model.canDrag && !!model.dragDisabledReason);
		this.noticeEl.setText(model.dragDisabledReason);
		this.rootEl.toggleClass('is-windowed', model.windowed);

		if (model.windowed) {
			this.drawWindowed(model, startedAt);
			return;
		}
		this.resetWindowedState();

		this.headerEl.empty();
		this.bodyEl.empty();
		let cardCount = 0;

		for (const column of model.columns) {
			const headEl = this.headerEl.createDiv({ cls: 'views-kanban-column-head' });
			headEl.dataset.column = column.key;
			// Deliberately not a `views-property-pill`. A column header names a
			// section of the board; it is not one of the note's values, and at
			// full column width the pill's stadium shape read as a lozenge.
			// `.views-kanban-column-head` owns its whole appearance in the
			// stylesheet, including the `has-value-color` tint.
			if (column.color) {
				headEl.addClass('has-value-color');
				headEl.style.setProperty('--views-property-color', column.color);
			}
			// A value that resolves to a note shows that note's icon; the dot is
			// the fallback for plain values.
			if (column.icon) {
				renderCollectionIcon(headEl.createSpan({ cls: 'views-kanban-column-icon' }), [column.icon], this.app);
			} else {
				headEl.createSpan({ cls: 'views-kanban-dot' });
			}
			headEl.createSpan({ cls: 'views-kanban-column-label', text: column.label });
			if (model.showCounts) {
				headEl.createSpan({ cls: 'views-kanban-column-count', text: String(column.count) });
			}
		}

		for (const lane of model.lanes) {
			const collapsed = this.collapsedLanes.has(lane.key);
			if (model.hasLanes) {
				const laneHeadEl = this.bodyEl.createDiv({ cls: 'views-kanban-lane-head' });
				laneHeadEl.dataset.lane = lane.key;
				laneHeadEl.toggleClass('is-collapsed', collapsed);
				const toggleEl = laneHeadEl.createDiv({ cls: 'views-kanban-lane-toggle' });
				setIcon(toggleEl, collapsed ? 'lucide-chevron-right' : 'lucide-chevron-down');
				const laneChipEl = laneHeadEl.createDiv({ cls: 'views-kanban-lane-chip views-property-pill' });
				if (lane.color) {
					laneChipEl.addClass('has-value-color');
					laneChipEl.style.setProperty('--views-property-color', lane.color);
				}
				laneChipEl.setText(lane.label);
				if (model.showCounts) {
					laneHeadEl.createSpan({ cls: 'views-kanban-lane-count', text: String(lane.count) });
				}
			}
			if (collapsed) continue;

			const rowEl = this.bodyEl.createDiv({ cls: 'views-kanban-row' });
			for (const column of model.columns) {
				const cellEl = rowEl.createDiv({ cls: 'views-kanban-cell' });
				cellEl.dataset.column = column.key;
				cellEl.dataset.lane = lane.key;
				if (column.color) cellEl.style.setProperty('--views-property-color', column.color);
				const ids = column.cards.get(lane.key) ?? [];
				const cellKey = kanbanCellKey(column.key, lane.key);
				const rendered = Math.min(ids.length, this.revealed.get(cellKey) ?? CARD_CHUNK);
				this.revealed.set(cellKey, rendered);
				this.fillCell(cellEl, ids, lane.key, 0, rendered);
				cardCount += rendered;
			}
		}
		this.pruneRevealed(model);

		reportPerformance('kanban render', startedAt, {
			columns: model.columns.length,
			lanes: model.lanes.length,
			cards: cardCount,
		});
	}

	private readonly handleBoardScroll = (): void => {
		if (this.model?.windowed) this.scheduler.schedule();
	};

	/**
	 * Keeps only the horizontally visible columns and the vertically visible
	 * cards mounted. Elements whose keys remain in the window survive scroll
	 * and data updates; detached elements enter small bounded reuse pools.
	 */
	private drawWindowed(model: KanbanModel, startedAt: number): void {
		// The legacy renderer appends sentinels watched by the same observer. On
		// the first windowed frame, remove that old tree and its observations
		// before keyed reconciliation starts reusing the containers.
		if (this.windowedRevision < 0) {
			this.revealObserver.disconnect();
			this.headerEl.empty();
			this.bodyEl.empty();
		}
		const revisionChanged = this.windowedRevision !== this.modelRevision;
		this.windowedRevision = this.modelRevision;
		const gap = this.columnGap();
		const stride = model.columnWidth + gap;
		const columns = calculateKanbanColumnWindow(
			model.columns.length,
			this.boardEl.scrollLeft,
			this.boardEl.clientWidth,
			stride,
		);
		const visibleColumns = model.columns.slice(columns.start, columns.end);
		const visibleColumnKeys = visibleColumns.map((column) => column.key);
		for (const key of reconcileKeyedWindow(this.columnHeads.keys(), visibleColumnKeys).removed) {
			const head = this.columnHeads.get(key);
			if (!head) continue;
			this.columnHeads.delete(key);
			head.remove();
			this.poolElement(head, this.headerPool, HEADER_POOL_LIMIT);
		}

		const headerChildren: HTMLElement[] = [];
		if (columns.start > 0) headerChildren.push(this.horizontalSpacer(columns.start, stride, 'start'));
		for (let offset = 0; offset < visibleColumns.length; offset += 1) {
			const column = visibleColumns[offset];
			let head = this.columnHeads.get(column.key);
			if (!head) {
				head = this.headerPool.pop() ?? createDiv();
				this.columnHeads.set(column.key, head);
				this.renderColumnHead(head, column, model, columns.start + offset);
			} else if (revisionChanged) {
				this.renderColumnHead(head, column, model, columns.start + offset);
			}
			headerChildren.push(head);
		}
		if (columns.end < model.columns.length) {
			headerChildren.push(this.horizontalSpacer(model.columns.length - columns.end, stride, 'end'));
		}
		this.reconcileChildren(this.headerEl, headerChildren);

		const liveLaneKeys = new Set(model.lanes.map((lane) => lane.key));
		for (const [key, laneView] of this.laneViews) {
			if (liveLaneKeys.has(key)) continue;
			this.releaseLane(laneView);
			this.laneViews.delete(key);
		}
		let cardCount = 0;
		let bodyIndex = 0;
		for (const lane of model.lanes) {
			const collapsed = this.collapsedLanes.has(lane.key);
			let laneView = this.laneViews.get(lane.key);
			if (!laneView) {
				laneView = { headEl: createDiv(), rowEl: createDiv(), cells: new Map() };
				this.laneViews.set(lane.key, laneView);
			}
			if (model.hasLanes) {
				if (revisionChanged
					|| !laneView.headEl.hasClass('views-kanban-lane-head')
					|| laneView.headEl.dataset.collapsed !== String(collapsed)) {
					this.renderLaneHead(laneView.headEl, lane, model, collapsed);
				} else {
					laneView.headEl.toggleClass('is-collapsed', collapsed);
				}
				this.placeChildAt(this.bodyEl, laneView.headEl, bodyIndex++);
			} else {
				laneView.headEl.remove();
			}
			if (collapsed) {
				this.releaseCells(laneView);
				continue;
			}

			laneView.rowEl.className = 'views-kanban-row';
			this.placeChildAt(this.bodyEl, laneView.rowEl, bodyIndex++);
			// Measure the lane once. Reading geometry for every visible cell would
			// force repeated layouts on the hot scroll path.
			const rowTop = this.rowScrollTop(laneView.rowEl);
			const rowHeight = laneView.rowEl.offsetHeight;
			const rowChildren: HTMLElement[] = [];
			if (columns.start > 0) rowChildren.push(this.horizontalSpacer(columns.start, stride, 'start'));
			for (const key of reconcileKeyedWindow(laneView.cells.keys(), visibleColumnKeys).removed) {
				const cell = laneView.cells.get(key);
				if (!cell) continue;
				laneView.cells.delete(key);
				this.releaseCell(cell);
			}
			for (const column of visibleColumns) {
				let cell = laneView.cells.get(column.key);
				if (!cell) {
					cell = this.acquireCell();
					laneView.cells.set(column.key, cell);
				}
				const ids = column.cards.get(lane.key) ?? [];
				cardCount += this.syncWindowedCell(cell, column, lane.key, ids, revisionChanged, rowTop, rowHeight);
				rowChildren.push(cell.el);
			}
			if (columns.end < model.columns.length) {
				rowChildren.push(this.horizontalSpacer(model.columns.length - columns.end, stride, 'end'));
			}
			this.reconcileChildren(laneView.rowEl, rowChildren);
		}
		this.pruneRevealed(model);

		reportPerformance('kanban render', startedAt, {
			columns: visibleColumns.length,
			lanes: model.lanes.length,
			cards: cardCount,
			windowed: 1,
			cells: [...this.laneViews.values()].reduce((total, lane) => total + lane.cells.size, 0),
			pooledCards: this.cardPool.length,
			pooledCells: this.cellPool.length,
		});
	}

	private renderColumnHead(headEl: HTMLElement, column: KanbanColumn, model: KanbanModel, index: number): void {
		headEl.empty();
		headEl.className = 'views-kanban-column-head';
		headEl.dataset.column = column.key;
		headEl.dataset.index = String(index);
		headEl.style.removeProperty('--views-property-color');
		if (column.color) {
			headEl.addClass('has-value-color');
			headEl.style.setProperty('--views-property-color', column.color);
		}
		if (column.icon) renderCollectionIcon(headEl.createSpan({ cls: 'views-kanban-column-icon' }), [column.icon], this.app);
		else headEl.createSpan({ cls: 'views-kanban-dot' });
		headEl.createSpan({ cls: 'views-kanban-column-label', text: column.label });
		if (model.showCounts) headEl.createSpan({ cls: 'views-kanban-column-count', text: String(column.count) });
	}

	private renderLaneHead(headEl: HTMLElement, lane: KanbanLane, model: KanbanModel, collapsed: boolean): void {
		headEl.empty();
		headEl.className = 'views-kanban-lane-head';
		headEl.dataset.lane = lane.key;
		headEl.dataset.collapsed = String(collapsed);
		headEl.toggleClass('is-collapsed', collapsed);
		const toggleEl = headEl.createDiv({ cls: 'views-kanban-lane-toggle' });
		setIcon(toggleEl, collapsed ? 'lucide-chevron-right' : 'lucide-chevron-down');
		const chipEl = headEl.createDiv({ cls: 'views-kanban-lane-chip views-property-pill' });
		if (lane.color) {
			chipEl.addClass('has-value-color');
			chipEl.style.setProperty('--views-property-color', lane.color);
		}
		chipEl.setText(lane.label);
		if (model.showCounts) headEl.createSpan({ cls: 'views-kanban-lane-count', text: String(lane.count) });
	}

	private syncWindowedCell(
		cell: WindowedCellView,
		column: KanbanColumn,
		laneKey: string,
		ids: string[],
		revisionChanged: boolean,
		rowTop: number,
		rowHeight: number,
	): number {
		cell.el.className = 'views-kanban-cell';
		cell.el.dataset.column = column.key;
		cell.el.dataset.lane = laneKey;
		cell.el.style.removeProperty('--views-property-color');
		if (column.color) cell.el.style.setProperty('--views-property-color', column.color);
		const estimatedTotal = Math.max(120, ids.length * cell.estimatedHeight);
		const range = calculateKanbanCardWindow(
			ids.length,
			rowTop,
			Math.max(estimatedTotal, rowHeight),
			this.boardEl.scrollTop,
			this.boardEl.clientHeight,
			cell.estimatedHeight,
		);
		const measureNeeded = revisionChanged || range.start !== cell.start || range.end !== cell.end;
		const visibleIds = new Set(ids.slice(range.start, range.end));
		for (const [id, cardEl] of cell.cards) {
			if (visibleIds.has(id)) continue;
			cell.cards.delete(id);
			this.releaseCard(cardEl);
		}
		const children: HTMLElement[] = [this.verticalSpacer(range.start * cell.estimatedHeight, 'top')];
		for (let index = range.start; index < range.end; index += 1) {
			const id = ids[index];
			let cardEl = cell.cards.get(id);
			if (!cardEl) {
				const card = this.callbacks.resolveCard(id, laneKey);
				if (!card) continue;
				cardEl = this.cardPool.pop() ?? createDiv();
				this.renderCard(cell.el, card, cardEl, index);
				cell.cards.set(id, cardEl);
			} else {
				cardEl.dataset.index = String(index);
				if (revisionChanged) {
					const card = this.callbacks.resolveCard(id, laneKey);
					if (card) this.renderCard(cell.el, card, cardEl, index);
				}
			}
			children.push(cardEl);
		}
		children.push(this.verticalSpacer((ids.length - range.end) * cell.estimatedHeight, 'bottom'));
		this.reconcileChildren(cell.el, children);
		const measured = measureNeeded
			? [...cell.cards.values()].map((el) => el.offsetHeight).filter((height) => height > 0)
			: [];
		if (measured.length) {
			const average = measured.reduce((total, height) => total + height, 0) / measured.length + this.cardGap();
			cell.estimatedHeight = Math.max(48, Math.min(600, cell.estimatedHeight * 0.7 + average * 0.3));
		}
		cell.start = range.start;
		cell.end = range.end;
		return cell.cards.size;
	}

	private acquireCell(): WindowedCellView {
		const reused = this.cellPool.pop();
		if (reused) {
			reused.estimatedHeight = this.defaultCardHeight();
			reused.start = -1;
			reused.end = -1;
			return reused;
		}
		return {
			el: createDiv({ cls: 'views-kanban-cell' }),
			cards: new Map(),
			estimatedHeight: this.defaultCardHeight(),
			start: -1,
			end: -1,
		};
	}

	private releaseCell(cell: WindowedCellView): void {
		for (const card of cell.cards.values()) this.releaseCard(card);
		cell.cards.clear();
		cell.el.remove();
		if (this.cellPool.length < CELL_POOL_LIMIT) this.cellPool.push(cell);
	}

	private releaseCells(lane: WindowedLaneView): void {
		for (const cell of lane.cells.values()) this.releaseCell(cell);
		lane.cells.clear();
		lane.rowEl.remove();
	}

	private releaseLane(lane: WindowedLaneView): void {
		this.releaseCells(lane);
		lane.headEl.remove();
	}

	private resetWindowedState(): void {
		if (this.windowedRevision < 0) return;
		this.windowedRevision = -1;
		for (const head of this.columnHeads.values()) head.remove();
		this.columnHeads.clear();
		for (const lane of this.laneViews.values()) this.releaseLane(lane);
		this.laneViews.clear();
		this.cardPool.length = 0;
		this.headerPool.length = 0;
		this.cellPool.length = 0;
	}

	private horizontalSpacer(count: number, stride: number, edge: 'start' | 'end'): HTMLElement {
		const spacer = createDiv({ cls: `views-kanban-column-spacer is-${edge}` });
		spacer.style.width = `${Math.max(0, count * stride - this.columnGap())}px`;
		return spacer;
	}

	private verticalSpacer(height: number, edge: 'top' | 'bottom'): HTMLElement {
		const spacer = createDiv({ cls: `views-kanban-card-spacer is-${edge}` });
		spacer.style.height = `${Math.max(0, height)}px`;
		return spacer;
	}

	private poolElement(el: HTMLElement, pool: HTMLElement[], limit: number): void {
		el.remove();
		if (pool.length < limit) pool.push(el);
	}

	private reconcileChildren(parent: HTMLElement, ordered: HTMLElement[]): void {
		const live = new Set<Node>(ordered);
		for (const child of Array.from(parent.childNodes)) {
			if (!live.has(child)) child.remove();
		}
		for (let index = 0; index < ordered.length; index += 1) {
			const child = ordered[index];
			if (parent.childNodes[index] !== child) parent.insertBefore(child, parent.childNodes[index] ?? null);
		}
	}

	private placeChildAt(parent: HTMLElement, child: HTMLElement, index: number): void {
		if (parent.childNodes[index] !== child) parent.insertBefore(child, parent.childNodes[index] ?? null);
	}

	private releaseCard(cardEl: HTMLElement): void {
		cardEl.remove();
		// Autoscroll can move the source outside the virtual window mid-drag.
		// Never recycle that exact node into a different card while DragState
		// still owns it; the detached source is released when the gesture ends.
		if (this.dragState?.kind === 'card' && this.dragState.cardEl === cardEl) return;
		if (this.cardPool.length < CARD_POOL_LIMIT) this.cardPool.push(cardEl);
	}

	private columnGap(): number {
		return Number.parseFloat(getComputedStyle(this.headerEl).columnGap) || 8;
	}

	private cardGap(): number {
		return Number.parseFloat(getComputedStyle(this.rootEl).getPropertyValue('--size-2-3')) || 6;
	}

	private defaultCardHeight(): number {
		const model = this.model;
		if (!model) return 112;
		return (model.compact ? 72 : 104) + Math.max(0, model.coverHeight);
	}

	/** Position of a row in the board's scroll content, independent of offset parents. */
	private rowScrollTop(rowEl: HTMLElement): number {
		const boardRect = this.boardEl.getBoundingClientRect();
		const rowRect = rowEl.getBoundingClientRect();
		return Math.max(0, rowRect.top - boardRect.top - this.boardEl.clientTop + this.boardEl.scrollTop);
	}

	private windowedCell(columnKey: string, laneKey: string): WindowedCellView | undefined {
		return this.laneViews.get(laneKey)?.cells.get(columnKey);
	}

	/**
	 * Renders a window of a cell's cards and, when more remain, a sentinel that
	 * reveals the next chunk once it is scrolled into view. A Base with no Group
	 * by puts every note in a single column, so a cell has to be able to hold
	 * thousands of ids while only ever building a few dozen cards.
	 */
	private fillCell(cellEl: HTMLElement, ids: string[], laneKey: string, from: number, to: number): void {
		for (let index = from; index < to; index += 1) {
			const card = this.callbacks.resolveCard(ids[index], laneKey);
			if (card) this.renderCard(cellEl, card);
		}
		cellEl.querySelector('.views-kanban-more')?.remove();
		if (to >= ids.length) return;
		const moreEl = cellEl.createDiv({
			cls: 'views-kanban-more',
			text: `${ids.length - to} more`,
		});
		this.revealObserver.observe(moreEl);
	}

	private readonly handleReveal = (entries: IntersectionObserverEntry[]): void => {
		const model = this.model;
		if (!model) return;
		for (const entry of entries) {
			if (!entry.isIntersecting) continue;
			const moreEl = entry.target as HTMLElement;
			const cellEl = moreEl.closest<HTMLElement>('.views-kanban-cell');
			if (!cellEl) continue;
			this.revealObserver.unobserve(moreEl);
			const columnKey = cellEl.dataset.column ?? '';
			const laneKey = cellEl.dataset.lane ?? NO_LANE_KEY;
			const ids = model.columns.find((column) => column.key === columnKey)?.cards.get(laneKey) ?? [];
			const cellKey = kanbanCellKey(columnKey, laneKey);
			const rendered = this.revealed.get(cellKey) ?? CARD_CHUNK;
			const next = Math.min(ids.length, rendered + CARD_CHUNK);
			if (next <= rendered) continue;
			this.revealed.set(cellKey, next);
			this.fillCell(cellEl, ids, laneKey, rendered, next);
		}
	};

	private pruneRevealed(model: KanbanModel): void {
		const live = new Set<string>();
		for (const column of model.columns) {
			for (const laneKey of column.cards.keys()) live.add(kanbanCellKey(column.key, laneKey));
		}
		for (const key of this.revealed.keys()) {
			if (!live.has(key)) this.revealed.delete(key);
		}
	}

	private renderCard(cellEl: HTMLElement, card: KanbanCard, reuse?: HTMLElement, index?: number): void {
		const cardEl = reuse ?? cellEl.createDiv();
		cardEl.empty();
		cardEl.className = 'views-kanban-card';
		cardEl.dataset.id = card.id;
		if (index === undefined) delete cardEl.dataset.index;
		else cardEl.dataset.index = String(index);
		cardEl.style.removeProperty('--views-property-color');
		cardEl.setAttr('role', 'button');
		cardEl.tabIndex = 0;
		if (card.color) {
			cardEl.addClass('has-value-color');
			cardEl.style.setProperty('--views-property-color', card.color);
		}
		if (card.cover) {
			const coverEl = cardEl.createDiv({ cls: 'views-kanban-card-cover' });
			coverEl.createEl('img', {
				attr: { src: card.cover, alt: '', loading: 'lazy', decoding: 'async' },
			});
		}
		const headingEl = cardEl.createDiv({ cls: 'views-kanban-card-heading' });
		if (card.icons.length) {
			const iconEl = headingEl.createSpan({ cls: 'views-kanban-card-icon' });
			markIconPickable(iconEl, card.id);
			renderCollectionIcon(iconEl, card.icons, this.app);
		}
		headingEl.createDiv({ cls: 'views-kanban-card-title', text: card.title });

		if (!card.properties.length) return;
		const propertiesEl = cardEl.createDiv({ cls: 'views-kanban-card-properties' });
		for (const property of card.properties) {
			const valueEl = propertiesEl.createDiv({ cls: 'views-kanban-card-property' });
			renderPropertyValue(valueEl, property.value as Value, {
				app: this.app,
				property: property.property as BasesPropertyId,
				displayName: property.displayName,
				valueColorPalette: property.palette,
				valueColors: property.colors,
			});
		}
	}

	private readonly handleClick = (event: MouseEvent): void => {
		if (this.dragState?.moved) return;
		const target = event.target as HTMLElement | null;
		const laneHead = target?.closest<HTMLElement>('.views-kanban-lane-head');
		if (laneHead?.dataset.lane) {
			// A lane drag ends with a pointerup over this same header, which
			// would otherwise read as the click that toggles collapse.
			if (this.suppressLaneClick) return;
			const laneKey = laneHead.dataset.lane;
			const collapsed = !this.collapsedLanes.has(laneKey);
			if (collapsed) this.collapsedLanes.add(laneKey);
			else this.collapsedLanes.delete(laneKey);
			this.callbacks.onLaneToggle?.(laneKey, collapsed);
			this.scheduler.schedule();
			return;
		}
		// Opening a card is handled by the shared EntryInteractions controller.
	};

	/** True while anything is actually being dragged, not merely pressed. */
	isDragging(): boolean {
		return this.dragState?.moved === true;
	}

	private readonly handlePointerDown = (event: PointerEvent): void => {
		if (event.button !== 0) return;
		if (this.dragState) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('a, input, .views-scrollbar')) return;

		// The whole header starts the drag. A click only becomes a drag once the
		// pointer passes DRAG_THRESHOLD, so the lane header's collapse toggle
		// still fires on a plain click.
		const columnHead = target?.closest<HTMLElement>('.views-kanban-column-head');
		if (columnHead) {
			const key = columnHead.dataset.column;
			if (!key || !this.model) return;
			this.dragState = {
				kind: 'column',
				key,
				order: this.model.columns.map((column) => column.key),
				startX: event.clientX,
				startY: event.clientY,
				moved: false,
				ghostEl: null,
				pointerId: event.pointerId,
			};
			this.attachDragListeners();
			return;
		}

		const laneHead = target?.closest<HTMLElement>('.views-kanban-lane-head');
		if (laneHead) {
			const key = laneHead.dataset.lane;
			if (!key || !this.model) return;
			this.dragState = {
				kind: 'lane',
				key,
				order: this.model.lanes.map((lane) => lane.key),
				startX: event.clientX,
				startY: event.clientY,
				moved: false,
				ghostEl: null,
				pointerId: event.pointerId,
			};
			this.attachDragListeners();
			return;
		}

		if (!this.model?.canDrag) return;
		const cardEl = target?.closest<HTMLElement>('.views-kanban-card');
		if (!cardEl?.dataset.id) return;
		const sourceCell = cardEl.closest<HTMLElement>('.views-kanban-cell');
		const parsedIndex = Number(cardEl.dataset.index);
		const sourceIndex = Number.isFinite(parsedIndex)
			? parsedIndex
			: sourceCell
				? Array.from(sourceCell.querySelectorAll('.views-kanban-card')).indexOf(cardEl)
				: -1;
		this.dragState = {
			kind: 'card',
			cardId: cardEl.dataset.id,
			cardEl,
			sourceColumnKey: sourceCell?.dataset.column ?? '',
			sourceLaneKey: sourceCell?.dataset.lane ?? NO_LANE_KEY,
			sourceIndex,
			startX: event.clientX,
			startY: event.clientY,
			moved: false,
			ghostEl: null,
			pointerId: event.pointerId,
		};
		this.attachDragListeners();
	};

	private attachDragListeners(): void {
		window.addEventListener('pointermove', this.handlePointerMove);
		window.addEventListener('pointerup', this.handlePointerUp);
		window.addEventListener('pointercancel', this.handlePointerUp);
	}

	private readonly handlePointerMove = (event: PointerEvent): void => {
		const state = this.dragState;
		if (!state || event.pointerId !== state.pointerId) return;
		const dx = event.clientX - state.startX;
		const dy = event.clientY - state.startY;
		if (!state.moved) {
			if (Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return;
			state.moved = true;
			this.beginDrag(state);
		}
		if (state.ghostEl) {
			state.ghostEl.style.transform = `translate(${event.clientX + 8}px, ${event.clientY + 8}px)`;
		}
		if (state.kind === 'card') this.updateCardDropMarker(event.clientX, event.clientY);
		else if (state.kind === 'column') this.updateColumnDropMarker(state.key, event.clientX);
		else this.updateLaneDropMarker(state.key, event.clientY);
		this.queueAutoScroll(event.clientX, event.clientY);
	};

	private readonly handlePointerUp = (event: PointerEvent): void => {
		const state = this.dragState;
		if (!state || event.pointerId !== state.pointerId) return;
		this.detachDragListeners();
		this.stopAutoScroll();
		this.dragState = null;
		if (!state.moved) return;

		state.ghostEl?.remove();
		this.rootEl.removeClass('is-dragging');
		this.clearDropMarkers();

		if (state.kind === 'card') {
			state.cardEl.removeClass('is-dragging');
			const drop = this.resolveCardDropTarget(event.clientX, event.clientY, state);
			if (drop) void this.callbacks.onDrop?.({ cardId: state.cardId, ...drop });
			// The card element is torn down by the next data update, so the moved
			// flag is cleared on the next frame instead of on click.
			window.setTimeout(() => { if (this.dragState === null) state.moved = false; }, 0);
			return;
		}

		if (state.kind === 'column') {
			this.columnHeadElement(state.key)?.removeClass('is-dragging');
			const index = this.resolveColumnDropIndex(state.key, event.clientX);
			const order = state.order.filter((key) => key !== state.key);
			order.splice(index, 0, state.key);
			this.callbacks.onColumnReorder?.(order);
			return;
		}

		this.laneHeadElement(state.key)?.removeClass('is-dragging');
		const index = this.resolveLaneDropIndex(state.key, event.clientY);
		const order = state.order.filter((key) => key !== state.key);
		order.splice(index, 0, state.key);
		this.callbacks.onSwimlaneReorder?.(order);
		// The pointerup that ends a lane drag is followed by a click on the same
		// header, which would otherwise toggle the lane it was just dropped on.
		this.suppressLaneClick = true;
		window.setTimeout(() => { this.suppressLaneClick = false; }, 0);
	};

	private beginDrag(state: DragState): void {
		this.rootEl.addClass('is-dragging');
		if (state.kind === 'card') {
			state.cardEl.addClass('is-dragging');
			state.ghostEl = this.createGhost(state.cardEl);
			return;
		}
		if (state.kind === 'column') {
			const headEl = this.columnHeadElement(state.key);
			if (!headEl) return;
			headEl.addClass('is-dragging');
			state.ghostEl = this.createGhost(headEl, 'views-kanban-ghost-column');
			return;
		}
		const headEl = this.laneHeadElement(state.key);
		if (!headEl) return;
		headEl.addClass('is-dragging');
		state.ghostEl = this.createGhost(headEl, 'views-kanban-ghost-lane');
	}

	/** Shared by the card, column, and lane drags: a floating clone that follows the pointer. */
	private createGhost(sourceEl: HTMLElement, extraClass?: string): HTMLElement {
		const rect = sourceEl.getBoundingClientRect();
		const ghost = document.body.createDiv({ cls: extraClass ? `views-kanban-ghost ${extraClass}` : 'views-kanban-ghost' });
		ghost.style.width = `${rect.width}px`;
		ghost.appendChild(sourceEl.cloneNode(true));
		return ghost;
	}

	private updateCardDropMarker(clientX: number, clientY: number): void {
		this.clearDropMarkers();
		const drop = this.resolveCardDropTarget(clientX, clientY);
		if (!drop) return;
		const cellEl = this.cellElement(drop.columnKey, drop.laneKey);
		if (!cellEl) return;
		cellEl.addClass('is-drop-target');
		const cards = Array.from(cellEl.querySelectorAll<HTMLElement>('.views-kanban-card'));
		const marker = createDiv({ cls: 'views-kanban-drop-marker' });
		const reference = this.model?.windowed
			? cards.find((card) => Number(card.dataset.index) >= drop.index)
				?? cellEl.querySelector<HTMLElement>('.views-kanban-card-spacer.is-bottom')
				?? null
			: cards[drop.index] ?? null;
		cellEl.insertBefore(marker, reference);
	}

	private resolveCardDropTarget(
		clientX: number,
		clientY: number,
		sourceState?: CardDragState,
	): Omit<KanbanDropTarget, 'cardId'> | null {
		const element = document.elementFromPoint(clientX, clientY);
		const cellEl = element instanceof Element ? element.closest<HTMLElement>('.views-kanban-cell') : null;
		if (!cellEl || !this.rootEl.contains(cellEl)) return null;
		const columnKey = cellEl.dataset.column ?? '';
		const laneKey = cellEl.dataset.lane ?? NO_LANE_KEY;
		const cards = Array.from(cellEl.querySelectorAll<HTMLElement>('.views-kanban-card'))
			.filter((card) => !card.hasClass('is-dragging'));
		const column = this.model?.columns.find((candidate) => candidate.key === columnKey);
		const ids = column?.cards.get(laneKey) ?? [];
		const visible = cards.map((card, position) => {
			const rect = card.getBoundingClientRect();
			const parsed = Number(card.dataset.index);
			return { index: Number.isFinite(parsed) ? parsed : position, midpoint: rect.top + rect.height / 2 };
		});
		let fallback = cards.length;
		if (this.model?.windowed) {
			const rect = cellEl.getBoundingClientRect();
			const estimate = Math.max(1, this.windowedCell(columnKey, laneKey)?.estimatedHeight ?? this.defaultCardHeight());
			fallback = Math.max(0, Math.min(ids.length, Math.floor((clientY - rect.top) / estimate)));
		}
		const rawIndex = insertionIndexForVisibleCards(visible, clientY, fallback);
		const draggingCard = sourceState ?? (this.dragState?.kind === 'card' ? this.dragState : null);
		const sourceIndex = draggingCard
			&& draggingCard.sourceColumnKey === columnKey
			&& draggingCard.sourceLaneKey === laneKey
			&& draggingCard.sourceIndex >= 0
			? draggingCard.sourceIndex
			: null;
		const index = Math.max(0, Math.min(ids.length, normalizeDraggedInsertionIndex(rawIndex, sourceIndex)));
		return { columnKey, laneKey, index };
	}

	/** Columns reorder along the inline axis, so the marker is a vertical bar in the header row. */
	private updateColumnDropMarker(draggedKey: string, clientX: number): void {
		this.clearDropMarkers();
		const heads = this.columnHeadElements(draggedKey);
		const index = this.resolveColumnDropIndex(draggedKey, clientX);
		const order = (this.model?.columns ?? []).map((column) => column.key).filter((key) => key !== draggedKey);
		const referenceKey = order[index];
		const reference = heads.find((head) => head.dataset.column === referenceKey)
			?? (this.model?.windowed
				? this.headerEl.querySelector<HTMLElement>('.views-kanban-column-spacer.is-end')
				: null);
		const marker = createDiv({ cls: 'views-kanban-drop-marker is-column' });
		this.headerEl.insertBefore(marker, reference);
	}

	private resolveColumnDropIndex(draggedKey: string, clientX: number): number {
		const heads = this.columnHeadElements(draggedKey);
		const order = (this.model?.columns ?? []).map((column) => column.key).filter((key) => key !== draggedKey);
		for (let index = 0; index < heads.length; index += 1) {
			const rect = heads[index].getBoundingClientRect();
			if (clientX < rect.left + rect.width / 2) return Math.max(0, order.indexOf(heads[index].dataset.column ?? ''));
		}
		const lastKey = heads.length ? heads[heads.length - 1].dataset.column ?? '' : '';
		const lastIndex = order.indexOf(lastKey);
		return lastIndex >= 0 ? lastIndex + 1 : order.length;
	}

	/** Swimlanes reorder along the block axis, so the marker is a horizontal bar in the body. */
	private updateLaneDropMarker(draggedKey: string, clientY: number): void {
		this.clearDropMarkers();
		const heads = this.laneHeadElements(draggedKey);
		const index = this.resolveLaneDropIndex(draggedKey, clientY);
		const marker = createDiv({ cls: 'views-kanban-drop-marker is-lane' });
		this.bodyEl.insertBefore(marker, heads[index] ?? null);
	}

	private resolveLaneDropIndex(draggedKey: string, clientY: number): number {
		const heads = this.laneHeadElements(draggedKey);
		for (let index = 0; index < heads.length; index += 1) {
			const rect = heads[index].getBoundingClientRect();
			if (clientY < rect.top + rect.height / 2) return index;
		}
		return heads.length;
	}

	private columnHeadElements(excludingKey?: string): HTMLElement[] {
		return Array.from(this.headerEl.querySelectorAll<HTMLElement>('.views-kanban-column-head'))
			.filter((el) => el.dataset.column !== excludingKey);
	}

	private laneHeadElements(excludingKey?: string): HTMLElement[] {
		return Array.from(this.bodyEl.querySelectorAll<HTMLElement>('.views-kanban-lane-head'))
			.filter((el) => el.dataset.lane !== excludingKey);
	}

	private columnHeadElement(key: string): HTMLElement | null {
		return this.headerEl.querySelector<HTMLElement>(`.views-kanban-column-head[data-column="${CSS.escape(key)}"]`);
	}

	private laneHeadElement(key: string): HTMLElement | null {
		return this.bodyEl.querySelector<HTMLElement>(`.views-kanban-lane-head[data-lane="${CSS.escape(key)}"]`);
	}

	private cellElement(columnKey: string, laneKey: string): HTMLElement | null {
		return this.bodyEl.querySelector<HTMLElement>(
			`.views-kanban-cell[data-column="${CSS.escape(columnKey)}"][data-lane="${CSS.escape(laneKey)}"]`,
		);
	}

	private clearDropMarkers(): void {
		this.headerEl.querySelectorAll('.views-kanban-drop-marker').forEach((marker) => marker.remove());
		this.bodyEl.querySelectorAll('.views-kanban-drop-marker').forEach((marker) => marker.remove());
		this.bodyEl.querySelectorAll('.is-drop-target').forEach((cell) => cell.removeClass('is-drop-target'));
	}

	/** Dragging to the edge scrolls the board, so a long board stays reachable. */
	private queueAutoScroll(clientX: number, clientY: number): void {
		const rect = this.boardEl.getBoundingClientRect();
		let deltaX = 0;
		let deltaY = 0;
		if (clientX < rect.left + AUTOSCROLL_EDGE) deltaX = -AUTOSCROLL_SPEED;
		else if (clientX > rect.right - AUTOSCROLL_EDGE) deltaX = AUTOSCROLL_SPEED;
		if (clientY < rect.top + AUTOSCROLL_EDGE) deltaY = -AUTOSCROLL_SPEED;
		else if (clientY > rect.bottom - AUTOSCROLL_EDGE) deltaY = AUTOSCROLL_SPEED;
		if (!deltaX && !deltaY) {
			this.stopAutoScroll();
			return;
		}
		if (this.autoScrollFrame !== null) return;
		const step = (): void => {
			this.boardEl.scrollLeft += deltaX;
			this.boardEl.scrollTop += deltaY;
			this.autoScrollFrame = window.requestAnimationFrame(step);
		};
		this.autoScrollFrame = window.requestAnimationFrame(step);
	}

	private stopAutoScroll(): void {
		if (this.autoScrollFrame === null) return;
		window.cancelAnimationFrame(this.autoScrollFrame);
		this.autoScrollFrame = null;
	}

	private detachDragListeners(): void {
		window.removeEventListener('pointermove', this.handlePointerMove);
		window.removeEventListener('pointerup', this.handlePointerUp);
		window.removeEventListener('pointercancel', this.handlePointerUp);
	}

	/** Remove global gesture state when the view is torn down mid-drag. */
	private cancelDrag(): void {
		const state = this.dragState;
		this.dragState = null;
		this.detachDragListeners();
		this.stopAutoScroll();
		if (!state) return;
		state.ghostEl?.remove();
		this.rootEl.removeClass('is-dragging');
		this.clearDropMarkers();
		if (state.kind === 'card') state.cardEl.removeClass('is-dragging');
		else if (state.kind === 'column') this.columnHeadElement(state.key)?.removeClass('is-dragging');
		else this.laneHeadElement(state.key)?.removeClass('is-dragging');
	}
}

interface CardDragState {
	kind: 'card';
	cardId: string;
	cardEl: HTMLElement;
	sourceColumnKey: string;
	sourceLaneKey: string;
	sourceIndex: number;
	startX: number;
	startY: number;
	moved: boolean;
	ghostEl: HTMLElement | null;
	pointerId: number;
}

interface ColumnDragState {
	kind: 'column';
	/** The column key being dragged. */
	key: string;
	/** Column key order at drag start, reordered on drop and handed back whole. */
	order: string[];
	startX: number;
	startY: number;
	moved: boolean;
	ghostEl: HTMLElement | null;
	pointerId: number;
}

interface LaneDragState {
	kind: 'lane';
	/** The swimlane key being dragged. */
	key: string;
	/** Swimlane key order at drag start, reordered on drop and handed back whole. */
	order: string[];
	startX: number;
	startY: number;
	moved: boolean;
	ghostEl: HTMLElement | null;
	pointerId: number;
}

type DragState = CardDragState | ColumnDragState | LaneDragState;

interface WindowedCellView {
	el: HTMLElement;
	cards: Map<string, HTMLElement>;
	estimatedHeight: number;
	start: number;
	end: number;
}

interface WindowedLaneView {
	headEl: HTMLElement;
	rowEl: HTMLElement;
	cells: Map<string, WindowedCellView>;
}
