import assert from 'node:assert/strict';
import test from 'node:test';
import { applySectionLimit, inSection, readSections, stringList, type NavigatorSection } from '../../src/navigator/navigatorModel';
const section: NavigatorSection = { id: 'work', name: 'Work', source: 'folder', property: '', value: 'Work' };
const entry = (path: string) => ({ file: { path }, value: (property: string) => property === 'note.status' ? ['Open', 'Active'] : [] });

test('navigator folder rules respect directory boundaries and support the vault root', () => {
	assert.equal(inSection(entry('Work/a.md'), section), true);
	assert.equal(inSection(entry('Work/Sub/a.md'), section), true);
	assert.equal(inSection(entry('Workshop/a.md'), section), false);
	assert.equal(inSection(entry('Work.md'), section), false);
	assert.equal(inSection(entry('a.md'), { ...section, value: '/' }), true);
});
test('navigator property matches are exact and support bare note property names and lists', () => {
	const rule = { ...section, source: 'property' as const, property: 'status', value: 'Open' };
	assert.equal(inSection(entry('a.md'), rule), true);
	assert.equal(inSection(entry('a.md'), { ...rule, value: 'Op' }), false);
	assert.equal(inSection(entry('a.md'), { ...rule, property: '' }), false);
});
test('navigator distinguishes no custom config from deliberately empty sections and validates saved data', () => {
	assert.equal(readSections(null), null);
	assert.deepEqual(readSections([]), []);
	assert.deepEqual(readSections([section, section, null, { ...section, id: 'bad', source: 'anything' }]), [section]);
	assert.deepEqual(stringList(['a', 42, 'a', 'b']), ['a', 'b']);
});

test('navigator sections preserve Bases filter trees and ordered multi-column sorts', () => {
	const configured = { id: 'active', name: 'Active', filters: { and: ['note.status == "Active"', { or: ['note.priority == 1'] }] },
		sort: [{ property: 'note.priority', direction: 'DESC' }, { property: 'file.name', direction: 'ASC' }] };
	assert.deepEqual(readSections([configured]), [{ ...configured, source: 'all', property: '', value: '' }]);
	assert.deepEqual(readSections([{ ...configured, sort: [{ property: '', direction: 'SIDEWAYS' }] }])?.[0].sort, []);
});

test('navigator section limits are positive integers and apply after ordering', () => {
	assert.deepEqual(applySectionLimit(['c', 'a', 'b'], 2), ['c', 'a']);
	assert.deepEqual(applySectionLimit(['a', 'b'], undefined), ['a', 'b']);
	assert.deepEqual(readSections([{ id: 'top', name: 'Top', filters: null, sort: [], limit: 3.9 }])?.[0].limit, 3);
	assert.equal(readSections([{ id: 'all', name: 'All', filters: null, sort: [], limit: 0 }])?.[0].limit, undefined);
});
