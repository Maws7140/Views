import type { BasesPropertyId } from 'obsidian';
import type { ChangePlan } from './cmsChangePlan';

/** One staged operation owns its source property. Repeating an operation for
 * that source replaces the previous draft instead of creating an ambiguous
 * sequence of writes. `affectedProperties` also contains a rename target so
 * a separate edit cannot silently fight with a pending move. */
export interface CmsDraft {
	sourceProperty: BasesPropertyId;
	affectedProperties: readonly BasesPropertyId[];
	plan: ChangePlan;
}

export interface CmsDraftCollision {
	property: BasesPropertyId;
	existingSourceProperty: BasesPropertyId;
}

export type CmsDraftStageResult =
	| { drafts: CmsDraft[]; replaced: boolean; collision: null }
	| { drafts: CmsDraft[]; replaced: boolean; collision: CmsDraftCollision };

/** Adds or replaces a draft without ever merging two operations that would
 * touch the same property. The caller can show the collision in the modal
 * and leave the existing staged work intact. */
export function stageCmsDraft(drafts: readonly CmsDraft[], next: CmsDraft): CmsDraftStageResult {
	const existingIndex = drafts.findIndex((draft) => draft.sourceProperty === next.sourceProperty);
	const remaining = drafts.filter((draft) => draft.sourceProperty !== next.sourceProperty);
	const nextProperties = new Set(next.affectedProperties);
	for (const draft of remaining) {
		const property = draft.affectedProperties.find((candidate) => nextProperties.has(candidate));
		if (property) {
			return {
				drafts: [...drafts],
				replaced: existingIndex >= 0,
				collision: { property, existingSourceProperty: draft.sourceProperty },
			};
		}
	}

	const nextDrafts = [...remaining];
	if (existingIndex >= 0) nextDrafts.splice(existingIndex, 0, next);
	else nextDrafts.push(next);
	return { drafts: nextDrafts, replaced: existingIndex >= 0, collision: null };
}

export function removeCmsDraft(drafts: readonly CmsDraft[], sourceProperty: BasesPropertyId): CmsDraft[] {
	return drafts.filter((draft) => draft.sourceProperty !== sourceProperty);
}
