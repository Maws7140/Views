import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
const require = createRequire(import.meta.url);
const { transformSync } = require('esbuild');
const source = readFileSync('src/table-colors/TableColorEnhancer.ts', 'utf8')
	.replace(/^import\s+[\s\S]*?from\s+'[^']+';\r?\n/gm, '');
function prototype() {
	const module = { exports: {} as any };
	runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code,
		{ module, exports: module.exports, Component: class {}, RenderScheduler: class {} });
	return module.exports.TableColorEnhancer.prototype;
}
test('native text editor is the chip target even with a sibling palette button', () => {
	const editor = { matches: () => true };
	const container = { querySelector: () => editor };
	assert.equal(prototype().valueChipTarget.call({}, container), editor);
});
test('note text coloring keeps the native editor and clears old container decoration', () => {
	const editor = { hasClass: () => false };
	const container = { querySelector: () => editor, querySelectorAll: () => [], hasClass: () => true };
	const property = { dataset: { propertyKey: 'priority' }, querySelector: () => container };
	const cleared: unknown[] = [], painted: unknown[] = [];
	const state = { normalizePropertyId: (v: string) => v, bindNotePropertyMenu() {},
		isColumnEnabled: () => true, notePropertySourceValue: () => 'high',
		clearElement: (e: unknown) => cleared.push(e), applyCellColor: (e: unknown) => { painted.push(e); return true; } };
	prototype().decorateNoteProperty.call(state, property, {}, []);
	assert.deepEqual(cleared, [container]); assert.deepEqual(painted, [editor]);
});
test('scalar CSS uses metadata line geometry rather than tag geometry', () => {
	const css = readFileSync('styles.css', 'utf8');
	const rule = css.slice(css.indexOf('.views-property-pill:not(.tag):not(.multi-select-pill)'));
	const body = rule.slice(0, rule.indexOf('}'));
	assert.match(body, /line-height: var\(--line-height-tight\)/);
	assert.match(body, /border: 0/);
	assert.doesNotMatch(body, /border-radius: var\(--tag-radius\)/);
	assert.match(css, /metadata-input-longtext\.views-property-pill[\s\S]*?white-space: pre-wrap/);
});
