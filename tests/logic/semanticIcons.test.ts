import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultPropertyIcon, emptyIconRegistry, folderAncestors, folderIconCandidates, iconValueKey, isEmptyIconValue, isCellIconRepeat, normalizeFolderIconKey, normalizePropertyIconKey, normalizeTagIconKey, ownIcon, parseIconRegistry, putIcon, setCellIconRepeat, valueIconOverride } from '../../src/logic/semanticIcons';
import { IconProviders } from '../../src/icons/IconProviders';

test('property identity retains source and normalizes only note-property casing', () => {
	assert.equal(normalizePropertyIconKey('Status'), 'note.status');
	assert.equal(normalizePropertyIconKey('note.Status'), 'note.status');
	assert.equal(normalizePropertyIconKey('file.mtime'), 'file.mtime');
	assert.equal(normalizePropertyIconKey('formula.ReadingTime'), 'formula.ReadingTime');
});

test('folder and tag normalization preserve folder case and Unicode tags', () => {
	assert.equal(normalizeFolderIconKey(' /Projects\\Articles/ '), 'Projects/Articles');
	assert.equal(normalizeFolderIconKey('/'), '');
	assert.equal(normalizeTagIconKey(' #Research/Icons '), 'research/icons');
	assert.equal(normalizeTagIconKey('#étude'), 'étude');
});

test('folders include exact assignment even with inheritance disabled', () => {
	const registry = emptyIconRegistry(); registry.inheritFolderIcons = false;
	registry.folders.Articles = 'newspaper';
	assert.deepEqual(folderIconCandidates(registry, 'Articles', () => null), ['newspaper', 'folder-closed']);
});

test('nearest ancestors and root follow exact folder; no guessed folder meanings', () => {
	assert.deepEqual(folderAncestors('Projects/A/B', true), ['Projects/A/B', 'Projects/A', 'Projects', '']);
	assert.deepEqual(folderAncestors('Projects/A/B', false), ['Projects/A/B']);
	assert.deepEqual(folderAncestors('/', true), ['']);
	assert.deepEqual(folderIconCandidates(emptyIconRegistry(), 'Important Money Project', () => null), ['folder-closed']);
});

test('explicit Views tier wins before selected-provider assignments', () => {
	const registry = emptyIconRegistry(); registry.folders.Projects = 'rocket';
	assert.deepEqual(folderIconCandidates(registry, 'Projects/Notes', path => path === 'Projects/Notes' ? 'book' : null), ['rocket', 'book', 'folder-closed']);
});

test('disabling inheritance prevents ancestor rules from leaking into folder identity', () => {
	const registry = emptyIconRegistry(); registry.inheritFolderIcons = false; registry.folders.Projects = 'rocket';
	assert.deepEqual(folderIconCandidates(registry, 'Projects/Notes', path => path === 'Projects' ? 'book' : null), ['folder-closed']);
});

test('none provider never calls another plugin or merges its assignments', () => {
	const registry = emptyIconRegistry(); registry.provider = 'none';
	assert.deepEqual(folderIconCandidates(registry, 'Notes', () => { throw new Error('must not call provider'); }), ['folder-closed']);
});

test('value assignments are scoped by property and distinguish string, number and boolean', () => {
	const registry = emptyIconRegistry(); registry.values['note.status'] = { 's:Done': 'check', 's:true': 'message-circle', 'b:true': 'toggle-right', 'n:1': 'star' };
	assert.equal(valueIconOverride(registry, 'Status', 'Done'), 'check');
	assert.equal(valueIconOverride(registry, 'Project', 'Done'), null);
	assert.equal(valueIconOverride(registry, 'Status', 'true'), 'message-circle');
	assert.equal(valueIconOverride(registry, 'Status', true), 'toggle-right');
	assert.equal(valueIconOverride(registry, 'Status', 1), 'star');
	for (const value of [null, undefined, NaN, Infinity, {}, [], '']) assert.equal(iconValueKey(value), null);
});

test('headers use native semantic types, and formulas do not pretend to be dates', () => {
	assert.equal(defaultPropertyIcon('file.folder'), 'folder-closed');
	assert.equal(defaultPropertyIcon('file.tags'), 'tags');
	assert.equal(defaultPropertyIcon('file.mtime'), 'clock');
	assert.equal(defaultPropertyIcon('note.due', 'lucide-calendar'), 'lucide-calendar');
	assert.equal(defaultPropertyIcon('note.start', 'lucide-clock'), 'lucide-clock');
	assert.equal(defaultPropertyIcon('formula.due', 'lucide-calendar'), 'function-square');
});

test('registry defaults are fresh and no shared map can mutate another instance', () => {
	const a = emptyIconRegistry(), b = emptyIconRegistry(); a.properties['note.status'] = 'flag';
	assert.deepEqual(b.properties, {});
	assert.equal(b.provider, 'notebook-navigator');
});

test('registry parser rejects corruption and future versions rather than losing assignments', () => {
	for (const text of ['broken', 'null', '[]', '{}', '{"version":2}']) assert.throws(() => parseIconRegistry(text));
	const parsed = parseIconRegistry('{"version":1,"properties":{"Status":" flag ","Skip":false},"tags":{"#WORK":"briefcase"},"folders":{"/Articles/":"newspaper"}}');
	assert.deepEqual(parsed.properties, { 'note.status': 'flag' });
	assert.deepEqual(parsed.tags, { work: 'briefcase' });
	assert.deepEqual(parsed.folders, { Articles: 'newspaper' });
});

test('per-column repeat flags parse, normalize and never leak truthy junk', () => {
	const parsed = parseIconRegistry('{"version":1,"cellIcons":{"tags":true,"file.mtime":true,"Status":"yes","Skip":false}}');
	assert.deepEqual(parsed.cellIcons, { 'note.tags': true, 'file.mtime': true });
	const registry = emptyIconRegistry();
	assert.equal(isCellIconRepeat(registry, 'note.status'), false);
	setCellIconRepeat(registry, 'Status', true);
	assert.equal(isCellIconRepeat(registry, 'note.status'), true);
	assert.deepEqual(registry.cellIcons, { 'note.status': true });
	setCellIconRepeat(registry, 'note.status', false);
	assert.deepEqual(registry.cellIcons, {});
	assert.deepEqual(parseIconRegistry(JSON.stringify(registry)).cellIcons, {});
});

test('empty values are recognised so a repeated icon can skip blank cells', () => {
	for (const value of [null, undefined, '', '   ', [], ['  '].slice(0, 0)]) assert.equal(isEmptyIconValue(value), true);
	for (const value of ['draft', '  x ', 0, false, true, ['a'], { a: 1 }]) assert.equal(isEmptyIconValue(value), false);
});

test('prototype-shaped folder/tag names cannot return inherited functions or modify prototypes', () => {
	const map: Record<string, string> = {};
	assert.equal(ownIcon(map, 'constructor'), null);
	putIcon(map, '__proto__', 'folder');
	assert.equal(ownIcon(map, '__proto__'), 'folder');
	assert.equal(Object.getPrototypeOf(map), Object.prototype);
	putIcon(map, '__proto__', null); assert.equal(ownIcon(map, '__proto__'), null);
});

function fakeProviders() {
	const calls: string[] = [];
	const app = { vault: { getAbstractFileByPath: (path: string) => ({ path }) }, plugins: { plugins: {
		'notebook-navigator': { api: { isStorageReady: () => true, metadata: {
			getFolderMeta: () => { calls.push('nn.folder'); return { icon: 'newspaper' }; },
			getTagMeta: (tag: string) => tag === 'work' ? { icon: 'briefcase' } : null,
			getPropertyMeta: (key: string) => key === 'key:status' ? { icon: 'flag' } : key === 'key:status=done' ? { icon: 'check' } : null,
		}, propertyNodes: { buildKey: (key: string) => `key:${key}`, buildValue: (key: string, value: string) => `key:${key}=${value.toLowerCase()}` } } },
		iconic: { settings: { fileIcons: { Articles: { icon: 'folder-heart' } }, tagIcons: { work: { icon: 'building' } }, propertyIcons: { status: { icon: 'flag-triangle-right' } } } },
	} } };
	return { providers: new IconProviders(app as any), calls };
}

test('providers remain separate and use actual assigned values', () => {
	const { providers, calls } = fakeProviders();
	assert.equal(providers.folder('notebook-navigator', 'Articles'), 'newspaper');
	assert.equal(providers.folder('iconic', 'Articles'), 'folder-heart');
	assert.equal(providers.folder('none', 'Articles'), null);
	assert.deepEqual(calls, ['nn.folder']);
	assert.equal(providers.tag('notebook-navigator', 'work'), 'briefcase');
	assert.equal(providers.tag('iconic', 'work'), 'building');
	assert.equal(providers.tag('notebook-navigator', 'unassigned'), null);
});

test('Notebook Navigator property identities use its own key/value API', () => {
	const { providers } = fakeProviders();
	assert.equal(providers.property('notebook-navigator', 'note.status'), 'flag');
	assert.equal(providers.property('notebook-navigator', 'note.status', 'Done'), 'check');
	assert.equal(providers.property('notebook-navigator', 'note.project', 'Done'), null);
	assert.equal(providers.property('iconic', 'note.status'), 'flag-triangle-right');
	assert.equal(providers.property('iconic', 'note.status', 'Done'), null);
});
