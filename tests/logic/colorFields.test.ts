import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
	COLOR_LIST_OPTIONS,
	colorListEditPlan,
	editColorList,
	isColorPropertyRow,
	cardColorTarget,
} from '../../src/logic/colorFields';
import { installCssSupportsShim } from '../helpers/cssShim';

installCssSupportsShim();

const here = dirname(fileURLToPath(import.meta.url));
const source = (path: string) => readFileSync(join(here, '..', '..', path), 'utf8');

test('every color list label the form enhancer matches is a real multitext option with that key', () => {
	// The enhancer finds these rows by their visible label. Renaming one in a
	// view definition without updating the map would silently drop the picker.
	const files = ['src/CalendarView.ts', 'src/HeatmapView.ts', 'src/collection/appearance.ts', 'src/CollectionView.ts'];
	const all = files.map(source).join('\n');
	for (const [label, { key }] of Object.entries(COLOR_LIST_OPTIONS)) {
		const at = all.indexOf(`displayName: '${label}'`);
		assert.ok(at >= 0, `${label} is defined`);
		const block = all.slice(Math.max(0, at - 200), at + 200);
		assert.match(block, new RegExp(`key: '${key}'`), `${label} saves to ${key}`);
		assert.match(block, /type: 'multitext'/, `${label} is a multitext option`);
	}
});

test('color-named properties get a swatch when empty or a color', () => {
	assert.equal(isColorPropertyRow('color', null), true);
	assert.equal(isColorPropertyRow('Card Colour', ''), true);
	assert.equal(isColorPropertyRow('barColor', 'tomato'), true);
	assert.equal(isColorPropertyRow('color', '#ff0000'), true);
});

test('color-named properties holding something else are left alone', () => {
	assert.equal(isColorPropertyRow('color', 'my favourite'), false);
	assert.equal(isColorPropertyRow('colors', ['red']), false);
	assert.equal(isColorPropertyRow('', '#fff'), false);
});

test('any property already holding a hex value gets a swatch, plain words do not', () => {
	assert.equal(isColorPropertyRow('accent', '#2563eb'), true);
	assert.equal(isColorPropertyRow('status', 'red'), false);
	assert.equal(isColorPropertyRow('id', '#todo'), false);
});

test('card color menu writes to the note property and turns frontmatter colors on when needed', () => {
	assert.deepEqual(cardColorTarget({ colorMode: 'property', colorProperty: 'note.color' }), { property: 'note.color', enableMode: null });
	assert.deepEqual(cardColorTarget({ colorMode: 'property-auto', colorProperty: 'note.Tint' }), { property: 'note.Tint', enableMode: null });
	assert.deepEqual(cardColorTarget({ colorMode: 'property', colorProperty: null }), { property: 'note.color', enableMode: null });
	assert.deepEqual(cardColorTarget({ colorMode: 'none', colorProperty: 'note.color' }), { property: 'note.color', enableMode: 'property' });
	assert.deepEqual(cardColorTarget({ colorMode: 'automatic', colorProperty: 'note.color' }), { property: 'note.color', enableMode: 'property-auto' });
	assert.equal(cardColorTarget({ colorMode: 'property', colorProperty: 'file.name' }), null);
	assert.equal(cardColorTarget({ colorMode: 'property', colorProperty: 'formula.c' }), null);
});

test('editing a color list changes, removes or appends one stop and keeps the order', () => {
	const ramp = ['#111111', '#222222', '#333333'];
	assert.deepEqual(editColorList(ramp, 1, 'red'), ['#111111', 'red', '#333333']);
	assert.deepEqual(editColorList(ramp, 0, null), ['#222222', '#333333']);
	assert.deepEqual(editColorList(ramp, -1, 'blue'), [...ramp, 'blue']);
	assert.deepEqual(editColorList(ramp, -1, null), ramp);
	assert.deepEqual(ramp, ['#111111', '#222222', '#333333'], 'input untouched');
});

test('the native edit plan only removes from the changed stop onward', () => {
	assert.deepEqual(colorListEditPlan(['a', 'b', 'c'], ['a', 'x', 'c']), { keep: 1, append: ['x', 'c'] });
	assert.deepEqual(colorListEditPlan(['a', 'b'], ['a', 'b', 'c']), { keep: 2, append: ['c'] });
	assert.deepEqual(colorListEditPlan(['a', 'b', 'c'], ['b', 'c']), { keep: 0, append: ['b', 'c'] });
	assert.deepEqual(colorListEditPlan(['a', 'b'], ['a', 'b']), { keep: 2, append: [] });
});
