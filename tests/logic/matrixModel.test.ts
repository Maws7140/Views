import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMatrix, matrixAxis, cellKey, matrixValue, moveMatrixNote } from '../../src/matrix/model';

test('Matrix keys distinguish blank, missing, scalar types and delimiter collisions', () => {
	const keys = [null, '', 'No value', true, 'true', 1, '1', ['a', 'b'], 'a, b'].map(v => matrixAxis(v).key);
	assert.equal(new Set(keys).size, keys.length);
	assert.notEqual(cellKey('a|b', 'c'), cellKey('a', 'b|c'));
	assert.equal(matrixAxis({ value: { value: false } }).value, false);
	assert.equal(matrixAxis({ value: [{ value: 'a' }] }).writable, false);
});
const samples = [
	{ path: 'a', row: matrixAxis('R1'), column: matrixAxis('C1'), value: 0 },
	{ path: 'b', row: matrixAxis('R1'), column: matrixAxis('C1'), value: 10 },
	{ path: 'c', row: matrixAxis('R1'), column: matrixAxis('C2'), value: null },
	{ path: 'd', row: matrixAxis('R2'), column: matrixAxis('C2'), value: -3 },
];
test('Matrix retains missing-measurement notes and calculates totals from all measurements', () => {
	const model = buildMatrix([...samples, samples[0]]);
	assert.equal(matrixValue(model.total, 'count'), 4);
	assert.equal(matrixValue(model.total, 'sum'), 7);
	assert.equal(matrixValue(model.total, 'average'), 7 / 3);
	assert.equal(matrixValue(model.total, 'min'), -3);
	assert.equal(matrixValue(model.total, 'max'), 10);
	const missing = model.cells.get(cellKey(matrixAxis('R1').key, matrixAxis('C2').key));
	assert.equal(matrixValue(missing, 'sum'), null);
	assert.equal(matrixValue(missing, 'count'), 1);
	assert.deepEqual(missing?.paths, ['c']);
	assert.equal(matrixValue(undefined, 'count'), 0);
	assert.equal(matrixValue(undefined, 'average'), null);
});
test('Matrix uses sparse cells rather than allocating the Cartesian product', () => {
	const model = buildMatrix(Array.from({ length: 3000 }, (_, i) => ({ path: String(i), row: matrixAxis(i), column: matrixAxis(i), value: i })));
	assert.equal(model.cells.size, 3000); assert.equal(model.rows.length, 3000); assert.equal(model.columns.length, 3000);
	assert.equal(matrixValue(model.total, 'count'), 3000);
});
test('Matrix move validates both axes before writing and detects stale source values', () => {
	const fm = { row: 'R1', col: 'C1', keep: ['original'] };
	assert.throws(() => moveMatrixNote(fm, 'row', 'col', [matrixAxis('R1'), matrixAxis('wrong')], [matrixAxis('R2'), matrixAxis('C2')]), /changed/);
	assert.deepEqual(fm, { row: 'R1', col: 'C1', keep: ['original'] });
	moveMatrixNote(fm, 'row', 'col', [matrixAxis('R1'), matrixAxis('C1')], [matrixAxis('R2'), matrixAxis('C2')]);
	assert.deepEqual(fm, { row: 'R2', col: 'C2', keep: ['original'] });
});
test('Matrix move handles missing destinations and rejects lists, mixed types, and same-axis writes', () => {
	const fm: Record<string, unknown> = { row: true, col: 1 };
	assert.throws(() => moveMatrixNote(fm, 'row', 'col', [matrixAxis(true), matrixAxis(1)], [matrixAxis('yes'), matrixAxis(2)]), /different property types/);
	assert.throws(() => moveMatrixNote(fm, 'row', 'row', [matrixAxis(true), matrixAxis(true)], [matrixAxis(false), matrixAxis(false)]), /different note properties/);
	assert.throws(() => moveMatrixNote(fm, 'row', 'col', [matrixAxis(true), matrixAxis(1)], [matrixAxis([]), matrixAxis(2)]), /read-only/);
	moveMatrixNote(fm, 'row', 'col', [matrixAxis(true), matrixAxis(1)], [matrixAxis(false), matrixAxis(null)]);
	assert.deepEqual(fm, { row: false });
});
