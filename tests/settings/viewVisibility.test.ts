import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, migrateSettings, SETTINGS_VERSION } from '../../src/settings/settings';

test('all plugin views remain visible by default', () => {
	assert.deepEqual(DEFAULT_SETTINGS.hiddenViewTypes, []);
	assert.equal(DEFAULT_SETTINGS.kanbanWindowingEnabled, false);
});

test('view visibility migration sanitizes and deduplicates hidden ids', () => {
	const { settings, changed } = migrateSettings({
		settingsVersion: SETTINGS_VERSION,
		hiddenViewTypes: [' views-kanban ', 'views-kanban', 3, '', 'views-graph'],
	});
	assert.equal(changed, true);
	assert.deepEqual(settings.hiddenViewTypes, ['views-graph', 'views-kanban']);
});

test('legacy settings gain a visible-by-default hidden-view list', () => {
	const { settings, changed } = migrateSettings({ settingsVersion: SETTINGS_VERSION - 1 });
	assert.equal(changed, true);
	assert.deepEqual(settings.hiddenViewTypes, []);
});

test('Kanban windowing is opt-in and malformed persisted values stay off', () => {
	const { settings, changed } = migrateSettings({
		settingsVersion: SETTINGS_VERSION,
		kanbanWindowingEnabled: 'yes',
	});
	assert.equal(changed, true);
	assert.equal(settings.kanbanWindowingEnabled, false);
});
