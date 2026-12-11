import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateChart, chartDomain, chartNumber } from '../../src/charts/chartModel';

test('chart numbers preserve zero and signed scientific numbers, reject empty and boolean wrappers', () => {
	for (const value of [null, undefined, '', ' ', true, false, 'true', 'null', 'NaN', Infinity, '1,000', '3px']) assert.equal(chartNumber(value), null);
	assert.equal(chartNumber({ toString: () => '0' }), 0);
	assert.equal(chartNumber('-2.5e2'), -250);
});
const samples = [
	{ label: 'A', value: 0, path: 'zero.md' },
	{ label: 'A', value: 6, path: 'six.md' },
	{ label: 'A', value: null, path: 'missing.md' },
	{ label: 'B', value: -2, path: 'negative.md' },
];
test('chart calculations exclude missing measurements rather than averaging them as zero', () => {
	assert.deepEqual(aggregateChart(samples, 'average').map(b => b.value), [3, -2]);
	assert.deepEqual(aggregateChart(samples, 'sum').map(b => b.value), [6, -2]);
	assert.deepEqual(aggregateChart(samples, 'min').map(b => b.value), [0, -2]);
	assert.deepEqual(aggregateChart(samples, 'max').map(b => b.value), [6, -2]);
	assert.deepEqual(aggregateChart(samples, 'count').map(b => b.value), [3, 1]);
});
test('counts and drill-down deduplicate files within a category without merging categories', () => {
	const result = aggregateChart([...samples, samples[0], { ...samples[0], label: 'B' }], 'count');
	assert.equal(result[0].value, 3); assert.equal(result[1].value, 2);
	assert.equal(result[0].paths.length, result[0].value);
});
test('chart domain always includes zero and handles empty/zero data', () => {
	assert.deepEqual(chartDomain([]), [0, 1]);
	assert.deepEqual(chartDomain(aggregateChart(samples, 'sum')), [-2, 6]);
	assert.deepEqual(chartDomain([{ label: 'zero', value: 0, paths: [] }]), [0, 1]);
});
test('empty categories have a label and overflowing sums cannot reach SVG geometry', () => {
	assert.equal(aggregateChart([{ label: '', value: 1, path: 'a' }], 'sum')[0].label, 'No value');
	assert.deepEqual(aggregateChart([{ label: 'A', value: 1e308, path: 'a' }, { label: 'A', value: 1e308, path: 'b' }], 'sum'), []);
});
