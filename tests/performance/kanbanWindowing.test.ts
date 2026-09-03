import assert from 'node:assert/strict';
import test from 'node:test';
import {
	calculateKanbanCardWindow,
	calculateKanbanColumnWindow,
	insertionIndexForVisibleCards,
	normalizeDraggedInsertionIndex,
	reconcileKeyedWindow,
} from '../../src/kanban/windowing';

test('Kanban column window stays bounded and overscans one column', () => {
	assert.deepEqual(calculateKanbanColumnWindow(100, 0, 620, 308), { start: 0, end: 4 });
	assert.deepEqual(calculateKanbanColumnWindow(100, 3080, 620, 308), { start: 9, end: 14 });
});

test('Kanban card window omits offscreen lanes and bounds visible cards', () => {
	assert.deepEqual(calculateKanbanCardWindow(1000, 2000, 120000, 0, 800, 120), { start: 0, end: 0 });
	assert.deepEqual(calculateKanbanCardWindow(1000, 100, 120000, 6100, 600, 120), { start: 45, end: 60 });
	assert.deepEqual(calculateKanbanCardWindow(1000, 100, 120000, 121000, 600, 120), { start: 1000, end: 1000 });
});

test('Kanban card window does not mount a lane that only touches a viewport edge', () => {
	assert.deepEqual(calculateKanbanCardWindow(20, 800, 2400, 0, 800, 120), { start: 0, end: 0 });
	assert.deepEqual(calculateKanbanCardWindow(20, 0, 800, 800, 800, 120), { start: 20, end: 20 });
});

test('card insertion preserves full-list indexes across a virtual window', () => {
	const visible = [
		{ index: 40, midpoint: 100 },
		{ index: 41, midpoint: 220 },
		{ index: 42, midpoint: 340 },
	];
	assert.equal(insertionIndexForVisibleCards(visible, 150, 0), 41);
	assert.equal(insertionIndexForVisibleCards(visible, 400, 0), 43);
	assert.equal(insertionIndexForVisibleCards([], 150, 57), 57);
});

test('same-cell reorder normalizes the index after removing the dragged card', () => {
	assert.equal(normalizeDraggedInsertionIndex(8, 3), 7);
	assert.equal(normalizeDraggedInsertionIndex(2, 3), 2);
	assert.equal(normalizeDraggedInsertionIndex(8, null), 8);
});

test('keyed window reconciliation retains overlap and removes only departed keys', () => {
	assert.deepEqual(reconcileKeyedWindow(['a', 'b', 'c'], ['b', 'c', 'd']), {
		retained: ['b', 'c'],
		added: ['d'],
		removed: ['a'],
	});
});
