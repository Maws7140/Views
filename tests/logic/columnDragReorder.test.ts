import assert from 'node:assert/strict';
import test from 'node:test';

/**
 * Pure test for the column reordering algorithm used by both CmsView and SearchView.
 */
function reorderPropertyColumns(
	displayColumns: string[],
	fullOrder: string[],
	fromIndex: number,
	toBoundary: number,
): string[] {
	const moved = [...displayColumns];
	const [column] = moved.splice(fromIndex, 1);
	if (!column) return fullOrder;
	moved.splice(toBoundary > fromIndex ? toBoundary - 1 : toBoundary, 0, column);

	const displayed = new Set(displayColumns);
	let cursor = 0;
	return fullOrder.map((property) => {
		if (!displayed.has(property)) return property;
		const replacement = moved[cursor];
		cursor += 1;
		return replacement ?? property;
	});
}

function reorderContentColumns(
	contentColumns: string[],
	fromIndex: number,
	toBoundary: number,
): string[] {
	const moved = [...contentColumns];
	const [col] = moved.splice(fromIndex, 1);
	if (!col) return contentColumns;
	moved.splice(toBoundary > fromIndex ? toBoundary - 1 : toBoundary, 0, col);
	return moved;
}

test('CMS / Search: moving a property column forward shifts intermediate columns left', () => {
	const display = ['status', 'priority', 'due', 'assignee'];
	const fullOrder = ['file.name', 'status', 'priority', 'due', 'assignee', 'tags'];
	
	// Drag 'status' (index 0) to boundary 3 (between 'due' and 'assignee')
	const result = reorderPropertyColumns(display, fullOrder, 0, 3);
	
	assert.deepEqual(result, [
		'file.name',
		'priority',
		'due',
		'status',
		'assignee',
		'tags',
	]);
});

test('CMS / Search: moving a property column backward shifts intermediate columns right', () => {
	const display = ['status', 'priority', 'due', 'assignee'];
	const fullOrder = ['file.name', 'status', 'priority', 'due', 'assignee'];
	
	// Drag 'due' (index 2) to boundary 0 (before 'status')
	const result = reorderPropertyColumns(display, fullOrder, 2, 0);
	
	assert.deepEqual(result, [
		'file.name',
		'due',
		'status',
		'priority',
		'assignee',
	]);
});

test('CMS / Search: dragging to the end-of-table boundary appends to the last position', () => {
	const display = ['status', 'priority', 'due'];
	const fullOrder = ['file.name', 'status', 'priority', 'due'];
	
	// Drag 'status' (index 0) to end boundary 3 (after 'due')
	const result = reorderPropertyColumns(display, fullOrder, 0, 3);
	
	assert.deepEqual(result, [
		'file.name',
		'priority',
		'due',
		'status',
	]);
});

test('Search View: content columns reorder within contentColumns setting list', () => {
	const contentCols = ['heading:Summary', 'block:ActionItems', 'frontmatter:tags'];
	
	// Drag 'heading:Summary' (index 0) to boundary 2 (after 'block:ActionItems')
	const result = reorderContentColumns(contentCols, 0, 2);
	
	assert.deepEqual(result, [
		'block:ActionItems',
		'heading:Summary',
		'frontmatter:tags',
	]);
});

test('Search View: nearest boundary calculation snaps to closest column grip', () => {
	const boundaryLeftsPx = [0, 150, 320, 500]; // 4 boundaries for 3 columns
	
	function boundaryForX(x: number): number {
		let best = 0;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (let i = 0; i < boundaryLeftsPx.length; i += 1) {
			const distance = Math.abs(boundaryLeftsPx[i] - x);
			if (distance >= bestDistance) continue;
			bestDistance = distance;
			best = i;
		}
		return best;
	}
	
	assert.equal(boundaryForX(10), 0);
	assert.equal(boundaryForX(140), 1);
	assert.equal(boundaryForX(250), 2);
	assert.equal(boundaryForX(480), 3);
});
