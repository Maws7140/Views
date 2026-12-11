import assert from 'node:assert/strict';
import test from 'node:test';
import { planWorkflow, readWorkflow, safeVaultPath, exportNotes, type Workflow } from '../../src/cms/workflows/model';
const notes = [{ path: 'Notes/One.md', content: 'Old content\n' }, { path: 'Notes/Two.md', content: 'Second\n' }];
const plan = (steps: Workflow['steps']) => planWorkflow(notes, { name: 'Test', steps }, notes.map(n => n.path));
test('workflow paths reject traversal, hidden config, absolute paths, and Windows aliases', () => {
	for (const path of ['../outside.md', '/root.md', 'C:\\a.md', '.obsidian/data.json', 'Notes/../A', 'Notes//A', 'Notes/CON.md', 'Notes/file.','Notes/file ']) assert.throws(() => safeVaultPath(path));
	assert.equal(safeVaultPath('Notes\\Hello world.md'), 'Notes/Hello world.md');
});
test('workflow validates unrecognized kinds and command argument types', () => {
	for (const steps of [[{ kind: 'eval' }], [{ kind: 'replace', find: '', text: 'x' }], [{ kind: 'command', executable: 'git', args: 'push' }], [{ kind: 'property', property: '__proto__' }]]) assert.throws(() => readWorkflow({ name: 'x', steps }));
});
test('workflow stages sequential text edits without mutating sources', () => {
	const result = plan([{ kind: 'replace', find: 'Old', text: 'New' }, { kind: 'append', text: 'End' }]);
	assert.equal(result.changes[0].before, 'Old content\n'); assert.equal(result.changes[0].after, 'New content\nEnd');
	assert.equal(notes[0].content, 'Old content\n');
});
test('workflow prepend preserves frontmatter position', () => {
	const source = '---\ntitle: Hi\n---\nBody';
	const result = planWorkflow([{ path: 'a.md', content: source }], { name: 'prepend', steps: [{ kind: 'prepend', text: 'Intro\n' }] }, ['a.md']);
	assert.equal(result.changes[0].after, '---\ntitle: Hi\n---\nIntro\nBody');
});
test('workflow rejects destination collisions, including case-insensitive duplicate rename results', () => {
	assert.throws(() => plan([{ kind: 'rename', pattern: 'Same' }]), /duplicated/);
	assert.throws(() => planWorkflow(notes, { name: 'move', steps: [{ kind: 'move', folder: 'Archive' }] }, ['Archive/one.md', ...notes.map(n => n.path)]), /exists/);
});
test('workflow file operations compose exact before/after and expand rename patterns', () => {
	const result = plan([{ kind: 'append', text: 'Approved' }, { kind: 'rename', pattern: '{index}-{name}' }, { kind: 'move', folder: 'Published' }]);
	assert.equal(result.changes[0].destination, 'Published/1-One.md'); assert.ok(result.changes[0].after?.endsWith('Approved'));
});
test('workflow planner step paths cannot escape selection and allow different edits per note', () => {
	assert.throws(() => plan([{ kind: 'write', paths: ['Secret.md'], text: 'x' }]), /outside/);
	const result = plan([{ kind: 'write', paths: [notes[1].path], text: 'Only second' }]);
	assert.equal(result.changes.length, 1); assert.equal(result.changes[0].path, notes[1].path);
});
test('workflow exports projected contents and scoped post-move paths', () => {
	const result = plan([{ kind: 'move', folder: 'Published' }, { kind: 'export', paths: [notes[1].path], format: 'json', destination: 'Exports/notes.json' }]);
	assert.deepEqual(JSON.parse(result.changes.at(-1)!.after!), [{ path: 'Published/Two.md', content: notes[1].content }]);
});
test('exports escape HTML, neutralize CSV formula injection, and allow path-only output', () => {
	const n = [{ path: '=evil.md', content: '<script>alert(1)</script>' }];
	assert.ok(exportNotes(n, 'html').includes('&lt;script&gt;'));
	assert.ok(exportNotes(n, 'csv').includes('"\'=evil.md"'));
	assert.deepEqual(JSON.parse(exportNotes(n, 'json', false)), [{ path: '=evil.md' }]);
});
test('exports include only requested properties and never evaluate formulas', () => {
	const result = exportNotes(notes, 'json', false, ['status', 'missing'], () => ({ status: 'done', private: 'omit' }));
	assert.deepEqual(JSON.parse(result)[0], { path: notes[0].path, properties: { status: 'done', missing: null } });
	assert.throws(() => readWorkflow({ name: 'x', steps: [{ kind: 'export', format: 'json', destination: 'out.json', fields: ['formula.x'] }] }));
});
test('workflow normalizes Windows folder paths before planning', () => {
	assert.equal(plan([{ kind: 'move', folder: 'Archive\\Old' }]).changes[0].destination, 'Archive/Old/One.md');
});
test('workflow trash rejects edits in the same plan; duplicates preserve originals', () => {
	assert.throws(() => plan([{ kind: 'append', text: 'x' }, { kind: 'trash' }]), /separately/);
	assert.throws(() => plan([{ kind: 'trash' }, { kind: 'append', text: 'x' }]), /final/);
	assert.ok(plan([{ kind: 'duplicate', folder: 'Copies' }]).changes.every(c => c.kind === 'create'));
});
test('external commands are separate from previewable mutations; native commands run once alone', () => {
	assert.throws(() => plan([{ kind: 'append', text: 'x' }, { kind: 'command', executable: 'git', args: ['status'] }]), /separate/);
	assert.throws(() => plan([{ kind: 'obsidian-command', id: 'x', each: true }]), /alone/);
	const result = plan([{ kind: 'command', executable: 'git', args: ['--literal-pathspecs', 'add', '--', '{{paths}}'] }]);
	assert.equal(result.changes.length, 0); assert.equal(result.commands.length, 1); assert.deepEqual(result.selectedPaths, notes.map(n => n.path));
});
