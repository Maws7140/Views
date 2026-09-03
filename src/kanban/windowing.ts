import { calculateVirtualWindow, type VirtualWindow } from '../performance/VirtualWindow';

export const KANBAN_COLUMN_OVERSCAN = 1;
export const KANBAN_CARD_OVERSCAN = 5;

export function calculateKanbanColumnWindow(
	columnCount: number,
	scrollLeft: number,
	viewportWidth: number,
	columnStride: number,
): VirtualWindow {
	return calculateVirtualWindow(columnCount, scrollLeft, viewportWidth, columnStride, KANBAN_COLUMN_OVERSCAN);
}

export function calculateKanbanCardWindow(
	cardCount: number,
	rowTop: number,
	rowHeight: number,
	scrollTop: number,
	viewportHeight: number,
	estimatedCardHeight: number,
): VirtualWindow {
	const viewportBottom = scrollTop + Math.max(0, viewportHeight);
	const rowBottom = rowTop + Math.max(0, rowHeight);
	// A viewport that only touches a lane edge has no visible cards. Keeping
	// these exact-boundary checks outside the generic range calculator avoids
	// briefly mounting a cell from the next/previous lane while scrolling.
	if (viewportBottom <= rowTop) return { start: 0, end: 0 };
	if (scrollTop >= rowBottom) return { start: cardCount, end: cardCount };
	return calculateVirtualWindow(
		cardCount,
		Math.max(0, scrollTop - rowTop),
		viewportHeight,
		estimatedCardHeight,
		KANBAN_CARD_OVERSCAN,
	);
}

/** Convert a hit against a mounted card into an index in the complete cell. */
export function insertionIndexForVisibleCards(
	visible: readonly { index: number; midpoint: number }[],
	pointerY: number,
	fallback: number,
): number {
	for (const card of visible) {
		if (pointerY < card.midpoint) return card.index;
	}
	return visible.length ? visible[visible.length - 1].index + 1 : fallback;
}

/** The write path removes the dragged card before applying the destination index. */
export function normalizeDraggedInsertionIndex(rawIndex: number, sourceIndex: number | null): number {
	return sourceIndex !== null && sourceIndex < rawIndex ? rawIndex - 1 : rawIndex;
}

export interface KeyedWindowDelta {
	retained: string[];
	added: string[];
	removed: string[];
}

/** A DOM-free reconciliation plan. Desired order is preserved for retain/add. */
export function reconcileKeyedWindow(current: Iterable<string>, desired: readonly string[]): KeyedWindowDelta {
	const previous = new Set(current);
	const next = new Set(desired);
	return {
		retained: desired.filter((key) => previous.has(key)),
		added: desired.filter((key) => !previous.has(key)),
		removed: [...previous].filter((key) => !next.has(key)),
	};
}
