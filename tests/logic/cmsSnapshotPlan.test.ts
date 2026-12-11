import assert from 'node:assert/strict';
import test from 'node:test';
import { MISSING } from '../../src/logic/cmsChangePlan';
import { buildCombinedFrontmatter, CmsSnapshotPlanner } from '../../src/logic/cmsSnapshotPlan';

const rows = [
	{ path: 'a.md', frontmatter: new Map<string, unknown>([['status', 'Draft'], ['priority', 1], ['unread', true]]) },
	{ path: 'b.md', frontmatter: new Map<string, unknown>([['status', 'Review'], ['priority', 1], ['unread', false]]) },
];

test('combined frontmatter keeps shared values and uses null only as a mixed display placeholder', () => {
	assert.deepEqual(buildCombinedFrontmatter(rows), { status: null, priority: 1, unread: null });
});

test('editing properties then removing unread keeps every earlier native edit', () => {
	const initial = buildCombinedFrontmatter(rows);
	const planner = new CmsSnapshotPlanner(rows, initial);
	planner.acceptSnapshot({ status: 'Published', priority: 1, unread: null });
	planner.acceptSnapshot({ status: 'Published', priority: 2, unread: null });
	const plan = planner.acceptSnapshot({ status: 'Published', priority: 2 });
	for (const path of ['a.md', 'b.md']) {
		assert.equal(plan.changes.find((change) => change.path === path && change.property === 'note.status')?.after, 'Published');
		assert.equal(plan.changes.find((change) => change.path === path && change.property === 'note.priority')?.after, 2);
		assert.equal(plan.changes.find((change) => change.path === path && change.property === 'note.unread')?.after, MISSING);
	}
	assert.equal(plan.changes.length, 6);
});

test('renaming a mixed property carries each note actual value', () => {
	const initial = buildCombinedFrontmatter(rows);
	const planner = new CmsSnapshotPlanner(rows, initial);
	const plan = planner.acceptSnapshot({ status: null, priority: 1, reading: null });
	assert.deepEqual(plan.changes.filter((change) => change.property === 'note.unread').map((change) => change.before), [true, false]);
	assert.deepEqual(plan.changes.filter((change) => change.property === 'note.reading').map((change) => change.after), [true, false]);
});
