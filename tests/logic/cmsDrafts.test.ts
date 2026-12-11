import assert from 'node:assert/strict';
import test from 'node:test';
import type { BasesPropertyId } from 'obsidian';
import { removeCmsDraft, stageCmsDraft, type CmsDraft } from '../../src/logic/cmsDrafts';
import { planSet } from '../../src/logic/cmsChangePlan';

const STATUS = 'note.status' as BasesPropertyId;
const PRIORITY = 'note.priority' as BasesPropertyId;
const STATE = 'note.state' as BasesPropertyId;

function draft(sourceProperty: BasesPropertyId, affectedProperties: BasesPropertyId[] = [sourceProperty]): CmsDraft {
	return {
		sourceProperty,
		affectedProperties,
		plan: planSet([{ path: 'a.md', current: 'before' }], sourceProperty, 'after'),
	};
}

test('a later staged operation replaces the earlier draft for its source property', () => {
	const first = draft(STATUS);
	const replacement = { ...draft(STATUS), plan: planSet([{ path: 'a.md', current: 'before' }], STATUS, 'Published') };
	const staged = stageCmsDraft([first], replacement);
	assert.equal(staged.collision, null);
	assert.equal(staged.replaced, true);
	assert.equal(staged.drafts.length, 1);
	assert.equal(staged.drafts[0].plan.changes[0].after, 'Published');
});

test('a staged draft can be removed before any preview is opened', () => {
	assert.deepEqual(removeCmsDraft([draft(STATUS), draft(PRIORITY)], STATUS).map((entry) => entry.sourceProperty), [PRIORITY]);
});

test('a rename target collision keeps existing staged edits intact', () => {
	const current = [draft(STATE)];
	const attemptedRename = draft(STATUS, [STATUS, STATE]);
	const staged = stageCmsDraft(current, attemptedRename);
	assert.equal(staged.collision?.property, STATE);
	assert.equal(staged.collision?.existingSourceProperty, STATE);
	assert.deepEqual(staged.drafts, current);
});
