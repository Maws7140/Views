import { App, TFile } from 'obsidian';
import { TaskNotesBridge } from '../integrations/TaskNotesBridge';

/**
 * Everything in this file used to be two copies: `KanbanView.writeProperty` /
 * `.rawFrontmatter`, and `appearance.ts`'s own `rawFrontmatterValue`. Both did
 * the same case-insensitive frontmatter key match, and the Kanban copy also
 * carried the only TaskNotes routing in the plugin. Lifting both into one
 * place means the CMS view's bulk writes get the same TaskNotes behaviour a
 * Kanban drag already has, instead of a second, subtly different frontmatter
 * writer growing beside it.
 */

/**
 * Reads a note property's raw frontmatter value, matching the key
 * case-insensitively the way `processFrontMatter` callers below write it.
 * Returns `undefined` when the property is not a note property, the file has
 * no frontmatter, or the key is not present at all; `null` is a real,
 * distinct frontmatter value and must not be confused with "absent" by a
 * caller comparing against it (see `cmsChangePlan.ts`'s `MISSING`).
 */
export function readRawFrontmatter(app: App, file: TFile, property: string): unknown {
	if (!property.startsWith('note.')) return undefined;
	const key = property.slice('note.'.length);
	const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
	if (!frontmatter) return undefined;
	const match = Object.keys(frontmatter).find((candidate) => candidate.toLocaleLowerCase() === key.toLocaleLowerCase());
	return match ? frontmatter[match] : undefined;
}

/**
 * A frontmatter write, unless TaskNotes owns the note and the field is one of
 * its own. Writing `status` straight into a TaskNotes task would skip the
 * completion stamp, the recurrence and scheduling side effects, and the
 * events its automations listen to, so that write goes through its API and
 * only falls back to `processFrontMatter` when it cannot.
 */
export async function writeProperty(
	app: App,
	file: TFile,
	property: string,
	value: unknown,
	taskNotes?: TaskNotesBridge | null,
): Promise<void> {
	if (!property.startsWith('note.')) throw new Error(`${property} is not writable`);
	const key = property.slice('note.'.length);

	const field = taskNotes?.fieldForKey(key);
	if (field && await taskNotes?.setField(file.path, field, value)) return;

	await app.fileManager.processFrontMatter(file, (frontmatter) => {
		const existing = Object.keys(frontmatter)
			.find((candidate) => candidate.toLocaleLowerCase() === key.toLocaleLowerCase());
		frontmatter[existing ?? key] = value;
	});
}

/**
 * Applies many property changes to one file in a single `processFrontMatter`
 * call. The whole reason a bulk editor is safe to run on hundreds of notes is
 * that it costs one disk write per file regardless of how many properties on
 * that file are changing, not one write per property: see `CmsApplier`, which
 * is the only caller that needs more than one property changed at once.
 *
 * TaskNotes fields are routed individually through `taskNotes.setField`
 * first (each is its own side-effecting call there is no batched form of),
 * and only the properties TaskNotes did not claim fall through to the single
 * `processFrontMatter` pass. A property set to `undefined` deletes the key,
 * matching how `ChangePlan.MISSING` is written back on undo of a created
 * property.
 */
export async function writeProperties(
	app: App,
	file: TFile,
	changes: Map<string, unknown>,
	taskNotes?: TaskNotesBridge | null,
): Promise<void> {
	const remaining = new Map<string, unknown>();
	for (const [property, value] of changes) {
		if (!property.startsWith('note.')) throw new Error(`${property} is not writable`);
		const key = property.slice('note.'.length);
		const field = taskNotes?.fieldForKey(key);
		if (field && await taskNotes?.setField(file.path, field, value)) continue;
		remaining.set(property, value);
	}
	if (!remaining.size) return;

	await app.fileManager.processFrontMatter(file, (frontmatter) => {
		for (const [property, value] of remaining) {
			const key = property.slice('note.'.length);
			const existing = Object.keys(frontmatter)
				.find((candidate) => candidate.toLocaleLowerCase() === key.toLocaleLowerCase());
			if (value === undefined) {
				if (existing) delete frontmatter[existing];
			} else {
				frontmatter[existing ?? key] = value;
			}
		}
	});
}
