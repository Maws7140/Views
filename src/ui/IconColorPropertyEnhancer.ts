import { App, Component, TFile } from 'obsidian';
import { normalizeIconColor, normalizeIconColorProperty } from '../logic/iconStyle';
import { isCssColor } from '../table-colors/palettes';
import { ColorPickerModal } from './ColorPickerModal';
import { isColorPropertyRow } from '../logic/colorFields';

const PROPERTY_ROW = '.metadata-property[data-property-key]';
const VALUE_CELL = '.metadata-property-value';
const SWATCH = 'views-icon-color-swatch';
const VALUE_SWATCH = 'views-color-property-swatch';
/** The icon swatch only. Value swatches share SWATCH for styling. */
const ICON_SWATCH_SELECTOR = `.${SWATCH}:not(.${VALUE_SWATCH})`;


/**
 * Obsidian has no color property type, so the icon color property shows as a
 * plain text field. This puts a swatch in front of that field, in the note's
 * Properties and in the File properties sidebar, which opens the icon picker
 * at its color section. The text field stays, so a hex can still be typed.
 */
export class IconColorPropertyEnhancer extends Component {
	private observer: MutationObserver | null = null;
	private queued = false;

	constructor(
		private readonly app: App,
		private readonly colorProperty: () => string,
		private readonly openPicker: (file: TFile) => void,
	) { super(); }

	onload(): void {
		this.observer = new MutationObserver(() => this.queue());
		this.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-property-key'] });
		this.registerEvent(this.app.metadataCache.on('changed', () => this.queue()));
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.queue()));
		this.queue();
	}

	onunload(): void {
		this.observer?.disconnect();
		this.observer = null;
		document.querySelectorAll(`.${SWATCH}, .${VALUE_SWATCH}`).forEach(el => el.remove());
	}

	private queue(): void {
		if (this.queued) return;
		this.queued = true;
		window.requestAnimationFrame(() => { this.queued = false; this.refresh(); });
	}

	private refresh(): void {
		const key = normalizeIconColorProperty(this.colorProperty()).toLocaleLowerCase();
		for (const row of Array.from(document.querySelectorAll<HTMLElement>(PROPERTY_ROW))) {
			const rowKey = (row.dataset.propertyKey ?? '').trim();
			const matches = rowKey.toLocaleLowerCase() === key;
			const existing = row.querySelector<HTMLButtonElement>(ICON_SWATCH_SELECTOR);
			if (!matches) { existing?.remove(); this.refreshValueSwatch(row, rowKey); continue; }
			row.querySelector(`.${VALUE_SWATCH}`)?.remove();
			const file = this.fileFor(row);
			const cell = row.querySelector<HTMLElement>(VALUE_CELL);
			if (!file || !cell) { existing?.remove(); continue; }
			const swatch = existing ?? this.createSwatch(cell);
			swatch.dataset.file = file.path;
			const color = normalizeIconColor(this.readColor(file, key));
			swatch.toggleClass('is-empty', !color);
			if (color) swatch.style.setProperty('--views-icon-color-swatch', color);
			else swatch.style.removeProperty('--views-icon-color-swatch');
			swatch.setAttribute('aria-label', color ? `Icon background ${color}. Change color` : 'Pick icon background color');
		}
	}

	/** Any other color property: a swatch that opens the shared color picker. */
	private refreshValueSwatch(row: HTMLElement, rowKey: string): void {
		const existing = row.querySelector<HTMLButtonElement>(`.${VALUE_SWATCH}`);
		const file = this.fileFor(row);
		const cell = row.querySelector<HTMLElement>(VALUE_CELL);
		const value = file ? this.readColor(file, rowKey.toLocaleLowerCase()) : null;
		if (!file || !cell || !isColorPropertyRow(rowKey, value)) { existing?.remove(); return; }
		const color = typeof value === 'string' && isCssColor(value.trim()) ? value.trim() : null;
		const swatch = existing ?? this.createValueSwatch(cell);
		const label = color ? `${rowKey} is ${color}. Change color` : `Pick a color for ${rowKey}`;
		if (swatch.dataset.file === file.path && swatch.dataset.key === rowKey && swatch.title === label) return;
		swatch.dataset.file = file.path;
		swatch.dataset.key = rowKey;
		swatch.toggleClass('is-empty', !color);
		if (color) swatch.style.setProperty('--views-icon-color-swatch', color);
		else swatch.style.removeProperty('--views-icon-color-swatch');
		swatch.setAttribute('aria-label', label);
		swatch.title = label;
	}

	private createValueSwatch(cell: HTMLElement): HTMLButtonElement {
		const swatch = createEl('button', { cls: `${SWATCH} ${VALUE_SWATCH}`, attr: { type: 'button' } });
		swatch.addEventListener('click', event => {
			event.preventDefault();
			event.stopPropagation();
			const file = swatch.dataset.file ? this.app.vault.getAbstractFileByPath(swatch.dataset.file) : null;
			const key = swatch.dataset.key;
			if (!(file instanceof TFile) || !key) return;
			const current = this.readColor(file, key.toLocaleLowerCase());
			new ColorPickerModal(this.app, {
				title: `${key} for ${file.basename}`,
				description: 'Saved in this note. Views that color cards, bars or markers from this property pick it up.',
				current: typeof current === 'string' ? current : null,
				clearLabel: 'Remove color',
				onSave: value => this.app.fileManager.processFrontMatter(file, frontmatter => {
					const match = Object.keys(frontmatter).find(candidate => candidate.toLocaleLowerCase() === key.toLocaleLowerCase()) ?? key;
					if (value) frontmatter[match] = value;
					else delete frontmatter[match];
				}),
			}).open();
		});
		cell.prepend(swatch);
		return swatch;
	}

	private createSwatch(cell: HTMLElement): HTMLButtonElement {
		const swatch = createEl('button', { cls: SWATCH, attr: { type: 'button' } });
		swatch.addEventListener('click', event => {
			event.preventDefault();
			event.stopPropagation();
			const file = swatch.dataset.file ? this.app.vault.getAbstractFileByPath(swatch.dataset.file) : null;
			if (file instanceof TFile) this.openPicker(file);
		});
		cell.prepend(swatch);
		return swatch;
	}

	/** The note a Properties block belongs to: its own editor, or the active note for the sidebar. */
	private fileFor(row: HTMLElement): TFile | null {
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			if (!leaf.view.containerEl.contains(row)) continue;
			const path = leaf.getViewState().state?.file;
			const file = typeof path === 'string' ? this.app.vault.getAbstractFileByPath(path) : null;
			return file instanceof TFile ? file : null;
		}
		for (const leaf of this.app.workspace.getLeavesOfType('file-properties')) {
			if (leaf.view.containerEl.contains(row)) return this.app.workspace.getActiveFile();
		}
		return null;
	}

	private readColor(file: TFile, lowerKey: string): unknown {
		const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
		if (!frontmatter) return null;
		const match = Object.keys(frontmatter).find(candidate => candidate.toLocaleLowerCase() === lowerKey);
		return match ? frontmatter[match] : null;
	}
}
