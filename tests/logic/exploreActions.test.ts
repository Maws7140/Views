import assert from 'node:assert/strict';
import test from 'node:test';
import { actionValue, applyAction, appendComment, readActions, writableProperty, DEFAULT_ACTIONS } from '../../src/explore/actions';
import { feedWindow } from '../../src/explore/window';

test('Explore configuration is copied; explicit empty actions stays empty', () => {
	const actions = readActions(null); actions[0].label = 'changed';
	assert.equal(DEFAULT_ACTIONS[0].label, 'Like');
	assert.deepEqual(readActions([]), []);
	assert.deepEqual(readActions([null, {}, { kind: 'script', label: 'Run' }]), []);
	assert.equal(readActions(Array(100).fill(DEFAULT_ACTIONS[0])).length, 12);
});
test('Explore permits note property names but protects file/formula and prototype keys', () => {
	assert.equal(writableProperty('note.saved'), 'saved');
	assert.equal(writableProperty('reading status'), 'reading status');
	for (const key of ['file.name', 'formula.score', 'note.__proto__', 'constructor', '', 'bad\nkey']) assert.equal(writableProperty(key), null);
});
test('Explore toggle preserves types and never overwrites list/text data', () => {
	const fm: Record<string, unknown> = { unrelated: ['keep'] };
	applyAction(fm, DEFAULT_ACTIONS[0]); assert.equal(fm.favorite, true);
	applyAction(fm, DEFAULT_ACTIONS[0]); assert.equal(fm.favorite, false);
	fm.favorite = 'yes'; assert.throws(() => applyAction(fm, DEFAULT_ACTIONS[0]), /not a checkbox/);
	assert.deepEqual(fm, { unrelated: ['keep'], favorite: 'yes' });
});
test('Explore set changes only the chosen compatible scalar property', () => {
	const action = { label: 'Done', icon: 'check', kind: 'set' as const, property: 'status', value: 'done' };
	const fm = { status: 'todo', count: 2 }; applyAction(fm, action);
	assert.deepEqual(fm, { status: 'done', count: 2 });
	assert.throws(() => applyAction(fm, { ...action, property: 'count', value: 'text' }), /different value type/);
	assert.equal(actionValue('false'), false); assert.equal(actionValue('-2.5'), -2.5);
	assert.equal(actionValue('Infinity'), 'Infinity');
});
test('Explore comments preserve existing bytes and use the note newline style', () => {
	const source = '---\r\ntitle: Hello\r\n---\r\nOriginal\r\n';
	const next = appendComment(source, ' First\nSecond ');
	assert.ok(next.startsWith(source));
	assert.ok(next.endsWith('## Explore comment\r\n\r\nFirst\r\nSecond\r\n'));
	assert.equal(appendComment(source, '  '), source);
});
test('Explore window stays bounded at start, middle and end of a huge feed', () => {
	for (const offset of [0, 560 * 1500, 560 * 2999, 99999999]) {
		const range = feedWindow(3000, offset, 900, 560);
		assert.ok(range.start >= 0 && range.end <= 3000);
		assert.ok(range.end - range.start <= 7);
	}
	assert.deepEqual(feedWindow(0, 500, 900, 560), { start: 0, end: 0 });
});
