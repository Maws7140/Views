import { App, Modal } from 'obsidian';
import { normalizeIconColor } from '../logic/iconStyle';
import { COLOR_PACKS, isCssColor } from '../table-colors/palettes';

export interface ColorPickerOptions {
	title: string;
	description?: string;
	/** Any CSS color already stored, or empty when nothing is set yet. */
	current?: string | null;
	/** Offered first, in order. Usually the active pack or palette. */
	swatches?: readonly string[];
	/** Label for the button that removes the color, or omit when that makes no sense. */
	clearLabel?: string;
	saveLabel?: string;
	/** Let Save run on the stored color, when saving also does something else, such as turning a view's colors on. */
	saveUnchanged?: boolean;
	/** Called with a lowercase CSS color, or null for the clear button. */
	onSave: (value: string | null) => Promise<void> | void;
}

const RECENT_KEY = 'views-recent-colors';
const RECENT_LIMIT = 10;
const DEFAULT_SWATCHES = [...COLOR_PACKS.vivid, ...COLOR_PACKS.notion, '#1e88e5', '#753d1f', '#363636', '#e0e0e0'];

/** `#rrggbb` for any CSS color the browser understands, for the native wheel. */
export function cssColorToHex(value: string | null | undefined): string | null {
	if (!value) return null;
	const hex = normalizeIconColor(value);
	if (hex) return hex.slice(0, 7);
	if (!isCssColor(value)) return null;
	const ctx = document.createElement('canvas').getContext('2d');
	if (!ctx) return null;
	ctx.fillStyle = '#000000';
	ctx.fillStyle = value.trim();
	const result = String(ctx.fillStyle);
	if (/^#[0-9a-f]{6}$/i.test(result)) return result.toLowerCase();
	const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(result);
	return rgb ? `#${rgb.slice(1, 4).map(n => Number(n).toString(16).padStart(2, '0')).join('')}` : null;
}

/** A hex color as stored, or a named/CSS color kept as typed. */
export function cleanColorInput(value: string): string | null {
	const trimmed = value.trim();
	if (!trimmed) return null;
	const hex = normalizeIconColor(trimmed);
	if (hex) return hex;
	return isCssColor(trimmed) ? trimmed.toLowerCase() : null;
}

export function recentColors(): string[] {
	try {
		const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]');
		return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && isCssColor(v)).slice(0, RECENT_LIMIT) : [];
	} catch { return []; }
}

export function rememberColor(value: string): void {
	try {
		const next = [value, ...recentColors().filter(v => v !== value)].slice(0, RECENT_LIMIT);
		window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
	} catch { /* storage full or blocked: recent colors are a convenience */ }
}

/**
 * The one color picker every color field in the plugin opens: recently used
 * colors, the active palette, the system color wheel and a hex field all stage
 * one value, a preview shows it, and nothing is written until Save.
 */
export class ColorPickerModal extends Modal {
	private staged: string | null;
	private readonly initial: string | null;
	private busy = false;

	constructor(app: App, private readonly options: ColorPickerOptions) {
		super(app);
		this.initial = options.current ? cleanColorInput(options.current) : null;
		this.staged = this.initial;
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass('views-color-picker-modal');
		this.setTitle(this.options.title);
		if (this.options.description) contentEl.createEl('p', { cls: 'views-color-picker-hint', text: this.options.description });

		const preview = contentEl.createDiv({ cls: 'views-color-picker-preview' });
		const previewChip = preview.createDiv({ cls: 'views-color-picker-preview-chip', attr: { 'aria-hidden': 'true' } });
		const previewText = preview.createSpan({ cls: 'views-color-picker-preview-text' });

		const swatches: HTMLButtonElement[] = [];
		const addGroup = (label: string, colors: readonly string[]): void => {
			const seen = new Set(swatches.map(s => s.dataset.color));
			const unique = colors.map(c => cleanColorInput(c)).filter((c): c is string => !!c && !seen.has(c))
				.filter((c, i, all) => all.indexOf(c) === i);
			if (!unique.length) return;
			contentEl.createDiv({ cls: 'views-color-picker-group-label', text: label });
			const row = contentEl.createDiv({ cls: 'views-color-picker-swatches', attr: { role: 'group', 'aria-label': label } });
			for (const color of unique) {
				const swatch = row.createEl('button', { cls: 'views-color-picker-chip', attr: { type: 'button', title: color, 'aria-label': color } });
				swatch.dataset.color = color;
				swatch.style.setProperty('--views-chip-color', color);
				swatch.addEventListener('click', () => stage(color));
				swatch.addEventListener('dblclick', () => { stage(color); void this.save(); });
				swatches.push(swatch);
			}
		};
		addGroup('Recent', recentColors());
		addGroup('Palette', this.options.swatches?.length ? this.options.swatches : DEFAULT_SWATCHES);
		if (this.options.swatches?.length) addGroup('More colors', DEFAULT_SWATCHES);

		const custom = contentEl.createDiv({ cls: 'views-color-picker-custom' });
		const wheelLabel = custom.createEl('label', { cls: 'views-color-picker-wheel' });
		const wheel = wheelLabel.createEl('input', { attr: { type: 'color', 'aria-label': 'Pick any color' } });
		wheelLabel.createSpan({ text: 'Any color' });
		const hexInput = custom.createEl('input', {
			cls: 'views-color-picker-hex',
			attr: { type: 'text', 'aria-label': 'Hex or CSS color', placeholder: '#1e88e5', spellcheck: 'false' },
		});
		const error = contentEl.createDiv({ cls: 'views-color-picker-error', attr: { role: 'alert' } });

		const footer = contentEl.createDiv({ cls: 'views-color-picker-footer' });
		if (this.options.clearLabel) {
			const clear = footer.createEl('button', { text: this.options.clearLabel, attr: { type: 'button' } });
			clear.disabled = !this.initial;
			clear.addEventListener('click', () => void this.commit(null));
		}
		const actions = footer.createDiv({ cls: 'views-color-picker-actions' });
		actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close());
		const save = actions.createEl('button', { text: this.options.saveLabel ?? 'Save', cls: 'mod-cta views-color-picker-save', attr: { type: 'button' } });
		save.addEventListener('click', () => void this.save());

		const stage = (value: string | null): void => {
			this.staged = value;
			error.empty();
			for (const swatch of swatches) swatch.setAttribute('aria-pressed', String(swatch.dataset.color === value));
			const hex = cssColorToHex(value);
			if (hex) wheel.value = hex;
			if (document.activeElement !== hexInput) hexInput.value = value ?? '';
			hexInput.removeClass('is-invalid');
			previewChip.toggleClass('is-empty', !value);
			if (value) previewChip.style.setProperty('--views-chip-color', value);
			else previewChip.style.removeProperty('--views-chip-color');
			previewText.setText(value ? (this.initial && value !== this.initial ? `${this.initial} → ${value}` : value) : 'No color picked yet');
			save.disabled = !value || (value === this.initial && !this.options.saveUnchanged);
		};
		wheel.addEventListener('input', () => stage(cleanColorInput(wheel.value)));
		hexInput.addEventListener('input', () => {
			const value = cleanColorInput(hexInput.value);
			if (value) stage(value);
			else hexInput.addClass('is-invalid');
		});
		hexInput.addEventListener('keydown', event => {
			if (event.key === 'Enter') { event.preventDefault(); void this.save(); }
		});
		stage(this.staged);
		(swatches.find(s => s.dataset.color === this.staged) ?? swatches[0] ?? hexInput).focus();
	}

	onClose(): void { this.contentEl.empty(); }

	private async save(): Promise<void> {
		if (!this.staged || (this.staged === this.initial && !this.options.saveUnchanged)) return;
		await this.commit(this.staged);
	}

	private async commit(value: string | null): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			await this.options.onSave(value);
			if (value) rememberColor(value);
			this.close();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.contentEl.querySelector('.views-color-picker-error')?.setText(`Could not save the color: ${message}`);
		} finally {
			this.busy = false;
		}
	}
}
