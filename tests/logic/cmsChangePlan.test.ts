import assert from 'node:assert/strict';
import test from 'node:test';
import {
	MISSING,
	combineChangePlans,
	planClear,
	planCreate,
	planListAdd,
	planListRemove,
	planRemove,
	planRename,
	planSet,
	summarizePlan,
	type PlannableRenameRow,
	type PlannableRow,
} from '../../src/logic/cmsChangePlan';
import type { BasesPropertyId } from 'obsidian';

const STATUS = 'note.status' as BasesPropertyId;
const TAGS = 'note.tags' as BasesPropertyId;
const FILE_NAME = 'file.name' as BasesPropertyId;

test('planSet on a note already holding the value produces unchanged, not a no-op change', () => {
	const rows: PlannableRow[] = [{ path: 'a.md', current: 'Published' }, { path: 'b.md', current: 'Draft' }];
	const plan = planSet(rows, STATUS, 'Published');
	assert.deepEqual(plan.unchanged, ['a.md']);
	assert.equal(plan.changes.length, 1);
	assert.equal(plan.changes[0].path, 'b.md');
	assert.equal(plan.changes[0].before, 'Draft');
	assert.equal(plan.changes[0].after, 'Published');
});

test('planSet on a file.* or formula.* property skips every row with a reason, not silently', () => {
	const rows: PlannableRow[] = [{ path: 'a.md', current: 'a' }];
	const plan = planSet(rows, FILE_NAME, 'b');
	assert.equal(plan.changes.length, 0);
	assert.equal(plan.skipped.length, 1);
	assert.match(plan.skipped[0].reason, /not a note property/);
});

test('a created property records before: MISSING, and invertBatch turns it into after: MISSING (delete)', () => {
	const rows: PlannableRow[] = [{ path: 'a.md', current: MISSING }, { path: 'b.md', current: 'already-here' }];
	const plan = planCreate(rows, STATUS, 'Draft');
	assert.equal(plan.changes.length, 1);
	assert.equal(plan.changes[0].before, MISSING);
	assert.equal(plan.changes[0].after, 'Draft');
	// b.md already has the key, so create leaves it alone entirely.
	assert.deepEqual(plan.unchanged, ['b.md']);
});

test('planRemove deletes an existing key and leaves an absent one unchanged', () => {
	const rows: PlannableRow[] = [{ path: 'a.md', current: 'Draft' }, { path: 'b.md', current: MISSING }];
	const plan = planRemove(rows, STATUS);
	assert.equal(plan.changes.length, 1);
	assert.equal(plan.changes[0].after, MISSING);
	assert.deepEqual(plan.unchanged, ['b.md']);
});

test('planClear empties a value but is unchanged for an already-blank or absent property', () => {
	const rows: PlannableRow[] = [
		{ path: 'a.md', current: 'Draft' },
		{ path: 'b.md', current: '' },
		{ path: 'c.md', current: MISSING },
	];
	const plan = planClear(rows, STATUS);
	assert.equal(plan.changes.length, 1);
	assert.equal(plan.changes[0].after, null);
	assert.deepEqual(plan.unchanged.sort(), ['b.md', 'c.md']);
});

test('planRename moves a value to a new key and skips a row whose destination already has one', () => {
	const rows: PlannableRenameRow[] = [
		{ path: 'a.md', current: 'Draft', currentTarget: MISSING },
		{ path: 'b.md', current: 'Draft', currentTarget: 'already-set' },
		{ path: 'c.md', current: MISSING, currentTarget: MISSING },
	];
	const plan = planRename(rows, STATUS, 'note.state' as BasesPropertyId);
	// a.md: two changes (delete old, create new).
	const aChanges = plan.changes.filter((change) => change.path === 'a.md');
	assert.equal(aChanges.length, 2);
	assert.ok(aChanges.some((change) => change.property === STATUS && change.after === MISSING));
	assert.ok(aChanges.some((change) => change.property === 'note.state' && change.after === 'Draft'));
	// b.md: skipped, not clobbered.
	assert.ok(plan.skipped.some((skip) => skip.path === 'b.md'));
	// c.md: nothing to rename.
	assert.deepEqual(plan.unchanged, ['c.md']);
});

test('planListAdd creates a one-item list where none existed and is unchanged when the value is already present', () => {
	const rows: PlannableRow[] = [
		{ path: 'a.md', current: MISSING },
		{ path: 'b.md', current: ['blue'] },
	];
	const plan = planListAdd(rows, TAGS, 'blue');
	assert.equal(plan.changes.length, 1);
	assert.deepEqual(plan.changes[0].after, ['blue']);
	assert.deepEqual(plan.unchanged, ['b.md']);
});

test('planListRemove drops one value and leaves the rest, and is unchanged when the value was never there', () => {
	const rows: PlannableRow[] = [
		{ path: 'a.md', current: ['blue', 'red'] },
		{ path: 'b.md', current: ['red'] },
	];
	const plan = planListRemove(rows, TAGS, 'blue');
	assert.equal(plan.changes.length, 1);
	assert.deepEqual(plan.changes[0].after, ['red']);
	assert.deepEqual(plan.unchanged, ['b.md']);
});

test('summarizePlan counters describe the plan, with conflicts always zero before anything has applied', () => {
	const rows: PlannableRow[] = [
		{ path: 'a.md', current: MISSING },
		{ path: 'b.md', current: 'Draft' },
		{ path: 'c.md', current: 'Published' },
	];
	const plan = planSet(rows, STATUS, 'Published');
	const summary = summarizePlan(plan);
	assert.equal(summary.notes, 3);
	assert.equal(summary.willCreate, 1);
	assert.equal(summary.willChange, 1);
	assert.equal(summary.alreadyCorrect, 1);
	assert.equal(summary.conflicts, 0);
});

test('combineChangePlans makes disjoint staged properties one deterministic previewable plan', () => {
	const priority = 'note.priority' as BasesPropertyId;
	const statusPlan = planSet([{ path: 'a.md', current: 'Draft' }], STATUS, 'Published');
	const priorityPlan = planSet([{ path: 'a.md', current: 'Low' }], priority, 'High');
	const combined = combineChangePlans([statusPlan, priorityPlan]);
	assert.equal(combined.label, 'Set 2 staged changes');
	assert.equal(combined.changes.length, 2);
	assert.deepEqual(combined.changes.map((change) => String(change.property)), ['note.priority', 'note.status']);
});

test('combineChangePlans rejects two staged writes to the same file property', () => {
	const first = planSet([{ path: 'a.md', current: 'Draft' }], STATUS, 'Published');
	const second = planClear([{ path: 'a.md', current: 'Draft' }], STATUS);
	assert.throws(() => combineChangePlans([first, second]), /both modify note.status/);
});
