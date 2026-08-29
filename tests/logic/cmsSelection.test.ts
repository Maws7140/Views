import assert from 'node:assert/strict';
import test from 'node:test';
import {
	clear,
	emptySelection,
	invert,
	partition,
	selectAll,
	selectVisible,
	setRange,
	toggle,
} from '../../src/logic/cmsSelection';

test('toggle adds an unselected path and drops a selected one', () => {
	let selection = emptySelection();
	selection = toggle(selection, 'a.md');
	assert.deepEqual([...selection], ['a.md']);
	selection = toggle(selection, 'a.md');
	assert.deepEqual([...selection], []);
});

test('a path selected, then dropped from the query results, stays selected and is counted as missing', () => {
	let selection = emptySelection();
	selection = toggle(selection, 'gone.md');
	selection = toggle(selection, 'still-here.md');
	// The query no longer returns gone.md, but nothing here removes it.
	const result = partition(selection, ['still-here.md']);
	assert.deepEqual(result.inResults, ['still-here.md']);
	assert.deepEqual(result.missing, ['gone.md']);
	assert.deepEqual([...selection].sort(), ['gone.md', 'still-here.md']);
});

test('one file present in two groups: one checkbox click selects both rows, and unchecking clears both', () => {
	// Selection keys on path, not row key, so a duplicated row is simply the
	// same path appearing twice in the visible order; toggling it once is
	// enough to affect every row that shares it.
	let selection = emptySelection();
	selection = toggle(selection, 'dup.md');
	const visiblePaths = ['dup.md', 'other.md', 'dup.md'];
	const result = partition(selection, visiblePaths);
	assert.deepEqual(result.inResults, ['dup.md']);
	selection = toggle(selection, 'dup.md');
	assert.equal(selection.has('dup.md'), false);
});

test('setRange selects a shift-click range across the flattened visible order, not per-group indices', () => {
	// Two groups of two rows each, flattened: index 0-1 is group A, 2-3 is
	// group B. A range from 1 to 2 spans the boundary.
	const visiblePaths = ['a1.md', 'a2.md', 'b1.md', 'b2.md'];
	let selection = emptySelection();
	selection = setRange(selection, visiblePaths, 1, 2);
	assert.deepEqual([...selection].sort(), ['a2.md', 'b1.md']);
});

test('setRange works in either direction and extends rather than replaces the existing selection', () => {
	const visiblePaths = ['a.md', 'b.md', 'c.md', 'd.md'];
	let selection = emptySelection();
	selection = toggle(selection, 'd.md');
	selection = setRange(selection, visiblePaths, 2, 0);
	assert.deepEqual([...selection].sort(), ['a.md', 'b.md', 'c.md', 'd.md']);
});

test('selectVisible adds the current page without disturbing a selection from elsewhere', () => {
	let selection = emptySelection();
	selection = toggle(selection, 'elsewhere.md');
	selection = selectVisible(selection, ['page1.md', 'page2.md']);
	assert.deepEqual([...selection].sort(), ['elsewhere.md', 'page1.md', 'page2.md']);
});

test('selectAll replaces whatever was selected with exactly the given paths', () => {
	let selection = emptySelection();
	selection = toggle(selection, 'stale.md');
	selection = selectAll(['a.md', 'b.md']);
	assert.deepEqual([...selection].sort(), ['a.md', 'b.md']);
});

test('invert flips only the visible paths, leaving a selected-but-missing path untouched', () => {
	let selection = emptySelection();
	selection = toggle(selection, 'a.md');
	selection = toggle(selection, 'missing.md');
	selection = invert(selection, ['a.md', 'b.md']);
	assert.deepEqual([...selection].sort(), ['b.md', 'missing.md']);
});

test('clear returns an empty selection', () => {
	assert.equal(clear().size, 0);
});
