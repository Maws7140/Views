import assert from 'node:assert/strict';
import test from 'node:test';
import type { BasesPropertyId } from 'obsidian';
import { CMS_ACTION_IDS, getCmsAction, listCmsActions, type CmsActionContext } from '../../src/cms/actions';
import { MISSING } from '../../src/logic/cmsChangePlan';

const property = 'note.status' as BasesPropertyId;

function context(): CmsActionContext {
	return {
		property,
		value: 'Published',
		targetProperty: 'note.state' as BasesPropertyId,
		rows: [{ path: 'selected-outside-current-results.md', current: 'Draft' }],
		renameRows: [{
			path: 'selected-outside-current-results.md',
			current: 'Draft',
			currentTarget: MISSING,
		}],
		skipped: [],
	};
}

test('CMS property action IDs are stable and registered once', () => {
	assert.deepEqual(listCmsActions().map((action) => action.id), [
		CMS_ACTION_IDS.set,
		CMS_ACTION_IDS.create,
		CMS_ACTION_IDS.remove,
		CMS_ACTION_IDS.clear,
		CMS_ACTION_IDS.rename,
		CMS_ACTION_IDS.listAdd,
		CMS_ACTION_IDS.listRemove,
	]);
	assert.equal(getCmsAction(CMS_ACTION_IDS.set).label, 'Set property');
});

test('CMS property actions report availability from their context', () => {
	const action = getCmsAction(CMS_ACTION_IDS.set);
	assert.equal(action.isAvailable(context()), true);
	assert.equal(action.isAvailable({ ...context(), property: 'file.name' as BasesPropertyId }), false);
});

test('every registered mutating action only creates a ChangePlan', () => {
	for (const action of listCmsActions()) {
		const plan = action.plan(context());
		assert.equal(typeof plan.label, 'string', action.id);
		assert.ok(Array.isArray(plan.changes), action.id);
		assert.ok(Array.isArray(plan.unchanged), action.id);
		assert.ok(Array.isArray(plan.skipped), action.id);
	}
});
