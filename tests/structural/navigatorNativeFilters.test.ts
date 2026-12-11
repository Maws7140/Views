import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('List+ sections use the runtime Bases filter builder and parsed filter evaluator', () => {
	const editor = readFileSync('src/navigator/SectionEditor.ts', 'utf8');
	const view = readFileSync('src/NavigatorView.ts', 'utf8');
	assert.match(editor, /filterMenu\?\.viewFilterBuilder\?\.constructor/);
	assert.match(editor, /builder\.updateQuery/);
	assert.match(view, /query\.setViewFilters\(runtime\.viewName, section\.filters\)/);
	assert.match(view, /filter\?\.test\(entry\)/);
});

test('List+ sections expose ordered property sorts without replacing outer Base filtering', () => {
	const editor = readFileSync('src/navigator/SectionEditor.ts', 'utf8');
	const view = readFileSync('src/NavigatorView.ts', 'utf8');
	assert.match(editor, /text: 'Sort by'/);
	assert.match(editor, /setButtonText\('Add sort'\)/);
	assert.match(view, /(?:const|let) entries = \(this\.data\?\.data \?\? \[\]\)\.filter\(matches\)/);
});

test('List+ applies each section limit after its filters and sorts', () => {
	const editor = readFileSync('src/navigator/SectionEditor.ts', 'utf8');
	const view = readFileSync('src/NavigatorView.ts', 'utf8');
	assert.match(editor, /setName\('Result limit'\)/);
	assert.match(view, /this\.sortSection\(entries, section\);\s*entries = applySectionLimit\(entries, section\.limit\)/);
});
