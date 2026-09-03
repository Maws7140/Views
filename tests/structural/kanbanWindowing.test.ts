import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const renderer = readFileSync('src/kanban/KanbanRenderer.ts', 'utf8');
const settings = readFileSync('src/settings/settings.ts', 'utf8');
const styles = readFileSync('styles.css', 'utf8');

test('bounded Kanban remains a reversible opt-in renderer', () => {
	assert.match(settings, /kanbanWindowingEnabled:\s*false/);
	assert.match(renderer, /if \(model\.windowed\)/);
	assert.match(renderer, /resetWindowedState\(\)/);
});

test('windowed Kanban has bounded reuse pools and keyed card maps', () => {
	assert.match(renderer, /const CARD_POOL_LIMIT = \d+/);
	assert.match(renderer, /const CELL_POOL_LIMIT = \d+/);
	assert.match(renderer, /cards: Map<string, HTMLElement>/);
	assert.match(renderer, /calculateKanbanColumnWindow/);
	assert.match(renderer, /calculateKanbanCardWindow/);
});

test('Kanban does not couple windowing to Obsidian private drag internals', () => {
	assert.doesNotMatch(renderer, /dragManager|transactionManager|app\.internalPlugins/);
});

test('windowed same-cell drops retain the drag source index after pointerup state clears', () => {
	assert.match(renderer, /resolveCardDropTarget\(event\.clientX, event\.clientY, state\)/);
	assert.match(renderer, /sourceState\?: CardDragState/);
});

test('windowed renderer cleans up legacy observers and global drag state on teardown', () => {
	assert.match(renderer, /this\.revealObserver\.disconnect\(\);/);
	assert.match(renderer, /this\.cancelDrag\(\);/);
	assert.match(renderer, /private detachDragListeners\(\)/);
	assert.match(styles, /\.views-kanban-column-spacer/);
	assert.match(styles, /\.views-kanban-card-spacer/);
});
