import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';

/**
 * Both files import 'obsidian' as a value, so neither can be loaded headless.
 * Read as source text instead, the approach `graphViewOptionKeysStable` and
 * `pureModulesImportObsidianAsTypeOnly` already take.
 *
 * The bug being pinned: the horizontal tab strip kept its own table of view
 * type to icon, nobody remembered to add a view to it, and six of the eight
 * views this plugin registers drew the generic Bases panel glyph on their tab
 * while showing their real icon everywhere else. The fix was to delete that
 * half of the table and read `VIEW_DEFINITIONS`, the same record Obsidian is
 * handed at registration. What matters is that there is one list, so a ninth
 * view is drawn correctly without anyone having to know the strip exists.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const definitions = readFileSync(join(root, 'src', 'views', 'definitions.ts'), 'utf8');
const reader = readFileSync(join(root, 'src', 'base-tabs', 'BaseViewModelReader.ts'), 'utf8');

/** `type: TreeViewType,` through `icon: 'lucide-list-tree',` for every entry. */
function declaredViews(): Array<{ type: string; icon: string }> {
	const views: Array<{ type: string; icon: string }> = [];
	const pattern = /^\t\ttype: (?<type>\w+),$[\s\S]*?^\t\ticon: '(?<icon>[^']+)',$/gm;
	for (const match of definitions.matchAll(pattern)) {
		views.push({ type: match.groups?.type ?? '', icon: match.groups?.icon ?? '' });
	}
	return views;
}

test('every registered view declares its own icon in one place', () => {
	const views = declaredViews();
	const registered = definitions.match(/^\t\ttype: \w+,$/gm) ?? [];
	assert.equal(views.length, registered.length, 'a view entry is missing its icon');
	assert.ok(views.length >= 8, `expected every view to be declared, found ${views.length}`);
	for (const view of views) {
		assert.notEqual(view.icon, 'panels-top-left', `${view.type} declares the fallback icon as its own`);
	}
	const types = views.map((view) => view.type);
	assert.equal(new Set(types).size, types.length, 'two view definitions share a type constant');
});

test('the tab strip reads those definitions instead of keeping a second table', () => {
	assert.ok(
		reader.includes('viewDefinitionsByType()'),
		'BaseViewModelReader no longer resolves icons through the view definitions',
	);
	for (const { type } of declaredViews()) {
		// The constants themselves may not appear: the strip has a `.base`
		// file's type string, and looks it up. Their *values* must not be
		// hardcoded here either, which is what a re-added table would look like.
		assert.ok(!reader.includes(`'${type}'`), `${type} is hardcoded in the tab strip again`);
	}
	assert.ok(
		!/views-\w+'\s*:/.test(reader),
		'the tab strip has grown its own table of this plugin\'s view types again',
	);
});

test('legacy view ids resolve through the migration table, not a copy of it', () => {
	assert.ok(
		reader.includes('LEGACY_VIEW_TYPE_IDS'),
		'legacy .base files are no longer resolved through the migration\'s own table',
	);
	assert.ok(
		!reader.includes('more-bases-'),
		'the tab strip carries its own copy of the legacy id list again',
	);
});
