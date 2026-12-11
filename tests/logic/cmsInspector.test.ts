import assert from 'node:assert/strict';
import test from 'node:test';
import { cmsValueSeed, inspectProperties, type CmsInspectorRow } from '../../src/logic/cmsInspector';
import type { BasesPropertyId } from 'obsidian';

/** A bare key is shorthand for a note property, matching how the property
 * ids used in assertions below are always fully qualified. */
function row(path: string, values: Record<string, unknown>): CmsInspectorRow {
	const map = new Map<BasesPropertyId, unknown>();
	for (const [key, value] of Object.entries(values)) {
		const id = /^(?:note|file|formula)\./.test(key) ? key : `note.${key}`;
		map.set(id as BasesPropertyId, value);
	}
	return { path, values: map, frontmatter: new Map() };
}

test('buckets distinct values with counts, most common first', () => {
	const rows = [
		row('a.md', { status: 'Draft' }),
		row('b.md', { status: 'Draft' }),
		row('c.md', { status: 'Published' }),
	];
	const [inspection] = inspectProperties(rows, ['note.status' as BasesPropertyId]);
	assert.deepEqual(inspection.values.map((v) => [v.display, v.count]), [['Draft', 2], ['Published', 1]]);
	assert.equal(inspection.missing, 0);
	assert.equal(inspection.mixed, true);
});

test('an absent or blank value counts as missing, not as its own bucket', () => {
	const rows = [
		row('a.md', { status: 'Draft' }),
		row('b.md', { status: '' }),
		row('c.md', {}),
	];
	const [inspection] = inspectProperties(rows, ['note.status' as BasesPropertyId]);
	assert.equal(inspection.missing, 2);
	assert.deepEqual(inspection.values.map((v) => v.display), ['Draft']);
	assert.equal(inspection.mixed, false);
});

test('a list property buckets each distinct item, deduplicated within one row', () => {
	const rows = [
		row('a.md', { tags: ['blue', 'blue', 'red'] }),
		row('b.md', { tags: ['blue'] }),
	];
	const [inspection] = inspectProperties(rows, ['note.tags' as BasesPropertyId]);
	const byDisplay = Object.fromEntries(inspection.values.map((v) => [v.display, v.count]));
	assert.deepEqual(byDisplay, { blue: 2, red: 1 });
});

test('a boolean value displays as Yes/No but seeds independently of its display text', () => {
	const rows = [row('a.md', { done: true }), row('b.md', { done: false })];
	const [inspection] = inspectProperties(rows, ['note.done' as BasesPropertyId]);
	assert.deepEqual(inspection.values.map((v) => v.display).sort(), ['No', 'Yes']);
});

test('file.* and formula.* properties are inspected but marked unwritable', () => {
	const rows = [row('a.md', { 'file.name': 'a' })];
	const [inspection] = inspectProperties(rows, ['file.name' as BasesPropertyId]);
	assert.equal(inspection.writable, false);
});

test('note.* properties are writable', () => {
	const rows = [row('a.md', { status: 'Draft' })];
	const [inspection] = inspectProperties(rows, ['note.status' as BasesPropertyId]);
	assert.equal(inspection.writable, true);
});

test('cmsValueSeed treats a number and its string form as the same identity concern as the string itself', () => {
	assert.equal(cmsValueSeed(3), '3');
	assert.equal(cmsValueSeed('3'), '3');
});

test('raw frontmatter values preserve their types and a selected note outside current results counts as missing', () => {
	const rows = [
		row('raw.md', { priority: 3, done: false, tags: ['red', 'blue'] }),
		row('selected-outside-current-results.md', {}),
	];
	const [priority, done, tags] = inspectProperties(rows, [
		'note.priority' as BasesPropertyId,
		'note.done' as BasesPropertyId,
		'note.tags' as BasesPropertyId,
	]);
	assert.equal(priority.values[0]?.value, 3);
	assert.equal(done.values[0]?.value, false);
	assert.deepEqual(tags.values.map((value) => value.value).sort(), ['blue', 'red']);
	assert.equal(priority.missing, 1);
	assert.equal(done.missing, 1);
	assert.equal(tags.missing, 1);
});
