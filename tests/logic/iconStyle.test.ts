import assert from 'node:assert/strict';
import test from 'node:test';
import {
	DEFAULT_ICON_COLOR_PROPERTY,
	ICON_COLOR_DIRECTIVE,
	iconColorDirective,
	isIconColorDirective,
	normalizeIconColor,
	normalizeIconColorProperty,
	parseImageIcon,
	readableOn,
	splitIconChain,
	withIconColor,
} from '../../src/logic/iconStyle';
import { normalizeTableIcons } from '../../src/logic/tableIcons';

test('icon colors accept hex only, lowercased and expanded', () => {
	assert.equal(normalizeIconColor('#1E88E5'), '#1e88e5');
	assert.equal(normalizeIconColor('1e88e5'), '#1e88e5');
	assert.equal(normalizeIconColor(' #f00 '), '#ff0000');
	assert.equal(normalizeIconColor('#f008'), '#ff000088');
	assert.equal(normalizeIconColor('#1e88e5ff'), '#1e88e5');
	for (const bad of ['', 'red', '#12345', '#ggg', 'rgb(1,2,3)', null, 3, ['#fff'], 'url(x)', '#fff;background:red']) {
		assert.equal(normalizeIconColor(bad), null, String(bad));
	}
});

test('the color rides the chain as one directive and is pulled back out', () => {
	assert.deepEqual(withIconColor(['lucide-bot', 'folder-closed'], '#1E88E5'), ['lucide-bot', 'folder-closed', `${ICON_COLOR_DIRECTIVE}#1e88e5`]);
	assert.deepEqual(withIconColor(['lucide-bot'], 'not a color'), ['lucide-bot']);
	assert.deepEqual(withIconColor([], '#fff'), [], 'a color with nothing to paint stays empty');
	const twice = withIconColor(withIconColor(['a'], '#111'), '#222');
	assert.deepEqual(twice, ['a', `${ICON_COLOR_DIRECTIVE}#222222`], 'reapplying replaces, never stacks');
	assert.deepEqual(splitIconChain(twice), { icons: ['a'], color: '#222222' });
	assert.deepEqual(splitIconChain(['a', 'b']), { icons: ['a', 'b'], color: null });
	assert.equal(isIconColorDirective(iconColorDirective('#abc')), true);
	assert.equal(iconColorDirective('nope'), null);
});

test('a forged directive cannot inject CSS', () => {
	assert.deepEqual(splitIconChain(['a', `${ICON_COLOR_DIRECTIVE}red;background:url(x)`]), { icons: ['a'], color: null });
});

test('readable ink picks black on light and white on dark', () => {
	assert.equal(readableOn('#ffffff'), '#000000');
	assert.equal(readableOn('#e0e0e0'), '#000000');
	assert.equal(readableOn('#fa0000'), '#000000');
	assert.equal(readableOn('#000000'), '#ffffff');
	assert.equal(readableOn('#753d1f'), '#ffffff');
	assert.equal(readableOn('#363636'), '#ffffff');
});

test('image icons: wikilinks, embeds, markdown, paths and urls', () => {
	assert.deepEqual(parseImageIcon('[[Meta/AI/Avatars/artifacts-icons-20261208-150548.png]]'), { source: 'vault', linkpath: 'Meta/AI/Avatars/artifacts-icons-20261208-150548.png' });
	assert.deepEqual(parseImageIcon('![[pi.PNG|32]]'), { source: 'vault', linkpath: 'pi.PNG' });
	assert.deepEqual(parseImageIcon('![alt](Avatars/my%20pic.webp)'), { source: 'vault', linkpath: 'Avatars/my pic.webp' });
	assert.deepEqual(parseImageIcon('/Avatars/pic.svg'), { source: 'vault', linkpath: 'Avatars/pic.svg' });
	assert.deepEqual(parseImageIcon('Avatars/café.png'), { source: 'vault', linkpath: 'Avatars/café.png' }, 'accented paths are images, not emoji');
	assert.deepEqual(parseImageIcon('https://example.com/a.png?v=2'), { source: 'url', url: 'https://example.com/a.png?v=2' });
	assert.deepEqual(parseImageIcon('data:image/png;base64,AAAA'), { source: 'url', url: 'data:image/png;base64,AAAA' });
	for (const notImage of ['[[Some note]]', '[[notes.md]]', 'lucide-bot', '🤖', 'https://example.com/page', 'javascript:alert(1).png', 'fas:star', '', `${ICON_COLOR_DIRECTIVE}#fff`]) {
		assert.equal(parseImageIcon(notImage), null, notImage);
	}
});

test('icon color property follows the icon property rules', () => {
	assert.equal(normalizeIconColorProperty(undefined), DEFAULT_ICON_COLOR_PROPERTY);
	assert.equal(normalizeIconColorProperty(' note.Tint '), 'Tint');
	for (const bad of ['', 'file.name', 'formula.x', '__proto__', 'bad\nkey']) assert.equal(normalizeIconColorProperty(bad), 'iconColor');
	assert.equal(normalizeTableIcons(undefined).colorProperty, 'iconColor');
	assert.equal(normalizeTableIcons({ colorProperty: 'note.tint' }).colorProperty, 'tint');
});
