import type { ChangePlan, PropertyChange } from './cmsChangePlan';

/**
 * The activity/history the CMS View note asks for: "Set status to Published
 * · 38 notes · 12 minutes ago," with Undo. A batch stores the *observed*
 * befores `CmsApplier` actually wrote over, not the ones a `ChangePlan`
 * predicted, because a conflict detected at apply time means some rows in
 * the plan never got touched at all; storing the plan's befores would let
 * undo write back a value that was never really there. See rule 4 in the
 * CMS plan.
 */

export interface HistoryBatch {
	id: string;
	label: string;
	/** Milliseconds since epoch. Injected by the caller (`Date.now()` in
	 * production, a fixed number in tests) rather than read from the clock in
	 * here, so pruning and `describeBatch` are deterministic to test. */
	appliedAt: number;
	changes: PropertyChange[];
}

export interface HistoryCaps {
	maxBatches: number;
	maxChanges: number;
}

/**
 * Prepends the new batch, then prunes from the oldest end against both caps,
 * whichever binds first. The newest batch is never dropped even if it alone
 * exceeds `maxChanges`: a cap is a housekeeping limit on how much history to
 * keep around, not a reason to lose the undo for the edit that was just
 * applied.
 */
export function pushBatch(batches: HistoryBatch[], batch: HistoryBatch, caps: HistoryCaps): HistoryBatch[] {
	const next = [batch, ...batches];
	while (next.length > caps.maxBatches) next.pop();
	while (next.length > 1 && totalChanges(next) > caps.maxChanges) next.pop();
	return next;
}

function totalChanges(batches: HistoryBatch[]): number {
	return batches.reduce((sum, batch) => sum + batch.changes.length, 0);
}

/**
 * The inverse of a batch, as a `ChangePlan` ready for the same
 * `CmsPreviewModal` → `CmsApplier` path any other action takes: undo is not
 * a special code path, it is a plan whose every change has `before` and
 * `after` swapped, so it gets the same conflict detection (and is itself
 * undoable) as the edit it reverses.
 */
export function invertBatch(batch: HistoryBatch): ChangePlan {
	const changes: PropertyChange[] = batch.changes.map((change) => ({
		path: change.path,
		property: change.property,
		before: change.after,
		after: change.before,
		kind: change.kind,
	}));
	return {
		label: `Undo: ${batch.label}`,
		changes,
		unchanged: [],
		skipped: [],
	};
}

/** The history list's one line per batch. `now` is injected the same way
 * `appliedAt` is, so this reads the same in a test as it will a year later
 * against a real clock. */
export function describeBatch(batch: HistoryBatch, now: number): string {
	const noteCount = new Set(batch.changes.map((change) => change.path)).size;
	const notesLabel = `${noteCount} note${noteCount === 1 ? '' : 's'}`;
	return `${batch.label} · ${notesLabel} · ${relativeTime(now - batch.appliedAt)}`;
}

function relativeTime(deltaMs: number): string {
	const minutes = Math.round(deltaMs / 60000);
	if (minutes < 1) return 'just now';
	if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
	const days = Math.round(hours / 24);
	return `${days} day${days === 1 ? '' : 's'} ago`;
}
