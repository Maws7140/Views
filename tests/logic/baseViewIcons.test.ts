import assert from 'node:assert/strict';
import test from 'node:test';
import { BASE_VIEW_ICON_KEY, findViewConfig, normalizeViewIcon } from '../../src/logic/baseViewIcons';

const identity = { index: 1, name: 'Reading queue', type: 'table' };
const all = { name: 'All items', type: 'table' };
const reading = { name: 'Reading queue', type: 'table' };
const gallery = { name: 'Gallery', type: 'cards' };

test('view icon key is separate from note icon and icon property options', () => {
	assert.equal(BASE_VIEW_ICON_KEY, 'viewsIcon');
});

test('empty and non-string values reset to the view-type default', () => {
	for (const value of [null, undefined, '', '  ', false, [], {}]) assert.equal(normalizeViewIcon(value), null);
});

test('custom view icons preserve Unicode sequences and supported descriptors', () => {
	for (const icon of ['📚', '🧑‍💻', 'lucide-book-open', 'fontawesome-solid:newspaper']) assert.equal(normalizeViewIcon(` ${icon} `), icon);
});

test('indexed view must match both name and type', () => {
	assert.equal(findViewConfig([all, reading, gallery], identity), reading);
	assert.equal(findViewConfig([all, { ...reading, type: 'cards' }], identity), null);
});

test('view reorder resolves the unique named config rather than writing the old index', () => {
	assert.equal(findViewConfig([reading, gallery, all], identity), reading);
});

test('deleted view never transfers its icon to the replacement at the same index', () => {
	assert.equal(findViewConfig([all, gallery], identity), null);
});

test('ambiguous duplicate names are rejected when the index no longer matches', () => {
	assert.equal(findViewConfig([reading, gallery, { ...reading }], identity), null);
});

test('view assignments are scoped by host configs, not globally by display name', () => {
	const secondBaseReading = { ...reading };
	assert.equal(findViewConfig([all, secondBaseReading], identity), secondBaseReading);
	assert.notEqual(findViewConfig([all, secondBaseReading], identity), reading);
});
