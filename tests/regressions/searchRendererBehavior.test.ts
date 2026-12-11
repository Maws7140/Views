import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

// Execute production methods, not regex assertions or copied algorithms.
// This isolates DOM-independent transitions; it is NOT a browser benchmark.
const require = createRequire(import.meta.url);
const { transformSync } = require('esbuild');
const source = readFileSync('src/search/SearchRenderer.ts', 'utf8').replace(/^import .*;\r?\n/gm, '');
function prototype(window: object = {}) {
	const module = { exports: {} as any };
	const obsidianMock = { setIcon() {} };
	const customRequire = (id: string) => (id === 'obsidian' ? obsidianMock : require(id));
	runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code,
		{ module, exports: module.exports, window, require: customRequire });
	return module.exports.SearchRenderer.prototype;
}

test('index completion invalidates the old filtered subset before searching again', () => {
	const p = prototype();
	const state = { query: 'new match', lastQuery: 'new match', lastFilteredGroups: [{}],
		renderResults() { assert.equal(this.lastQuery, ''); assert.equal(this.lastFilteredGroups.length, 0); } };
	p.refreshFilterAfterIndex.call(state);
});

test('turning a pooled row into a heading discards its old row DOM state', () => {
	const p = prototype();
	const element = { empty() {}, removeAttribute() {}, classList: { toggle() {} } };
	const state = { rowDomStates: new WeakMap([[element, { key: 'previous-file' }]]) };
	p.populateVirtualElement.call(state, element, { kind: 'heading', text: 'Group', continued: false });
	assert.equal(state.rowDomStates.has(element), false);
});

test('virtual column measurement keeps fixed widths and never reads intrinsic parent tracks', () => {
	let frame: () => void;
	let applied = 0;
	const p = prototype({ requestAnimationFrame(cb: () => void) { frame = cb; return 1; },
		getComputedStyle() { assert.fail('absolute rows cannot intrinsically size the parent'); } });
	const state = { measureFrame: null, rootEl: { isConnected: true, addClass() {} }, visible: [{}],
		virtualItems: [{}], refreshLayoutMetrics() {}, model: { columnSignature: 'fixed' },
		resultsEl: { clientWidth: 800 }, recomputeColumnWidths() {}, applyColumnLayout() { applied++; },
		scheduleVirtualWindow() {} };
	p.measureAndFreezeColumns.call(state);
	frame!();
	assert.equal(applied, 1);
});

test('a query change resets the result viewport before virtual rows are chosen', () => {
	const p = prototype();
	const state = { selected: 9, selectedKey: 'old-row', page: 3, anchorIndex: 600,
		resultsEl: { scrollTop: 412 } };
	p.resetForQueryChange.call(state);
	assert.deepEqual(state, { selected: 0, selectedKey: null, page: 0, anchorIndex: 0,
		resultsEl: { scrollTop: 0 } });
});
