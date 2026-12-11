import { App, Component, Keymap, TFile } from 'obsidian';
import { normalizeIconProperty } from '../logic/tableIcons';
import { normalizeIconColor, normalizeIconColorProperty } from '../logic/iconStyle';
import { readRawFrontmatter } from './writeProperty';
import { IconPickerModal } from './IconPickerModal';
import { ICON_PICKABLE_SELECTOR, readIconPickTarget } from './iconPickTarget';

/** One write path for table buttons, file menus and the active-note command. */
export class NoteIconActions extends Component {
	private picker: IconPickerModal | null = null;

	constructor(
		private readonly app: App,
		private readonly property: () => string,
		private readonly colorProperty: () => string = () => 'iconColor',
	) { super(); }

	onload(): void {
		this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
			if (!(file instanceof TFile) || file.extension !== 'md') return;
			menu.addItem(item => item.setTitle('Change icon and color…').setIcon('palette').onClick(() => this.open(file)));
		}));
		this.listenForIconPicks(document);
		this.registerEvent(this.app.workspace.on('window-open', (win) => this.listenForIconPicks(win.doc)));
	}

	/**
	 * Capture phase, so the picker wins over the card, row or bar handler that
	 * would open the note. A modifier click still means "open", and the second
	 * click of a double click is swallowed instead of reopening the picker.
	 */
	private listenForIconPicks(doc: Document): void {
		const pick = (event: MouseEvent | KeyboardEvent): void => {
			if (event instanceof KeyboardEvent) {
				if (event.key !== 'Enter' && event.key !== ' ') return;
			} else if (event.button !== 0 || Keymap.isModEvent(event)) return;
			const el = event.target instanceof Element ? event.target.closest<HTMLElement>(ICON_PICKABLE_SELECTOR) : null;
			const target = el ? readIconPickTarget(el) : null;
			const file = target ? this.app.vault.getAbstractFileByPath(target.path) : null;
			if (!target || !(file instanceof TFile) || file.extension !== 'md') return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (event instanceof MouseEvent && event.detail > 1) return;
			this.open(file, false, { icon: target.icon, color: target.color });
		};
		this.registerDomEvent(doc, 'click', pick, { capture: true });
		this.registerDomEvent(doc, 'keydown', pick, { capture: true });
	}

	/** For canvas views, which know a node's path but have no element to tag. */
	openPath(path: string, properties: { icon?: string | null; color?: string | null } = {}): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) this.open(file, false, properties);
	}

	onunload(): void { this.picker?.close(); this.picker = null; }

	/**
	 * A view passes its own icon and color property ids (`note.x`), so the
	 * picker writes where that view reads. Anything that is not a note
	 * property (a formula, a file field) cannot be written, so the plugin-wide
	 * names stand in.
	 */
	open(file: TFile, focusColor = false, properties: { icon?: string | null; color?: string | null } = {}): void {
		if (file.extension !== 'md') return;
		const noteKey = (id: string | null | undefined): string | null => id?.startsWith('note.') && id.length > 5 ? id.slice(5) : null;
		const key = normalizeIconProperty(noteKey(properties.icon) ?? this.property());
		const colorKey = normalizeIconColorProperty(noteKey(properties.color) ?? this.colorProperty());
		const current = readRawFrontmatter(this.app, file, `note.${key}`);
		const currentColor = normalizeIconColor(readRawFrontmatter(this.app, file, `note.${colorKey}`));
		this.picker?.close();
		this.picker = new IconPickerModal(this.app, {
			title: `Icon and color for ${file.basename}`,
			focusColor,
			current: typeof current === 'string' ? current : undefined,
			onChoose: value => this.write(file, key, value),
			color: {
				current: currentColor ?? undefined,
				recent: this.usedColors(colorKey),
				onChoose: value => this.write(file, colorKey, value),
			},
		});
		this.picker.open();
	}

	private async write(file: TFile, key: string, value: string | null): Promise<void> {
		await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
			const existing = Object.keys(frontmatter).find(candidate => candidate.toLocaleLowerCase() === key.toLocaleLowerCase());
			if (value === null) {
				if (existing) delete frontmatter[existing];
			} else frontmatter[existing ?? key] = value;
		});
	}

	/** Icon colors already in the vault, most used first, so notes stay consistent. */
	private usedColors(key: string): string[] {
		const counts = new Map<string, number>();
		const lower = key.toLocaleLowerCase();
		for (const file of this.app.vault.getMarkdownFiles()) {
			const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (!frontmatter) continue;
			const match = Object.keys(frontmatter).find(candidate => candidate.toLocaleLowerCase() === lower);
			const hex = match ? normalizeIconColor(frontmatter[match]) : null;
			if (hex) counts.set(hex, (counts.get(hex) ?? 0) + 1);
		}
		return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([hex]) => hex);
	}
}
