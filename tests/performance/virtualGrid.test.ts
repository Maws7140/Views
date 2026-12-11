import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateColumnWindow, calculateOffsetVirtualWindow, calculateVirtualGridWindow, reconcileVirtualKeys } from '../../src/performance/VirtualGrid';

test('VirtualGrid keeps a large estimated-height dataset bounded with spacers', () => {
	assert.deepEqual(calculateVirtualGridWindow(3000, 4400, 440, 44, 4), {
		start: 96, end: 114, beforePx: 4224, afterPx: 126984,
	});
});

test('VirtualGrid clamps invalid geometry and empty datasets', () => {
	assert.deepEqual(calculateVirtualGridWindow(0, 0, 400, 44), { start: 0, end: 0, beforePx: 0, afterPx: 0 });
	assert.deepEqual(calculateVirtualGridWindow(3, -1, 0, 0, -1), { start: 0, end: 1, beforePx: 0, afterPx: 2 });
});

test('VirtualGrid reconciliation retains overlap and identifies a bounded pool handoff', () => {
	assert.deepEqual(reconcileVirtualKeys(['a', 'b', 'c'], ['b', 'c', 'd']), {
		retained: ['b', 'c'], departed: ['a'], entered: ['d'],
	});
});

test('offset windowing keeps mixed heading and row geometry exact', () => {
	// heading 32, then three 44px table rows
	assert.deepEqual(calculateOffsetVirtualWindow([0, 32, 76, 120, 164], 70, 44, 0), {
		start: 1, end: 3, beforePx: 32, afterPx: 44,
	});
});

test('column windowing keeps only horizontally intersecting tracks plus overscan', () => {
	assert.deepEqual(calculateColumnWindow([180, 180, 180, 180, 180], 220, 8, 0, 400), [0, 1, 2, 3]);
	assert.deepEqual(calculateColumnWindow([180, 180, 180, 180, 180], 220, 8, 800, 400, 0), [3, 4]);
});
