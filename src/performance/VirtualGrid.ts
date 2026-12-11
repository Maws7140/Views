/** DOM-free fixed/estimated-height windowing shared by Search and CMS.
 * Callers own measurement; this primitive deliberately performs no layout IO. */
export interface VirtualGridWindow {
	start: number;
	end: number;
	beforePx: number;
	afterPx: number;
}

export function calculateVirtualGridWindow(
	total: number,
	scrollTop: number,
	viewportHeight: number,
	estimatedRowHeight: number,
	overscanRows = 8,
): VirtualGridWindow {
	const count = Math.max(0, Math.floor(total));
	const height = Math.max(1, estimatedRowHeight);
	const view = Math.max(0, viewportHeight);
	const overscan = Math.max(0, Math.floor(overscanRows));
	if (!count) return { start: 0, end: 0, beforePx: 0, afterPx: 0 };
	const first = Math.max(0, Math.min(count - 1, Math.floor(Math.max(0, scrollTop) / height)));
	const lastExclusive = Math.min(count, Math.ceil((Math.max(0, scrollTop) + view) / height));
	const start = Math.max(0, first - overscan);
	const end = Math.max(start, Math.min(count, Math.max(first + 1, lastExclusive) + overscan));
	return { start, end, beforePx: start * height, afterPx: (count - end) * height };
}

/** Window a list whose item heights are known but not uniform. `offsets` is a
 * prefix-sum array (`length === itemCount + 1`) with `offsets[0] === 0`.
 * Search uses this for fixed table rows interleaved with shorter group
 * headings; keeping the geometry explicit avoids estimated-height drift. */
export function calculateOffsetVirtualWindow(
	offsets: readonly number[],
	scrollTop: number,
	viewportHeight: number,
	overscanItems = 8,
): VirtualGridWindow {
	const count = Math.max(0, offsets.length - 1);
	if (!count) return { start: 0, end: 0, beforePx: 0, afterPx: 0 };
	const totalHeight = Math.max(0, offsets[count] ?? 0);
	const top = Math.max(0, Math.min(totalHeight, Number.isFinite(scrollTop) ? scrollTop : 0));
	const bottom = Math.max(top, Math.min(totalHeight, top + Math.max(0, Number.isFinite(viewportHeight) ? viewportHeight : 0)));
	const overscan = Math.max(0, Math.floor(overscanItems));

	const itemAt = (position: number): number => {
		let low = 0;
		let high = count;
		while (low < high) {
			const mid = Math.floor((low + high) / 2);
			if ((offsets[mid + 1] ?? totalHeight) <= position) low = mid + 1;
			else high = mid;
		}
		return Math.min(count - 1, low);
	};

	const first = itemAt(top);
	const last = itemAt(bottom);
	const start = Math.max(0, first - overscan);
	const end = Math.min(count, Math.max(first + 1, last + 1 + overscan));
	return {
		start,
		end,
		beforePx: Math.max(0, offsets[start] ?? 0),
		afterPx: Math.max(0, totalHeight - (offsets[end] ?? totalHeight)),
	};
}

/** Returns logical property-column indexes intersecting the horizontal
 * viewport plus overscan. `leadingWidth` is the always-present title track. */
export function calculateColumnWindow(
	columnWidths: readonly number[],
	leadingWidth: number,
	gap: number,
	scrollLeft: number,
	viewportWidth: number,
	overscanWidth = viewportWidth,
): number[] {
	const left = Math.max(0, Number.isFinite(scrollLeft) ? scrollLeft : 0);
	const viewport = Math.max(0, Number.isFinite(viewportWidth) ? viewportWidth : 0);
	const overscan = Math.max(0, Number.isFinite(overscanWidth) ? overscanWidth : 0);
	const safeGap = Math.max(0, Number.isFinite(gap) ? gap : 0);
	let x = Math.max(0, Number.isFinite(leadingWidth) ? leadingWidth : 0) + safeGap;
	const indexes: number[] = [];
	for (let index = 0; index < columnWidths.length; index += 1) {
		const width = Math.max(0, Number.isFinite(columnWidths[index]) ? columnWidths[index] : 0);
		const end = x + width;
		if (end >= left - overscan && x <= left + viewport + overscan) indexes.push(index);
		x = end + safeGap;
	}
	return indexes;
}

/** Key reconciliation plan; consumers can retain, pool, or create DOM nodes. */
export function reconcileVirtualKeys(previous: readonly string[], next: readonly string[]): {
	retained: string[]; departed: string[]; entered: string[];
} {
	const oldKeys = new Set(previous);
	const nextKeys = new Set(next);
	return {
		retained: next.filter((key) => oldKeys.has(key)),
		departed: previous.filter((key) => !nextKeys.has(key)),
		entered: next.filter((key) => !oldKeys.has(key)),
	};
}
