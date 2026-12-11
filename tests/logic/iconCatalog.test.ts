import assert from 'node:assert/strict';
import test from 'node:test';
import { EMOJI_ICONS, EMOJI_CATEGORIES, lucideChoices, searchIcons } from '../../src/logic/iconCatalog';

test('emoji catalog is named, categorized, deduplicated and contains hundreds of offline choices', () => {
	assert.ok(EMOJI_ICONS.length >= 300);
	assert.equal(new Set(EMOJI_ICONS.map(item => item.value)).size, EMOJI_ICONS.length);
	assert.ok(EMOJI_ICONS.every(item => item.name && EMOJI_CATEGORIES.includes(item.category)));
});

test('emoji search matches synonyms and multi-codepoint sequences without splitting glyphs', () => {
	assert.equal(searchIcons(EMOJI_ICONS, 'education')[0].value, '🎓');
	assert.equal(searchIcons(EMOJI_ICONS, 'mood board')[0].value, '🎨');
	assert.equal(searchIcons(EMOJI_ICONS, 'developer')[0].value, '🧑‍💻');
	assert.equal(searchIcons(EMOJI_ICONS, '🧑‍💻')[0].value, '🧑‍💻');
	assert.equal(searchIcons(EMOJI_ICONS, 'CoFfEe')[0].value, '☕');
});

test('category filtering and multiple words apply together; blank search returns all', () => {
	assert.equal(searchIcons(EMOJI_ICONS, '').length, EMOJI_ICONS.length);
	assert.equal(searchIcons(EMOJI_ICONS, 'coffee', 'Animals').length, 0);
	assert.ok(searchIcons(EMOJI_ICONS, '', 'Animals').every(item => item.category === 'Animals'));
	assert.equal(searchIcons(EMOJI_ICONS, 'no-such-emoji').length, 0);
});

test('Lucide choices normalize aliases, deduplicate ids, sort and search names', () => {
	const items = lucideChoices(['lucide-calendar', 'file-text', 'calendar', 'lucide:book-open']);
	assert.deepEqual(items.map(item => item.value), ['lucide-book-open', 'lucide-calendar', 'lucide-file-text']);
	assert.equal(searchIcons(items, 'file text')[0].value, 'lucide-file-text');
});
