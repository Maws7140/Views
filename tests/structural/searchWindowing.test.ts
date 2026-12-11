import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const renderer = readFileSync('src/search/SearchRenderer.ts', 'utf8');
const styles = readFileSync('styles.css', 'utf8');

test('large Search results always use the bounded renderer', () => {
	assert.match(readFileSync('src/SearchView.ts', 'utf8'), /windowed:\s*true/);
	assert.match(renderer, /model\.windowed && items\.length >= LARGE_RESULT_THRESHOLD/);
	assert.match(renderer, /else if \(items\.length >= LARGE_RESULT_THRESHOLD\)/);
});

test('Search windowing uses exact offset geometry, keyed reuse and a stable canvas', () => {
	assert.match(renderer, /calculateOffsetVirtualWindow/);
	assert.match(renderer, /rebuildVirtualOffsets/);
	assert.match(renderer, /reconcileVirtualKeys/);
	assert.match(renderer, /VIRTUAL_POOL_LIMIT/);
	assert.match(renderer, /virtualPool/);
	assert.match(renderer, /private readonly virtualCanvasEl/);
	assert.match(renderer, /virtualCanvasEl\.style\.height/);
	assert.match(renderer, /element\.style\.top/);
	assert.match(styles, /\.views-ray-virtual-canvas \{\s*position: relative;/);
	assert.match(styles, /\.views-ray\.is-windowed \.views-ray-row \{[\s\S]*?position: absolute;/);
	assert.doesNotMatch(renderer, /VirtualSpacer|virtualBeforeEl|virtualAfterEl/);
	assert.match(renderer, /if \(cursor === element\) cursor = cursor\.nextSibling/);
	assert.match(renderer, /visiblePropertyColumnIndexes/);
	assert.match(renderer, /rowDomStates/);
	assert.match(renderer, /cells: Map<number, HTMLElement>/);
	assert.match(renderer, /mountedCells/);
});

test('Search data projection is persistent, incremental and mounted-only', () => {
	const view = readFileSync('src/SearchView.ts', 'utf8');
	assert.match(view, /entryRecords = new Map<string, SearchEntryRecord>/);
	assert.match(view, /searchTextCache = new Map<string, SearchTextCacheEntry>/);
	assert.match(view, /window\.setTimeout\(step, 0\)/);
	assert.match(view, /cached\.mtime === entry\.file\.stat\.mtime/);
	assert.match(view, /renderPropertyCell/);
	assert.doesNotMatch(view, /private buildRow/);
	assert.match(view, /reportPerformance\('search model'/);
	assert.match(view, /reportPerformance\('search index'/);
});

test('Search windowed path keeps keyboard selection and content resolution scoped to mounted rows', () => {
	assert.match(renderer, /this\.renderVirtualWindow\(\);/);
	assert.match(renderer, /this\.rowEls\.set\(item\.row\.key, element\)/);
	assert.match(renderer, /this\.notifyVisibleRows\(\);/);
	assert.match(renderer, /if \(this\.virtualItems\.length\)/);
});

test('Search windowed rows constrain shared tracks without clipping the subgrid', () => {
	assert.match(renderer, /rootEl\.removeClass\('is-windowed'\)/);
	assert.match(renderer, /model\.windowed && items\.length >= LARGE_RESULT_THRESHOLD[\s\S]*?rootEl\.addClass\('is-windowed'\)/);
	assert.match(styles, /\.views-ray\.is-windowed \.views-ray-row,\s*\.views-ray\.is-windowed \.views-ray-header \{\s*min-width: 0;\s*\}/);
	assert.doesNotMatch(styles, /\.views-ray\.is-windowed \.views-ray-row,[\s\S]{0,220}max-width:/);
	assert.match(renderer, /rowEl\.style\.gridTemplateColumns = template/);
});

test('Search column drop indicator cannot create a blank grid row', () => {
	assert.match(styles, /\.views-ray-drop-indicator \{[\s\S]*?position: absolute;/);
	assert.match(styles, /\.views-ray-drop-indicator\.is-visible \{[\s\S]*?opacity: 1;/);
});

test('Search table windowing has an explicit height contract and no experimental user gate', () => {
	assert.match(styles, /height: var\(--views-ray-virtual-row-height, 44px\)/);
	assert.match(renderer, /refreshRows\(paths: readonly string\[\]\)/);
	assert.doesNotMatch(readFileSync('src/settings/settings.ts', 'utf8'), /searchWindowingEnabled/);
	assert.doesNotMatch(readFileSync('src/settings/PluginSettingsTab.ts', 'utf8'), /Window large Search results/);
});

test('Search subgrid rows are never isolated by layout containment', () => {
	assert.doesNotMatch(styles, /(?:^|})[^{}]*\.views-ray-row[^{}]*\{[^}]*\bcontain:/);
	assert.doesNotMatch(styles, /(?:^|})[^{}]*\.views-ray-row[^{}]*\{[^}]*\bcontent-visibility:/);
});
