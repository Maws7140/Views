import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { runInNewContext, constants } from 'node:vm';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { buildSync } = require('esbuild');
const built = buildSync({ stdin: { contents: "export * from './src/cms/workflows/service'; export * from './src/cms/workflows/desktop'; export { TFile, FileSystemAdapter, Platform } from 'obsidian';", resolveDir: process.cwd(), loader: 'ts' },
	bundle: true, write: false, platform: 'node', format: 'cjs', alias: { obsidian: resolve('tests/fixtures/cmsObsidianMock.ts') } }).outputFiles[0].text;
function fixture(initial = { 'Notes/A.md': 'before', 'Notes/B.md': 'second' }) {
	const module = { exports: {} as any }; runInNewContext(built, { module, exports: module.exports, require, setTimeout, clearTimeout, AbortController }, { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
	const { TFile, CmsWorkflowService, commandArguments } = module.exports;
	const files = new Map<string, any>(Object.keys(initial).map(path => [path, new TFile(path)]));
	const contents = new Map<string, string>(Object.entries(initial));
	const storage = new Map<string, string>();
	const app = {
		vault: {
			adapter: { exists: async (p: string) => storage.has(p), read: async (p: string) => storage.get(p), write: async (p: string, text: string) => { storage.set(p, text); } },
			getAbstractFileByPath: (p: string) => files.get(p), getAllLoadedFiles: () => [...files.values()],
			read: async (f: any) => contents.get(f.path),
			process: async (f: any, callback: (s: string) => string) => { contents.set(f.path, callback(contents.get(f.path)!)); },
			create: async (p: string, text: string) => { if (files.has(p)) throw new Error('exists'); files.set(p, new TFile(p)); contents.set(p, text); },
			createFolder: async (p: string) => { files.set(p, { path: p }); },
		},
		fileManager: {
			renameFile: async (f: any, path: string) => { const content = contents.get(f.path)!; contents.delete(f.path); files.delete(f.path); f.path = path; files.set(path, f); contents.set(path, content); },
			trashFile: async (f: any) => { files.delete(f.path); contents.delete(f.path); },
		},
		commands: { executeCommandById: (_id: string) => true },
		workspace: { getLeaf: () => ({ openFile: async () => {} }) },
	};
	const service = new CmsWorkflowService(app, 'history.json');
	return { service, contents, files, storage, app, commandArguments, runtime: module.exports };
}
const signal = () => new AbortController().signal;
test('runtime applies content then move, and persistent undo restores both in reverse order', async () => {
	const f = fixture(); const notes = await f.service.snapshots(['Notes/A.md']);
	const plan = f.service.plan(notes, { name: 'Publish', steps: [{ kind: 'append', text: ' after' }, { kind: 'move', folder: 'Published' }] });
	const run = await f.service.apply('Publish', plan, notes, signal(), () => {});
	assert.equal(f.contents.get('Published/A.md'), 'before after'); assert.equal(f.contents.has('Notes/A.md'), false);
	assert.equal(run.undo.length, 2);
	const persisted = await f.service.history(); assert.equal(persisted[0].undo.length, 2);
	await f.service.apply('Undo', { changes: persisted[0].undo, commands: [], selectedPaths: [] }, [], signal(), () => {});
	assert.equal(f.contents.get('Notes/A.md'), 'before'); assert.equal(f.contents.has('Published/A.md'), false);
});
test('runtime rejects stale preview and stops before touching later notes', async () => {
	const f = fixture(); const notes = await f.service.snapshots(['Notes/A.md', 'Notes/B.md']);
	const plan = f.service.plan(notes, { name: 'Edit', steps: [{ kind: 'append', text: '!' }] });
	f.contents.set('Notes/A.md', 'user edit');
	const result = await f.service.apply('Edit', plan, notes, signal(), () => {});
	assert.equal(f.contents.get('Notes/A.md'), 'user edit'); assert.equal(f.contents.get('Notes/B.md'), 'second');
	assert.equal(result.undo.length, 0); assert.match(result.results[0], /changed since preview/);
});
test('runtime duplicate/trash undo works and never overwrites a occupied destination', async () => {
	const f = fixture(); const notes = await f.service.snapshots(['Notes/A.md']);
	const p = f.service.plan(notes, { name: 'Copy', steps: [{ kind: 'duplicate', folder: 'Copies' }] });
	const result = await f.service.apply('Copy', p, notes, signal(), () => {});
	assert.equal(f.contents.get('Copies/A.md'), 'before');
	await f.service.apply('Undo copy', { changes: result.undo, commands: [], selectedPaths: [] }, [], signal(), () => {});
	assert.equal(f.contents.has('Copies/A.md'), false);
	const t = await f.service.apply('Trash', f.service.plan(notes, { name: 'Trash', steps: [{ kind: 'trash' }] }), notes, signal(), () => {});
	await f.app.vault.create('Notes/A.md', 'new file');
	const undo = await f.service.apply('Undo trash', { changes: t.undo, commands: [], selectedPaths: [] }, [], signal(), () => {});
	assert.match(undo.results[0], /Destination exists/); assert.equal(f.contents.get('Notes/A.md'), 'new file');
});
test('runtime cancellation and corrupt history prevent mutations and clear the run lock', async () => {
	const f = fixture(); const notes = await f.service.snapshots(['Notes/A.md']);
	const p = f.service.plan(notes, { name: 'Edit', steps: [{ kind: 'append', text: '!' }] });
	const c = new AbortController(); c.abort();
	await f.service.apply('Edit', p, notes, c.signal, () => {}); assert.equal(f.contents.get('Notes/A.md'), 'before');
	f.storage.set('history.json', '{bad');
	await assert.rejects(() => f.service.apply('Edit', p, notes, signal(), () => {}));
	assert.equal(f.service.busy, false); assert.equal(f.contents.get('Notes/A.md'), 'before');
});
test('desktop argv expansion preserves metacharacters and rejects ambiguous placeholders', () => {
	const { commandArguments } = fixture();
	const paths = ['A & B.md', '$(x).md'];
	assert.deepEqual(Array.from(commandArguments(['add', '--', '{{paths}}'], paths)), ['add', '--', ...paths]);
	assert.throws(() => commandArguments(['prefix{{paths}}'], paths));
	assert.throws(() => commandArguments(['{{path}}'], paths));
	assert.deepEqual(Array.from(commandArguments(['{{path}}'], paths, '$&.md')), ['$&.md']);
});
test('native command gets explicit selected context only during dispatch and never claims completion', async () => {
	const f = fixture(); const notes = await f.service.snapshots(['Notes/A.md']); let called = 0;
	f.app.commands.executeCommandById = id => { called++; assert.equal(id, 'plugin:action'); assert.equal(f.service.getSelectedNotes()[0].path, 'Notes/A.md'); return true; };
	const result = await f.service.apply('Native', f.service.plan(notes, { name: 'Native', steps: [{ kind: 'obsidian-command', id: 'plugin:action' }] }), notes, signal(), () => {});
	assert.equal(called, 1); assert.equal(f.service.getSelectedNotes().length, 0); assert.match(result.results[0], /Dispatched/); assert.equal(result.undo.length, 0);
});
test('desktop adapter runs a harmless Node fixture with literal argv and selection JSON on stdin', async () => {
	const f = fixture(); const { Platform, FileSystemAdapter, runDesktop } = f.runtime;
	Platform.isDesktopApp = true;
	const adapter = Object.assign(new FileSystemAdapter(), f.app.vault.adapter, { getBasePath: () => process.cwd() });
	f.app.vault.adapter = adapter;
	let output = '';
	const notes = [{ path: 'literal & $(name).md', content: 'fixture only' }];
	await runDesktop(f.app, { kind: 'command', executable: process.execPath, args: ['-e', "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>console.log(JSON.stringify({args:process.argv.slice(1),payload:JSON.parse(s)})))", '--', '{{paths}}'], timeout: 5 }, notes, signal(), (text: string) => output += text);
	const actual = JSON.parse(output);
	assert.deepEqual(actual.args, [notes[0].path]); assert.deepEqual(actual.payload.notes, notes); assert.equal(actual.payload.vaultRoot, process.cwd());
});
