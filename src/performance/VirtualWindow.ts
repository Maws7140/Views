/**
 * A small, DOM-free range calculator shared by virtual renderers. It deliberately
 * uses an estimated item size: renderers can refine that estimate later without
 * changing the bounded-range contract.
 */
export interface VirtualWindow {
	start: number;
	end: number;
}

export function calculateVirtualWindow(
	itemCount: number,
	scrollOffset: number,
	viewportSize: number,
	estimatedItemSize: number,
	overscan: number,
): VirtualWindow {
	if (!Number.isFinite(itemCount) || itemCount <= 0) return { start: 0, end: 0 };
	const count = Math.floor(itemCount);
	const size = Number.isFinite(estimatedItemSize) ? Math.max(1, estimatedItemSize) : 1;
	const viewport = Number.isFinite(viewportSize) ? Math.max(size, viewportSize) : size;
	const extra = Number.isFinite(overscan) ? Math.max(0, Math.floor(overscan)) : 0;
	const offset = Number.isFinite(scrollOffset) ? Math.max(0, scrollOffset) : 0;
	const firstVisible = Math.min(count, Math.floor(offset / size));
	const visibleCount = Math.ceil(viewport / size);
	const start = Math.max(0, firstVisible - extra);
	return { start, end: Math.min(count, firstVisible + visibleCount + extra) };
}
