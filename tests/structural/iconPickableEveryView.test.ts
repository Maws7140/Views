import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';

/**
 * The icon and color picker first shipped on native tables only, and then on
 * Collections only. Every DOM view that draws a note icon must make that icon
 * open the picker, and every view must say which properties it reads, so the
 * picker writes where that view will look.
 */
const here = dirname(fileURLToPath(import.meta.url));
const source = (path: string) => readFileSync(join(here, '..', '..', path), 'utf8');

const iconRenderers: Record<string, string> = {
	Collection: 'src/CollectionView.ts',
	Calendar: 'src/CalendarView.ts',
	CMS: 'src/CmsView.ts',
	Search: 'src/SearchView.ts',
	Navigator: 'src/NavigatorView.ts',
	Kanban: 'src/kanban/KanbanRenderer.ts',
	Timeline: 'src/TimelineRenderer.ts',
	'Tree outline': 'src/tree/TreeOutline.ts',
};

for (const [view, path] of Object.entries(iconRenderers)) {
	test(`${view} makes its note icon open the picker`, () => {
		assert.match(source(path), /markIconPickable\(/);
	});
}

const views = ['CollectionView', 'CalendarView', 'CmsView', 'SearchView', 'NavigatorView', 'KanbanView', 'TimelineView', 'TreeView'];
for (const view of views) {
	test(`${view} records its icon and color properties for the picker`, () => {
		assert.match(source(`src/${view}.ts`), /stampIconPickProperties\(/);
	});
}

test('one capture-phase listener opens the picker ahead of view click handlers', () => {
	const actions = source('src/ui/NoteIconActions.ts');
	assert.match(actions, /registerDomEvent\(doc, 'click', pick, \{ capture: true \}\)/);
	assert.match(actions, /registerDomEvent\(doc, 'keydown', pick, \{ capture: true \}\)/);
	assert.match(actions, /stopImmediatePropagation\(\)/);
});

for (const canvas of ['src/tree/TreeCanvas.ts', 'src/tree/MindMapCanvas.ts']) {
	test(`${canvas} routes a click on a note icon to the picker`, () => {
		const text = source(canvas);
		assert.match(text, /part: 'icon'/);
		assert.match(text, /this\.options\.onIconClick\?\.\(path\)/);
	});
}

test('Tree view hands its canvases the picker with its own properties', () => {
	const text = source('src/TreeView.ts');
	assert.match(text, /openPath\(path, \{ icon: appearance\.iconProperty, color: appearance\.iconColorProperty \}\)/);
	assert.equal(text.match(/\bonIconClick,/g)?.length, 2);
});

/**
 * CMS and Search build rows before attaching them. An unconditional
 * `isConnected` bail painted the color backdrop and then gave up, leaving an
 * empty colored square where the icon belongs. Only a wait may abandon it.
 */
test('icon rendering does not abandon a container that is not attached yet', () => {
	const text = source('src/collection/appearance.ts');
	const body = text.slice(text.indexOf('async function renderFirstAvailableIcon'), text.indexOf('function applyIconBackdrop'));
	assert.doesNotMatch(body, /if \(!container\.isConnected\) return;/);
	assert.match(body, /waited = true;\s*\n\s*if \(await renderExternalIcon/);
});
