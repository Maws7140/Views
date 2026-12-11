import { App, getIconIds, Modal } from 'obsidian';
import { classifyIconSpec, renderCollectionIcon } from '../collection/appearance';
import { EMOJI_CATEGORIES, EMOJI_ICONS, lucideChoices, searchIcons, type IconChoice } from '../logic/iconCatalog';
import { iconColorDirective, normalizeIconColor } from '../logic/iconStyle';
import { COLOR_PACKS } from '../table-colors/palettes';

/** Background behind the icon only. Present only where a note can store one. */
export interface IconPickerColorOptions {
	current?: string;
	/** Colors already used elsewhere, most used first, offered before the palette. */
	recent?: string[];
	onChoose: (value: string | null) => Promise<void> | void;
}

export interface IconPickerOptions {
	current?: string;
	title?: string;
	description?: string;
	removeLabel?: string;
	fallbackIcon?: string;
	onChoose: (value: string | null) => Promise<void> | void;
	color?: IconPickerColorOptions;
	/** Scroll to and focus the color section on open. */
	focusColor?: boolean;
}

const SWATCHES = [...COLOR_PACKS.vivid.slice(0, 16), '#1e88e5', '#753d1f', '#363636', '#e0e0e0'];

/** Offline emoji and Lucide browser, with a bounded, keyboard-accessible grid. */
export class IconPickerModal extends Modal {
	private mode: 'emoji' | 'icons' = 'emoji';
	private category = '';
	private query = '';
	private limit = 120;
	private busy = false;
	private closed = false;
	private grid!: HTMLElement;
	private status!: HTMLElement;
	private more!: HTMLButtonElement;
	private categoryEl!: HTMLSelectElement;
	private error!: HTMLElement;
	private lucide: IconChoice[] | null = null;
	private preview!: HTMLElement;
	/** Staged background color. `undefined` means untouched. */
	private stagedColor: string | null | undefined = undefined;

	constructor(app: App, private readonly options: IconPickerOptions) { super(app); }

	onOpen(): void {
		this.closed = false;
		this.contentEl.addClass('views-icon-picker');
		this.setTitle(this.options.title ?? 'Choose note icon');
		const top = this.contentEl.createDiv({ cls: 'views-icon-picker-current' });
		this.preview = top.createSpan({ cls: 'views-icon-picker-preview', attr: { 'aria-hidden': 'true' } });
		this.renderPreview();
		top.createSpan({ text: this.options.description ?? (this.options.current ? 'Choose a new icon, or remove the note override.' : 'Choose an emoji or an icon. Saved in the note, available across Views.') });
		const tabs = this.contentEl.createDiv({ cls: 'views-icon-picker-tabs', attr: { 'aria-label': 'Icon type' } });
		for (const [mode, label] of [['emoji', 'Emojis'], ['icons', 'Icons']] as const) {
			const button = tabs.createEl('button', { text: label, attr: { type: 'button', 'aria-pressed': String(this.mode === mode) } });
			button.addEventListener('click', () => {
				this.mode = mode; this.limit = 120;
				Array.from(tabs.children).forEach(child => child.setAttribute('aria-pressed', String(child === button)));
				this.categoryEl.hidden = mode !== 'emoji'; this.renderResults();
			});
		}
		const filters = this.contentEl.createDiv({ cls: 'views-icon-picker-filters' });
		const search = filters.createEl('input', { attr: { type: 'search', placeholder: 'Search icons…', 'aria-label': 'Search icons' } });
		search.addEventListener('input', () => { this.query = search.value; this.limit = 120; this.renderResults(); });
		search.addEventListener('keydown', event => {
			if (event.key === 'ArrowDown' || event.key === 'Enter') {
				event.preventDefault(); this.grid.querySelector<HTMLButtonElement>('button')?.focus();
			}
		});
		this.categoryEl = filters.createEl('select', { attr: { 'aria-label': 'Emoji category' } });
		this.categoryEl.createEl('option', { text: 'All categories', attr: { value: '' } });
		for (const category of EMOJI_CATEGORIES) this.categoryEl.createEl('option', { text: category, attr: { value: category } });
		this.categoryEl.addEventListener('change', () => { this.category = this.categoryEl.value; this.limit = 120; this.renderResults(); });
		this.status = this.contentEl.createDiv({ cls: 'views-icon-picker-status', attr: { role: 'status', 'aria-live': 'polite' } });
		this.grid = this.contentEl.createDiv({ cls: 'views-icon-picker-grid', attr: { 'aria-label': 'Icon choices' } });
		this.grid.addEventListener('keydown', event => this.moveFocus(event));
		this.more = this.contentEl.createEl('button', { text: 'Show more', cls: 'views-icon-picker-more', attr: { type: 'button' } });
		this.more.addEventListener('click', () => { this.limit += 120; this.renderResults(); });
		const custom = this.contentEl.createDiv({ cls: 'views-icon-picker-custom' });
		const customInput = custom.createEl('input', { attr: { type: 'text', 'aria-label': 'Custom icon', placeholder: 'Emoji, icon name or image, e.g. [[avatar.png]]' } });
		customInput.value = this.options.current ?? '';
		const apply = custom.createEl('button', { text: 'Use custom', attr: { type: 'button' } });
		const applyCustom = () => {
			const value = customInput.value.trim();
			if (!classifyIconSpec(value)) { this.error.setText('Enter an emoji, a Lucide name, an installed icon descriptor, or an image link such as [[avatar.png]].'); return; }
			void this.choose(value);
		};
		apply.addEventListener('click', applyCustom);
		customInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); applyCustom(); } });
		if (this.options.color) this.renderColorControls();
		this.error = this.contentEl.createDiv({ cls: 'views-icon-picker-error', attr: { role: 'alert' } });
		const footer = this.contentEl.createDiv({ cls: 'views-icon-picker-footer' });
		const remove = footer.createEl('button', { text: this.options.removeLabel ?? 'Remove icon', attr: { type: 'button' } });
		remove.disabled = !this.options.current;
		remove.addEventListener('click', () => void this.choose(null));
		const actions = footer.createDiv({ cls: 'views-icon-picker-footer-actions' });
		const cancel = actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } });
		cancel.addEventListener('click', () => this.close());
		if (this.options.color) {
			const save = actions.createEl('button', { text: 'Save color', cls: 'mod-cta views-icon-picker-save-color', attr: { type: 'button' } });
			save.disabled = true;
			save.addEventListener('click', () => void this.commit(undefined));
		}
		this.renderResults();
		const colorSection = this.options.focusColor ? this.contentEl.querySelector<HTMLElement>('.views-icon-picker-color') : null;
		if (colorSection) {
			colorSection.scrollIntoView({ block: 'center' });
			colorSection.querySelector<HTMLElement>('.views-icon-picker-swatch[aria-pressed="true"], .views-icon-picker-swatch')?.focus();
		} else search.focus();
	}

	onClose(): void { this.closed = true; this.contentEl.empty(); }

	private currentColor(): string | null {
		return this.stagedColor !== undefined ? this.stagedColor : normalizeIconColor(this.options.color?.current);
	}

	private renderPreview(): void {
		const icons = [this.options.current || this.options.fallbackIcon || 'file-text'];
		const directive = iconColorDirective(this.currentColor());
		renderCollectionIcon(this.preview, directive ? [...icons, directive] : icons, this.app);
	}

	/**
	 * Swatches, a system color picker and a hex field, all staging one value.
	 * The color fills only the box the icon occupies: a transparent image or a
	 * line icon shows it around the glyph, the row or card keeps its own colors.
	 */
	private renderColorControls(): void {
		const color = this.options.color!;
		const section = this.contentEl.createDiv({ cls: 'views-icon-picker-color' });
		const heading = section.createDiv({ cls: 'views-icon-picker-color-heading' });
		heading.createSpan({ text: 'Icon background' });
		heading.createSpan({ cls: 'views-icon-picker-color-hint', text: 'Fills only the icon’s own square, not the row.' });
		const row = section.createDiv({ cls: 'views-icon-picker-swatches', attr: { role: 'group', 'aria-label': 'Icon background color' } });
		const seen = new Set<string>();
		const swatches: HTMLButtonElement[] = [];
		const none = row.createEl('button', { cls: 'views-icon-picker-swatch is-none', attr: { type: 'button', title: 'No background', 'aria-label': 'No background' } });
		swatches.push(none);
		none.addEventListener('click', () => stage(null));
		for (const raw of [...(color.recent ?? []), ...SWATCHES]) {
			const hex = normalizeIconColor(raw);
			if (!hex || seen.has(hex)) continue;
			seen.add(hex);
			const swatch = row.createEl('button', { cls: 'views-icon-picker-swatch', attr: { type: 'button', title: hex, 'aria-label': hex } });
			swatch.dataset.color = hex;
			swatch.style.backgroundColor = hex;
			swatch.addEventListener('click', () => stage(hex));
			swatches.push(swatch);
		}
		const custom = section.createDiv({ cls: 'views-icon-picker-color-custom' });
		const picker = custom.createEl('input', { attr: { type: 'color', 'aria-label': 'Pick any color' } });
		const hexInput = custom.createEl('input', { attr: { type: 'text', 'aria-label': 'Hex color', placeholder: '#1e88e5', maxlength: '9', spellcheck: 'false' } });
		const stage = (value: string | null): void => {
			this.stagedColor = value;
			const current = this.currentColor();
			for (const swatch of swatches) swatch.setAttribute('aria-pressed', String((swatch.dataset.color ?? null) === current));
			if (current) picker.value = current.slice(0, 7);
			if (document.activeElement !== hexInput) hexInput.value = current ?? '';
			hexInput.removeClass('is-invalid');
			const save = this.contentEl.querySelector<HTMLButtonElement>('.views-icon-picker-save-color');
			if (save) save.disabled = current === normalizeIconColor(color.current);
			this.renderPreview();
		};
		picker.addEventListener('input', () => stage(normalizeIconColor(picker.value)));
		hexInput.addEventListener('input', () => {
			const value = hexInput.value.trim();
			const hex = normalizeIconColor(value);
			if (hex) stage(hex);
			else if (!value) stage(null);
			else hexInput.addClass('is-invalid');
		});
		hexInput.addEventListener('keydown', event => {
			if (event.key === 'Enter') { event.preventDefault(); void this.commit(undefined); }
		});
		stage(this.currentColor());
		this.stagedColor = undefined;
	}

	/** Saves a staged color, then the icon when one was picked. */
	private async commit(icon: string | null | undefined): Promise<void> {
		await this.run(async () => {
			const color = this.options.color;
			if (color && this.stagedColor !== undefined && this.stagedColor !== normalizeIconColor(color.current)) {
				await color.onChoose(this.stagedColor);
			}
			if (icon !== undefined) await this.options.onChoose(icon);
		});
	}

	private renderResults(): void {
		if (this.mode === 'icons' && !this.lucide) this.lucide = lucideChoices(getIconIds());
		const matches = searchIcons(this.mode === 'emoji' ? EMOJI_ICONS : this.lucide!, this.query, this.mode === 'emoji' ? this.category : '');
		this.grid.empty();
		this.status.setText(matches.length ? `${Math.min(matches.length, this.limit)} of ${matches.length} ${this.mode === 'emoji' ? 'emojis' : 'icons'}` : 'No matches. Try another search or paste a custom icon.');
		for (const choice of matches.slice(0, this.limit)) {
			const button = this.grid.createEl('button', { cls: 'views-icon-picker-choice', attr: {
				type: 'button', title: choice.name, 'aria-label': choice.name,
				'aria-pressed': String(choice.value === this.options.current),
			} });
			const glyph = button.createSpan({ attr: { 'aria-hidden': 'true' } });
			renderCollectionIcon(glyph, [choice.value], this.app);
			button.addEventListener('click', () => void this.choose(choice.value));
		}
		this.more.hidden = matches.length <= this.limit;
	}

	private moveFocus(event: KeyboardEvent): void {
		if (!(event.target instanceof HTMLButtonElement)) return;
		const buttons = Array.from(this.grid.querySelectorAll<HTMLButtonElement>('button'));
		const index = buttons.indexOf(event.target);
		if (index < 0) return;
		const columns = Math.max(1, getComputedStyle(this.grid).gridTemplateColumns.split(' ').length);
		const delta: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -index, End: buttons.length - index - 1 };
		if (delta[event.key] === undefined) return;
		event.preventDefault(); buttons[Math.max(0, Math.min(buttons.length - 1, index + delta[event.key]))]?.focus();
	}

	private async choose(value: string | null): Promise<void> {
		await this.commit(value);
	}

	private async run(work: () => Promise<void>): Promise<void> {
		if (this.busy || this.closed) return;
		this.busy = true;
		this.contentEl.setAttribute('aria-busy', 'true');
		const controls = Array.from(this.contentEl.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select'))
			.map(el => ({ el, disabled: el.disabled }));
		controls.forEach(({ el }) => el.disabled = true);
		try {
			await work();
			if (!this.closed) this.close();
		} catch (error) {
			if (!this.closed) {
				this.error.setText(`Could not save the icon: ${error instanceof Error ? error.message : String(error)}`);
				controls.forEach(({ el, disabled }) => el.disabled = disabled);
			}
		} finally {
			this.busy = false;
			this.contentEl.removeAttribute('aria-busy');
		}
	}
}
