import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateVirtualWindow } from '../../src/performance/VirtualWindow';

test('calculateVirtualWindow bounds an empty dataset', () => {
	assert.deepEqual(calculateVirtualWindow(0, 0, 400, 100, 2), { start: 0, end: 0 });
});

test('calculateVirtualWindow applies overscan without exceeding the dataset', () => {
	assert.deepEqual(calculateVirtualWindow(100, 500, 300, 100, 2), { start: 3, end: 10 });
	assert.deepEqual(calculateVirtualWindow(10, 900, 300, 100, 2), { start: 7, end: 10 });
});

test('calculateVirtualWindow tolerates invalid scroll and size inputs', () => {
	assert.deepEqual(calculateVirtualWindow(5, -1, 0, 0, -1), { start: 0, end: 1 });
	assert.deepEqual(calculateVirtualWindow(5, Number.NaN, Number.NaN, Number.NaN, Number.NaN), { start: 0, end: 1 });
	assert.deepEqual(calculateVirtualWindow(5, Number.POSITIVE_INFINITY, 10, 2, 0), { start: 0, end: 5 });
});
