import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const controller = readFileSync(join(root, 'src', 'base-tabs', 'BaseViewTabsController.ts'), 'utf8');
const styles = readFileSync(join(root, 'styles.css'), 'utf8');

test('the per-Base tabs toggle lives in the native Views selector menu', () => {
	assert.match(controller, /scheduleNativeMenuEnhancement/);
	assert.match(controller, /querySelectorAll<HTMLElement>\('\.menu'\)/);
	assert.match(controller, /querySelector<HTMLElement>\('\.bases-toolbar-items'\)/);
	assert.match(controller, /suggestion-group views-tabs-menu-group/);
	assert.match(controller, /insertBefore\(group, actions\)/);
	assert.match(controller, /views-tabs-menu-item/);
	assert.match(controller, /text: 'Horizontal view tabs'/);
	assert.doesNotMatch(controller, /Menu\.forEvent\(event\)/);
	assert.doesNotMatch(controller, /views-tabs-toggle-item/);
	assert.doesNotMatch(styles, /\.views-tabs-toggle(?:\W|$)/);
});
