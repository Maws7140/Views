import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_TABLE_ICONS, normalizeIconProperty, normalizeTableIcons } from '../../src/logic/tableIcons';
import { migrateSettings } from '../../src/settings/settings';

test('native table icons default on and preserve the shared note.icon convention', () => {
	assert.deepEqual(normalizeTableIcons(undefined), DEFAULT_TABLE_ICONS);
	assert.equal(normalizeIconProperty(' note.Symbol '), 'Symbol');
	assert.equal(normalizeIconProperty('Custom icon'), 'Custom icon');
});

test('invalid icon settings are normalized without allowing read-only metadata writes', () => {
	for (const property of ['', 'file.name', 'formula.name', '__proto__', 'constructor', 'position', 'bad\nkey']) {
		assert.equal(normalizeIconProperty(property), 'icon');
	}
	assert.deepEqual(normalizeTableIcons({ enabled: 'false', property: null, folderSource: 'cloud', folderRules: ['Notes=book', 3], inheritFolders: 0 }), {
		...DEFAULT_TABLE_ICONS, folderRules: ['Notes=book'],
	});
});

test('table icon settings preserve explicit opt-out, rules and non-inherited folders', () => {
	assert.deepEqual(normalizeTableIcons({ enabled: false, property: 'note.Symbol', folderSource: 'rules', folderRules: ['Notes=book'], inheritFolders: false }), {
		enabled: false, property: 'Symbol', colorProperty: 'iconColor', folderSource: 'rules', folderRules: ['Notes=book'], inheritFolders: false,
	});
});

test('migration adds isolated table icon settings, preserves unrelated data and is idempotent', () => {
	const first = migrateSettings({ defaultStartProp: 'note.date', nativeViewIcons: true });
	assert.equal(first.settings.defaultStartProp, 'note.date');
	assert.deepEqual(first.settings.tableIcons, DEFAULT_TABLE_ICONS);
	assert.equal('nativeViewIcons' in first.settings, false);
	assert.equal(migrateSettings(first.settings).changed, false);
	first.settings.tableIcons.folderRules.push('Notes=book');
	assert.deepEqual(migrateSettings({}).settings.tableIcons.folderRules, []);
});
