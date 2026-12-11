import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

test('CMS boolean values use a switch while selection remains a checkbox', () => {
	const renderer = readFileSync('src/ui/PropertyValueRenderer.ts', 'utf8');
	const css = readFileSync('styles.css', 'utf8');
	assert.match(renderer, /createSpan\(\{ cls: 'views-property-toggle'/);
	assert.match(css, /\.views-cms-prop\.is-boolean[\s\S]*?input:checked \+ \.views-property-toggle/);
	assert.match(css, /input:focus-visible \+ \.views-property-toggle/);
	assert.doesNotMatch(css, /\.views-cms-checkbox-cell[^}]*views-property-toggle/);
});

test('CMS handles the Obsidian null singleton and only defaults typed checkbox properties', () => {
	const source = readFileSync('src/CmsView.ts', 'utf8');
	assert.match(source, /value instanceof NullValue/);
	assert.match(source, /if \(type !== 'checkbox'\) continue;/);
	assert.match(source, /value = new BooleanValue\(false\)/);
});
