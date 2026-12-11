import { App, Menu, Notice, TFile } from 'obsidian';
import type { CollectionAppearanceConfig } from '../collection/appearance';
import { readRawFrontmatter } from './writeProperty';
import { ColorPickerModal } from './ColorPickerModal';
import { cardColorTarget } from '../logic/colorFields';

const MODE_LABELS = { property: 'Frontmatter only', 'property-auto': 'Frontmatter, then automatic' } as const;

/**
 * "Card color…" in a card's right-click menu. It writes the view's frontmatter
 * color property, and if the view is not reading that property yet (colors
 * Off or Automatic only) it switches the view's color mode on save so the
 * pick actually shows.
 */
export function addCardColorMenuItem(
	app: App,
	event: MouseEvent,
	file: TFile,
	appearance: Pick<CollectionAppearanceConfig, 'colorMode' | 'colorProperty'>,
	palette: readonly string[],
	config: { set(key: string, value: unknown): void },
	noun = 'Card',
): void {
	// Only notes have frontmatter. A Base or a PDF listed as a card does not.
	if (file.extension !== 'md') return;
	const target = cardColorTarget(appearance);
	if (!target) return;
	Menu.forEvent(event).addItem(item => item
		.setSection('action')
		.setTitle(`${noun} color...`)
		.setIcon('palette')
		.onClick(() => openCardColorPicker(app, file, target, palette, config, noun)));
}

function openCardColorPicker(
	app: App,
	file: TFile,
	target: { property: string; enableMode: 'property' | 'property-auto' | null },
	palette: readonly string[],
	config: { set(key: string, value: unknown): void },
	noun: string,
): void {
	const key = target.property.slice('note.'.length);
	const current = readRawFrontmatter(app, file, target.property);
	const enable = target.enableMode;
	new ColorPickerModal(app, {
		title: `${noun} color for ${file.basename}`,
		description: enable
			? `Saved as "${key}" in this note. This view's colors switch to "${MODE_LABELS[enable]}" so it shows.`
			: `Saved as "${key}" in this note.`,
		current: typeof current === 'string' ? current : null,
		swatches: palette,
		clearLabel: 'Remove color',
		// A note can already hold a color while this view's colors are off.
		// Saving it unchanged must still switch the view on.
		saveUnchanged: Boolean(enable),
		onSave: async value => {
			await app.fileManager.processFrontMatter(file, frontmatter => {
				const match = Object.keys(frontmatter).find(candidate => candidate.toLocaleLowerCase() === key.toLocaleLowerCase()) ?? key;
				if (value) frontmatter[match] = value;
				else delete frontmatter[match];
			});
			if (value && enable) {
				config.set('colorMode', enable);
				new Notice(`${noun} colors now read "${key}" (${MODE_LABELS[enable]}).`);
			}
		},
	}).open();
}
