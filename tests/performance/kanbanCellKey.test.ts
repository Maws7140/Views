import assert from 'node:assert/strict';
import test from 'node:test';
import { kanbanCellKey } from '../../src/kanban/cellKey';

test('kanbanCellKey cannot collide when labels contain spaces', () => {
	assert.notEqual(kanbanCellKey('a b', 'c'), kanbanCellKey('a', 'b c'));
});

test('kanbanCellKey is stable across draw and reveal callers', () => {
	assert.equal(kanbanCellKey('column', 'lane'), 'column\u0000lane');
});
