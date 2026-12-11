import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';

/**
 * The color pickers are all add-ons around existing views and settings, so a
 * dropped line of wiring leaves plain text fields with no error anywhere.
 */
const here = dirname(fileURLToPath(import.meta.url));
const source = (path: string) => readFileSync(join(here, '..', '..', path), 'utf8');

test('the view options color lists are enhanced for the life of the plugin', () => {
	assert.match(source('src/main.ts'), /this\.addChild\(new ColorListFieldEnhancer\(this\.app\)\)/);
});

test('Collection, Kanban and Timeline cards offer a color item in their menu', () => {
	assert.match(source('src/CollectionView.ts'), /addCardColorMenuItem\(this\.app, event, entry\.file/);
	for (const file of ['src/KanbanView.ts', 'src/TimelineView.ts']) {
		assert.match(source(file), /onFileMenu: \(file, event\) => this\.addColorMenuItem\(/, file);
		assert.match(source(file), /addCardColorMenuItem\(this\.app, event, file, appearance/, file);
	}
	assert.match(source('src/ui/EntryInteractions.ts'), /this\.options\.onFileMenu\?\.\(file, event\)/);
});

test('settings swatches open the shared picker', () => {
	const settings = source('src/settings/PluginSettingsTab.ts');
	assert.match(settings, /button\.onClick\(\(\) => new ColorPickerModal/);
	assert.match(settings, /private renderCustomPalette\(/);
	assert.doesNotMatch(settings, /addTextArea\(\(text\) => text\s*\.setPlaceholder\('#2563eb/);
});

test('the icon swatch lookup cannot match an ordinary color property swatch', () => {
	// Both swatches share a styling class. Looking the icon one up by that
	// class alone removed and recreated the value swatch every frame.
	assert.match(source('src/ui/IconColorPropertyEnhancer.ts'), /querySelector<HTMLButtonElement>\(ICON_SWATCH_SELECTOR\)/);
});

test('the card color item is only offered on Markdown notes, never a Base or attachment', () => {
	assert.match(source('src/ui/cardColorMenu.ts'), /if \(file\.extension !== 'md'\) return;/);
});

test('the custom palette warning splits on whitespace, not the letter s', () => {
	assert.match(source('src/settings/PluginSettingsTab.ts'), /customPalette\.split\(\/\[\\s,;\]\+\/\)/);
});

test('one view failing to repaint cannot block a settings save', () => {
	// An open Collection with no data yet threw here, so the settings tab
	// never redrew after the color pack changed.
	assert.match(source('src/main.ts'), /try \{ listener\(\); \} catch/);
	assert.match(source('src/CollectionView.ts'), /onPropertyColorSettingsChanged\(\(\) => \{\s*this\.lastRenderSignature = '';[\s\S]{0,120}if \(!this\.data\) return;/);
});

test('settings redraw before saving, so a slow save never hides the change', () => {
	// Saving repaints every open view and can take seconds while a Base loads.
	assert.doesNotMatch(source('src/settings/PluginSettingsTab.ts'), /await this\.plugin\.saveSettings\(\);\s*this\.display\(\);/);
});

test('palette colors with spaces or commas are stored as hex so they survive the list format', () => {
	const settings = source('src/settings/PluginSettingsTab.ts');
	assert.match(settings, /next\.map\(storable\)\.join\(', '\)/);
	assert.match(settings, /const storable = \(color: string\) => \/\[\\s,;\]\/\.test\(color\)/);
	// Guard against the character class losing its backslash, which once
	// split on the letter s instead of whitespace.
	assert.doesNotMatch(settings, /\[s,;\]/);
});

test('saving an unchanged card color still turns the view colors on', () => {
	// The note already had color: teal while Timeline colors were off, and Save
	// stayed greyed out, so there was no way to turn them on from the menu.
	assert.match(source('src/ui/cardColorMenu.ts'), /saveUnchanged: Boolean\(enable\)/);
	const modal = source('src/ui/ColorPickerModal.ts');
	assert.match(modal, /save\.disabled = !value \|\| \(value === this\.initial && !this\.options\.saveUnchanged\)/);
	assert.match(modal, /this\.staged === this\.initial && !this\.options\.saveUnchanged\)\) return;/);
});

test('a Collection card color fills its preview area by default, as a style-only toggle', () => {
	const view = source('src/CollectionView.ts');
	assert.match(view, /key: 'colorFill',[\s\S]{0,120}default: 'media'/);
	assert.match(view, /colorFill: this\.config\.get\('colorFill'\) === 'tint' \? 'tint' : 'media'/);
	assert.match(view, /toggleClass\('color-fill-media', config\.colorFill === 'media'\)/);
	assert.match(view, /'mediaFit', 'colorFill'\]\)/);
	const css = source('styles.css');
	assert.match(css, /\.views-collection\.color-fill-media \.views-card\.has-card-color \.views-card-media \{[^}]*background: var\(--views-card-color\);/);
	// The fill must never recolor image pixels.
	assert.doesNotMatch(css, /color-fill-media[^{]*img[^{]*\{[^}]*(filter|mix-blend-mode)/);
});
