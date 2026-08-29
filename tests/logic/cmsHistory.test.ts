import assert from 'node:assert/strict';
import test from 'node:test';
import {
	deserializeHistoryBatch,
	describeBatch,
	invertBatch,
	pushBatch,
	serializeHistoryBatch,
	type HistoryBatch,
} from '../../src/logic/cmsHistory';
import { MISSING } from '../../src/logic/cmsChangePlan';
import type { BasesPropertyId } from 'obsidian';

const STATUS = 'note.status' as BasesPropertyId;

function batch(id: string, appliedAt: number, changeCount: number): HistoryBatch {
	return {
		id,
		label: `Set status ${id}`,
		appliedAt,
		changes: Array.from({ length: changeCount }, (_, i) => ({
			path: `${id}-${i}.md`,
			property: STATUS,
			before: 'Draft',
			after: 'Published',
			kind: 'set' as const,
		})),
	};
}

test('history pruning drops the oldest batch at the batch cap', () => {
	let batches = pushBatch([], batch('1', 1000, 1), { maxBatches: 2, maxChanges: 100 });
	batches = pushBatch(batches, batch('2', 2000, 1), { maxBatches: 2, maxChanges: 100 });
	batches = pushBatch(batches, batch('3', 3000, 1), { maxBatches: 2, maxChanges: 100 });
	assert.deepEqual(batches.map((b) => b.id), ['3', '2']);
});

test('history pruning drops the oldest batch at the total-change cap, keeping the newest even if it alone is large', () => {
	let batches = pushBatch([], batch('1', 1000, 5), { maxBatches: 10, maxChanges: 6 });
	batches = pushBatch(batches, batch('2', 2000, 5), { maxBatches: 10, maxChanges: 6 });
	// '1' (5 changes) must be dropped to stay under 6 once '2' (5 changes) is added.
	assert.deepEqual(batches.map((b) => b.id), ['2']);

	// The newest batch is never dropped even though it alone exceeds the cap.
	const oversized = pushBatch([], batch('big', 1000, 50), { maxBatches: 10, maxChanges: 6 });
	assert.deepEqual(oversized.map((b) => b.id), ['big']);
});

test('undo of an undo returns the original value', () => {
	const original = batch('1', 1000, 1);
	original.changes[0].before = MISSING;
	original.changes[0].after = 'Published';

	const undonePlan = invertBatch(original);
	assert.equal(undonePlan.changes[0].before, 'Published');
	assert.equal(undonePlan.changes[0].after, MISSING);

	const undoBatch: HistoryBatch = { id: '1-undo', label: undonePlan.label, appliedAt: 2000, changes: undonePlan.changes };
	const redonePlan = invertBatch(undoBatch);
	assert.equal(redonePlan.changes[0].before, original.changes[0].before);
	assert.equal(redonePlan.changes[0].after, original.changes[0].after);
});

test('describeBatch reports the note count and a relative time', () => {
	const b = batch('1', 0, 3);
	const description = describeBatch(b, 12 * 60 * 1000);
	assert.match(description, /3 notes/);
	assert.match(description, /12 minutes ago/);
});

test('serializeHistoryBatch and deserializeHistoryBatch round-trip a batch through a JSON boundary, MISSING included', () => {
	const original = batch('1', 1000, 1);
	original.changes[0].before = MISSING;
	original.changes[0].after = 'Published';

	// The literal JSON round trip: a symbol cannot survive this on its own,
	// which is exactly what the serializer exists to work around.
	const json = JSON.parse(JSON.stringify(serializeHistoryBatch(original)));
	const restored = deserializeHistoryBatch(json);

	assert.ok(restored);
	assert.deepEqual(restored, original);
});

test('deserializeHistoryBatch rejects a value that does not look like a batch, rather than throwing', () => {
	assert.equal(deserializeHistoryBatch(null), null);
	assert.equal(deserializeHistoryBatch({}), null);
	assert.equal(deserializeHistoryBatch({ id: '1', label: 'x', appliedAt: 0, changes: [{ path: 'a.md' }] }), null);
});

test('describeBatch counts distinct notes, not distinct changes', () => {
	const b: HistoryBatch = {
		id: '1',
		label: 'Set two properties',
		appliedAt: 0,
		changes: [
			{ path: 'a.md', property: STATUS, before: 'Draft', after: 'Published', kind: 'set' },
			{ path: 'a.md', property: 'note.priority' as BasesPropertyId, before: MISSING, after: 'High', kind: 'create' },
		],
	};
	assert.match(describeBatch(b, 0), /1 note\b/);
});
