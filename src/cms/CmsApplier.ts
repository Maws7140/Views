import { App, TFile } from 'obsidian';
import { cmsValueSeed } from '../logic/cmsInspector';
import { MISSING, type ChangePlan, type PropertyChange } from '../logic/cmsChangePlan';
import type { HistoryBatch } from '../logic/cmsHistory';
import { readRawFrontmatter, writeProperties } from '../ui/writeProperty';
import type { TaskNotesBridge } from '../integrations/TaskNotesBridge';

/**
 * The only place in the CMS view allowed to mutate the vault. Everything
 * upstream (`cmsChangePlan.ts`, `CmsPropertyPanel`, `CmsPreviewModal`) only
 * ever describes what would happen; this executes a `ChangePlan` that has
 * already been shown to the user and approved.
 *
 * Three rules from the plan shape everything below:
 *
 * 1. Conflicts are detected here, at apply time, never at plan time: every
 *    file is re-read immediately before it is written, and a change whose
 *    observed current value no longer matches what the plan expected is
 *    reported as a conflict and skipped rather than clobbered.
 * 2. One `processFrontMatter` per file per batch: every change queued for a
 *    path is grouped and applied through `writeProperties`'s single write,
 *    so 200 notes with 5 property changes each is 200 writes, not 1000.
 * 3. The returned `HistoryBatch` stores the *observed* befores, the values
 *    this pass actually found on disk, not the ones the plan predicted:
 *    undo replays those, and a conflict means some rows never got the
 *    planned before at all.
 */

export interface CmsApplyConflict {
	path: string;
	property: string;
	reason: string;
}

export interface CmsApplyError {
	path: string;
	message: string;
}

export interface CmsApplyResult {
	batch: HistoryBatch;
	conflicts: CmsApplyConflict[];
	errors: CmsApplyError[];
}

export interface CmsApplyProgress {
	done: number;
	total: number;
}

/** Files processed before yielding a frame, so a plan spanning hundreds of
 * notes does not freeze the tab it is running in; see rule 6 in the plan
 * ("an apply triggers a cascade of modifies; the render must coalesce"),
 * which is what a yield here gives `RenderScheduler` room to do. */
const FILES_BETWEEN_YIELDS = 20;

function yieldToFrame(): Promise<void> {
	return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

export async function applyChangePlan(
	app: App,
	plan: ChangePlan,
	taskNotes: TaskNotesBridge | null,
	onProgress?: (progress: CmsApplyProgress) => void,
): Promise<CmsApplyResult> {
	const changesByPath = new Map<string, PropertyChange[]>();
	for (const change of plan.changes) {
		const list = changesByPath.get(change.path);
		if (list) list.push(change);
		else changesByPath.set(change.path, [change]);
	}

	const observedChanges: PropertyChange[] = [];
	const conflicts: CmsApplyConflict[] = [];
	const errors: CmsApplyError[] = [];
	const total = changesByPath.size;
	let done = 0;

	for (const [path, changes] of changesByPath) {
		const file = app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			errors.push({ path, message: 'The file could not be found.' });
			done += 1;
			onProgress?.({ done, total });
			continue;
		}

		try {
			const toWrite = new Map<string, unknown>();
			for (const change of changes) {
				const rawObserved = readRawFrontmatter(app, file, change.property);
				const observed = rawObserved === undefined ? MISSING : rawObserved;
				if (!sameAsPlanned(observed, change.before)) {
					conflicts.push({
						path,
						property: change.property,
						reason: 'The value changed since this was planned.',
					});
					continue;
				}
				// `writeProperties` deletes the key when the value is
				// `undefined`; `MISSING` is this module's own sentinel for
				// that and has to be translated at the boundary.
				toWrite.set(change.property, change.after === MISSING ? undefined : change.after);
				observedChanges.push({ path, property: change.property, before: observed, after: change.after, kind: change.kind });
			}
			if (toWrite.size) await writeProperties(app, file, toWrite, taskNotes);
		} catch (error) {
			console.error('[Views] CMS apply failed', error);
			errors.push({ path, message: error instanceof Error ? error.message : String(error) });
		}

		done += 1;
		onProgress?.({ done, total });
		if (done % FILES_BETWEEN_YIELDS === 0) await yieldToFrame();
	}

	const batch: HistoryBatch = {
		id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
		label: plan.label,
		appliedAt: Date.now(),
		changes: observedChanges,
	};
	return { batch, conflicts, errors };
}

/** A conflict is "did the file change since planning," which is a question
 * about the value's identity, not about which of several equivalent
 * representations it happens to be written in right now; `cmsValueSeed` is
 * the same identity rule `cmsChangePlan.ts` uses to decide "unchanged." */
function sameAsPlanned(observed: unknown, planned: unknown): boolean {
	if (observed === MISSING || planned === MISSING) return observed === planned;
	return cmsValueSeed(observed) === cmsValueSeed(planned);
}
