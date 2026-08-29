/**
 * The CMS view's selection algebra: pure state in, state out, over file
 * paths only. This is the module the plan's central invariant lives in
 * ("the selection is independent from the Base"): a `CmsRenderer` row is
 * keyed on `${groupIndex}:${rowIndex}:${path}` the same way `SearchRenderer`
 * keys a row, because a list-valued `groupBy` can put one file in two
 * groups, but the selection itself only ever holds the path. Checking one
 * row of a duplicated file checks both, and a path that drops out of the
 * current Base results (a filter changed, a note no longer matches) stays
 * selected until the user clears it: see `partition`, which is what lets the
 * footer keep counting it.
 */

export type CmsSelection = ReadonlySet<string>;

export function emptySelection(): CmsSelection {
	return new Set();
}

/** Flips one path's membership. Every row that shares the path (a file
 * duplicated across two groups) is meant to flip together; that is achieved
 * simply by keying on the path rather than the row, not by anything this
 * function does differently for a duplicated path. */
export function toggle(selection: CmsSelection, path: string): CmsSelection {
	const next = new Set(selection);
	if (next.has(path)) next.delete(path);
	else next.add(path);
	return next;
}

/**
 * Shift-click range selection. `visiblePaths` is the flattened, on-screen
 * row order (group headings excluded, duplicates included exactly as they
 * appear), and `fromIndex`/`toIndex` are positions within it. The range is
 * added to whatever was already selected, the same way a file manager's
 * shift-click extends rather than replaces a selection; it does not need to
 * treat a group boundary specially because `visiblePaths` has already
 * flattened one away.
 */
export function setRange(
	selection: CmsSelection,
	visiblePaths: readonly string[],
	fromIndex: number,
	toIndex: number,
): CmsSelection {
	const start = Math.max(0, Math.min(fromIndex, toIndex));
	const end = Math.min(visiblePaths.length - 1, Math.max(fromIndex, toIndex));
	if (start > end) return selection;
	const next = new Set(selection);
	for (let i = start; i <= end; i += 1) next.add(visiblePaths[i]);
	return next;
}

/** Adds every path currently on screen to the selection, without disturbing
 * a path selected earlier that has since scrolled off or paged away. */
export function selectVisible(selection: CmsSelection, visiblePaths: readonly string[]): CmsSelection {
	const next = new Set(selection);
	for (const path of visiblePaths) next.add(path);
	return next;
}

/** "Select all notes matching the Base": a fresh replacement, not an
 * addition, since the point of the action is "exactly these and nothing
 * else I might have had selected from a previous, different query." */
export function selectAll(allPaths: readonly string[]): CmsSelection {
	return new Set(allPaths);
}

/** Flips membership only for the paths named; a path selected from outside
 * that set (missing from the current results, see `partition`) is left
 * alone; "invert" only ever means "invert what I can see." */
export function invert(selection: CmsSelection, visiblePaths: readonly string[]): CmsSelection {
	const next = new Set(selection);
	for (const path of visiblePaths) {
		if (next.has(path)) next.delete(path);
		else next.add(path);
	}
	return next;
}

export function clear(): CmsSelection {
	return new Set();
}

export interface SelectionPartition {
	/** Selected paths that are still among the current results, in the order
	 * `visiblePaths` presents them. */
	inResults: string[];
	/** Selected paths the current query no longer returns. Actions still
	 * apply to these; the footer just has to say so. */
	missing: string[];
}

/**
 * Splits the selection against what the Base is showing right now. This is
 * the footer's "38 selected, 4 not in the current results" line and nothing
 * else: it does not remove anything from the selection, it only reports.
 */
export function partition(selection: CmsSelection, visiblePaths: readonly string[]): SelectionPartition {
	const visible = new Set(visiblePaths);
	const seen = new Set<string>();
	const inResults: string[] = [];
	for (const path of visiblePaths) {
		if (!selection.has(path) || seen.has(path)) continue;
		seen.add(path);
		inResults.push(path);
	}
	const missing = [...selection].filter((path) => !visible.has(path));
	return { inResults, missing };
}
