import type { BasesPropertyId } from 'obsidian';
import { cmsValueSeed } from './cmsInspector';

/**
 * `ChangePlan` is the seam the rest of the CMS view is built around: every
 * bulk action, from a property set today to an export or a file move later,
 * produces one of these instead of touching the vault itself. Nothing but
 * `CmsApplier` ever mutates anything; everything upstream of it (this
 * module, `CmsPropertyPanel`, `CmsPreviewModal`) only ever describes what
 * would happen.
 *
 * Distinguishes "the key was absent" from "the key was there and set to
 * null": undoing a created property has to delete the key, not write null
 * back over it, and a plain `undefined` cannot carry that distinction
 * because a `Map` or object read can already mean "absent" with a bare
 * `undefined`. `MISSING` is what stands for "the key was not there."
 */
export const MISSING: unique symbol = Symbol('cms-missing');
export type Missing = typeof MISSING;

export interface PropertyChange {
	path: string;
	/** `note.*` only. `file.*` and `formula.*` are never planned; see
	 * `writable` in `cmsInspector.ts` and the skip reasons below. */
	property: BasesPropertyId;
	before: unknown | Missing;
	/** `MISSING` here means delete the key, the mirror image of `before`. */
	after: unknown | Missing;
	kind: 'set' | 'create' | 'remove' | 'rename' | 'list-add' | 'list-remove' | 'clear';
}

export interface ChangePlan {
	/** 'Set status to Published', shown in the preview and, once applied, in
	 * the history list. */
	label: string;
	changes: PropertyChange[];
	/** Paths already holding the requested value: not a no-op change, a
	 * distinct outcome the preview counts separately (rule: a bulk editor
	 * that rewrites a value that was already correct is not trustworthy). */
	unchanged: string[];
	/** Read-only property, file gone, not markdown: known at plan time,
	 * before anything has touched the vault. */
	skipped: { path: string; reason: string }[];
}

export interface PlanSummary {
	notes: number;
	willChange: number;
	willCreate: number;
	alreadyCorrect: number;
	/** Always 0 out of `summarizePlan`: a conflict is a re-read at apply time
	 * disagreeing with what was planned (see `CmsApplier`), which plan time
	 * cannot know yet. `CmsPreviewModal` shows this pre-apply summary, then
	 * `CmsApplier` reports the real figure once it has actually re-read every
	 * file. */
	conflicts: number;
	/** Known skips, counted here as well as detailed in `plan.skipped`. */
	errors: number;
}

/** One row's current state for a planner: the value already there, or
 * `MISSING` when the frontmatter key itself is absent. Callers resolve this
 * from a live file (`readRawFrontmatter`, `entry.getValue`); the planners
 * here never touch the vault themselves. */
export interface PlannableRow {
	path: string;
	current: unknown | Missing;
}

/** `planRename` needs both ends of the move to decide whether the
 * destination already holds something it would clobber, which a plain
 * `PlannableRow` (one property's value) cannot carry. */
export interface PlannableRenameRow {
	path: string;
	/** The source property's current value. */
	current: unknown | Missing;
	/** The destination property's current value, checked so a rename never
	 * silently overwrites something already there. */
	currentTarget: unknown | Missing;
}

function isWritable(property: BasesPropertyId): boolean {
	return property.startsWith('note.');
}

/** Every planner starts by pulling out the rows a property cannot be
 * written on at all, so that check exists exactly once. Generic over the row
 * shape so `planRename`'s extra `currentTarget` field survives the split. */
function partitionWritable<T extends PlannableRow>(
	rows: T[],
	property: BasesPropertyId,
): { writable: T[]; skipped: { path: string; reason: string }[] } {
	if (isWritable(property)) return { writable: rows, skipped: [] };
	return {
		writable: [],
		skipped: rows.map((row) => ({ path: row.path, reason: `${property} is not a note property and cannot be edited.` })),
	};
}

function sameValue(a: unknown | Missing, b: unknown | Missing): boolean {
	if (a === MISSING || b === MISSING) return a === b;
	return cmsValueSeed(a) === cmsValueSeed(b);
}

/**
 * Sets a property to one value across every row, whether or not the row
 * already had the key: the action a user reaches from the combined
 * inspector ("Draft 14 · Published 10 · Review 6, set all to Published")
 * does not care which of those notes already had a `status` key.
 */
export function planSet(rows: PlannableRow[], property: BasesPropertyId, value: unknown, label?: string): ChangePlan {
	const { writable, skipped } = partitionWritable(rows, property);
	const changes: PropertyChange[] = [];
	const unchanged: string[] = [];
	for (const row of writable) {
		if (sameValue(row.current, value)) {
			unchanged.push(row.path);
			continue;
		}
		changes.push({ path: row.path, property, before: row.current, after: value, kind: 'set' });
	}
	return { label: label ?? `Set ${property} to ${cmsValueSeed(value)}`, changes, unchanged, skipped };
}

/**
 * Adds a property with a value only to rows that do not already have it. A
 * row that already carries the key is left exactly as it is, value and all:
 * "create" never overwrites, that is what `planSet` is for.
 */
export function planCreate(rows: PlannableRow[], property: BasesPropertyId, value: unknown, label?: string): ChangePlan {
	const { writable, skipped } = partitionWritable(rows, property);
	const changes: PropertyChange[] = [];
	const unchanged: string[] = [];
	for (const row of writable) {
		if (row.current !== MISSING) {
			unchanged.push(row.path);
			continue;
		}
		changes.push({ path: row.path, property, before: MISSING, after: value, kind: 'create' });
	}
	return { label: label ?? `Create ${property}`, changes, unchanged, skipped };
}

/** Deletes a property's key outright. A row that never had it is unchanged,
 * not skipped: there is nothing wrong with the row, there is simply nothing
 * to do to it. */
export function planRemove(rows: PlannableRow[], property: BasesPropertyId, label?: string): ChangePlan {
	const { writable, skipped } = partitionWritable(rows, property);
	const changes: PropertyChange[] = [];
	const unchanged: string[] = [];
	for (const row of writable) {
		if (row.current === MISSING) {
			unchanged.push(row.path);
			continue;
		}
		changes.push({ path: row.path, property, before: row.current, after: MISSING, kind: 'remove' });
	}
	return { label: label ?? `Remove ${property}`, changes, unchanged, skipped };
}

/**
 * Renames a property key, carrying its value across: two changes per row
 * (the old key deleted, the new key created with the old value), both
 * tagged `rename` so `CmsApplier` writes them in the same
 * `processFrontMatter` pass and `invertBatch` reverses both together. A row
 * that never had the old key is unchanged. A row whose new key already holds
 * something is skipped rather than clobbered: a rename is not a merge.
 */
export function planRename(
	rows: PlannableRenameRow[],
	fromProperty: BasesPropertyId,
	toProperty: BasesPropertyId,
	label?: string,
): ChangePlan {
	const planLabel = label ?? `Rename ${fromProperty} to ${toProperty}`;
	// If the destination itself is not a writable property, every row is
	// unwritable regardless of what the source looks like.
	if (!isWritable(toProperty)) {
		return {
			label: planLabel,
			changes: [],
			unchanged: [],
			skipped: rows.map((row) => ({ path: row.path, reason: `${toProperty} is not a note property and cannot be written.` })),
		};
	}
	const { writable: fromWritable, skipped: fromSkipped } = partitionWritable(rows, fromProperty);
	const changes: PropertyChange[] = [];
	const unchanged: string[] = [];
	const skipped = [...fromSkipped];
	for (const row of fromWritable) {
		if (row.current === MISSING) {
			unchanged.push(row.path);
			continue;
		}
		if (row.currentTarget !== MISSING) {
			skipped.push({ path: row.path, reason: `${toProperty} already has a value; rename would overwrite it.` });
			continue;
		}
		changes.push({ path: row.path, property: fromProperty, before: row.current, after: MISSING, kind: 'rename' });
		changes.push({ path: row.path, property: toProperty, before: MISSING, after: row.current, kind: 'rename' });
	}
	return { label: planLabel, changes, unchanged, skipped };
}

function toListItems(value: unknown | Missing): unknown[] {
	if (value === MISSING) return [];
	if (Array.isArray(value)) return value;
	if (value === null || value === undefined || value === '') return [];
	// A scalar list-shaped property (a single tag written as plain text
	// rather than a YAML list) is treated as a one-item list, so add/remove
	// still does something sensible on it instead of refusing to run.
	return [value];
}

/** Adds one value to a list property, creating the list if the row had
 * nothing there yet. A row whose list already contains the value (by seed,
 * not by reference) is unchanged. */
export function planListAdd(rows: PlannableRow[], property: BasesPropertyId, value: unknown, label?: string): ChangePlan {
	const { writable, skipped } = partitionWritable(rows, property);
	const changes: PropertyChange[] = [];
	const unchanged: string[] = [];
	const seed = cmsValueSeed(value);
	for (const row of writable) {
		const items = toListItems(row.current);
		if (items.some((item) => cmsValueSeed(item) === seed)) {
			unchanged.push(row.path);
			continue;
		}
		changes.push({ path: row.path, property, before: row.current, after: [...items, value], kind: 'list-add' });
	}
	return { label: label ?? `Add ${cmsValueSeed(value)} to ${property}`, changes, unchanged, skipped };
}

/** Removes one value from a list property. The property itself is kept,
 * even if the removal empties it, since "remove one value" is not "remove
 * the property"; `planRemove` or `planClear` are for that. A row that never
 * held the value is unchanged. */
export function planListRemove(rows: PlannableRow[], property: BasesPropertyId, value: unknown, label?: string): ChangePlan {
	const { writable, skipped } = partitionWritable(rows, property);
	const changes: PropertyChange[] = [];
	const unchanged: string[] = [];
	const seed = cmsValueSeed(value);
	for (const row of writable) {
		const items = toListItems(row.current);
		if (!items.some((item) => cmsValueSeed(item) === seed)) {
			unchanged.push(row.path);
			continue;
		}
		const next = items.filter((item) => cmsValueSeed(item) !== seed);
		changes.push({ path: row.path, property, before: row.current, after: next, kind: 'list-remove' });
	}
	return { label: label ?? `Remove ${cmsValueSeed(value)} from ${property}`, changes, unchanged, skipped };
}

/**
 * Empties a property's value while keeping its key, the middle ground
 * between leaving it alone and `planRemove` deleting the key outright. A row
 * already missing the key, or already blank, is unchanged: there is nothing
 * left to clear.
 */
export function planClear(rows: PlannableRow[], property: BasesPropertyId, label?: string): ChangePlan {
	const { writable, skipped } = partitionWritable(rows, property);
	const changes: PropertyChange[] = [];
	const unchanged: string[] = [];
	for (const row of writable) {
		if (row.current === MISSING || row.current === null || row.current === '') {
			unchanged.push(row.path);
			continue;
		}
		changes.push({ path: row.path, property, before: row.current, after: null, kind: 'clear' });
	}
	return { label: label ?? `Clear ${property}`, changes, unchanged, skipped };
}

/** The preview's counters: everything knowable before a single file has
 * been touched. `conflicts` stays 0 here on purpose; see `PlanSummary`. */
export function summarizePlan(plan: ChangePlan): PlanSummary {
	const paths = new Set<string>();
	let willCreate = 0;
	let willChange = 0;
	for (const change of plan.changes) {
		paths.add(change.path);
		if (change.before === MISSING) willCreate += 1;
		else willChange += 1;
	}
	for (const path of plan.unchanged) paths.add(path);
	for (const skip of plan.skipped) paths.add(skip.path);
	return {
		notes: paths.size,
		willChange,
		willCreate,
		alreadyCorrect: plan.unchanged.length,
		conflicts: 0,
		errors: plan.skipped.length,
	};
}
