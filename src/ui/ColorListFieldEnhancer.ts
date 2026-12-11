import { App, Component, setIcon } from 'obsidian';
import { isCssColor } from '../table-colors/palettes';
import { ColorPickerModal } from './ColorPickerModal';
import { COLOR_LIST_OPTIONS, colorListEditPlan, editColorList } from '../logic/colorFields';


interface ViewConfigLike {
	name: string;
	get(key: string): unknown;
	set(key: string, value: unknown): void;
}

const ENHANCED = 'views-color-list-enhanced';
const CHIP = 'views-color-pill-chip';

const nextFrame = (): Promise<void> => new Promise(resolve => window.requestAnimationFrame(() => resolve()));

/**
 * Edits go through the native field itself (type + Enter to add, the pill's
 * remove button to remove), so the open form and the saved Base never
 * disagree. In practice Obsidian closes the options menu as soon as the
 * picker is clicked, so the usual path writes the view config captured on
 * open; the menu shows the new list the next time it opens.
 */
export class ColorListFieldEnhancer extends Component {
	private readonly menuObservers = new Map<HTMLElement, MutationObserver>();
	private picker: ColorPickerModal | null = null;
	private queued = false;

	constructor(private readonly app: App) { super(); }

	onload(): void {
		this.watchDocument(document);
		this.registerEvent(this.app.workspace.on('window-open', win => this.watchDocument(win.doc)));
	}

	onunload(): void {
		this.picker?.close();
		for (const observer of this.menuObservers.values()) observer.disconnect();
		this.menuObservers.clear();
		document.querySelectorAll(`.${CHIP}, .views-color-list-tools`).forEach(el => el.remove());
		document.querySelectorAll(`.${ENHANCED}`).forEach(el => el.removeClass(ENHANCED));
	}

	/** Menus are direct children of body; only an open menu is watched in depth. */
	private watchDocument(doc: Document): void {
		const bodyObserver = new MutationObserver(() => this.queue(doc));
		bodyObserver.observe(doc.body, { childList: true });
		this.register(() => bodyObserver.disconnect());
		this.queue(doc);
	}

	private queue(doc: Document): void {
		if (this.queued) return;
		this.queued = true;
		window.requestAnimationFrame(() => { this.queued = false; this.refresh(doc); });
	}

	private refresh(doc: Document): void {
		for (const [menu, observer] of this.menuObservers) {
			if (!menu.isConnected) { observer.disconnect(); this.menuObservers.delete(menu); }
		}
		for (const menu of Array.from(doc.body.querySelectorAll<HTMLElement>(':scope > .menu.bases-toolbar-menu'))) {
			if (!this.menuObservers.has(menu)) {
				const observer = new MutationObserver(() => this.queue(doc));
				observer.observe(menu, { childList: true, subtree: true });
				this.menuObservers.set(menu, observer);
			}
			for (const row of Array.from(menu.querySelectorAll<HTMLElement>('.bases-toolbar-menu-container.mod-form .input-row'))) {
				const label = row.querySelector('.input-row-label')?.textContent?.trim() ?? '';
				const option = COLOR_LIST_OPTIONS[label];
				if (option && row.querySelector('.multi-select-container')) this.enhanceRow(row, label, option);
			}
		}
	}

	private enhanceRow(row: HTMLElement, label: string, option: { key: string; ramp: boolean }): void {
		const values = readPills(row);
		for (const [index, pill] of Array.from(row.querySelectorAll<HTMLElement>('.multi-select-pill')).entries()) {
			const text = values[index] ?? '';
			let chip = pill.querySelector<HTMLElement>(`:scope > .${CHIP}`);
			if (!chip) {
				chip = createEl('span', { cls: CHIP, attr: { role: 'button', tabindex: '0' } });
				const open = (event: Event) => {
					event.preventDefault(); event.stopPropagation();
					const pills = Array.from(row.querySelectorAll('.multi-select-pill'));
					this.open(row, label, option, pills.indexOf(pill));
				};
				chip.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
				chip.addEventListener('click', open);
				chip.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') open(event); });
				pill.prepend(chip);
			}
			const valid = isCssColor(text);
			chip.toggleClass('is-invalid', !valid);
			if (valid) chip.style.setProperty('--views-chip-color', text);
			else chip.style.removeProperty('--views-chip-color');
			chip.setAttribute('aria-label', valid ? `Change ${text}` : `${text} is not a color. Pick one`);
			chip.title = chip.getAttribute('aria-label') ?? '';
		}

		let tools = row.querySelector<HTMLElement>('.views-color-list-tools');
		if (!tools) {
			row.addClass(ENHANCED);
			tools = (row.querySelector('.input-row-content') ?? row).createDiv({ cls: 'views-color-list-tools' });
			const add = tools.createEl('button', { cls: 'views-color-list-add', attr: { type: 'button', 'aria-label': `Add a color to ${label}` } });
			setIcon(add.createSpan({ cls: 'views-color-list-add-icon' }), 'palette');
			add.createSpan({ text: 'Add color' });
			add.addEventListener('mousedown', event => event.stopPropagation());
			add.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); this.open(row, label, option, -1); });
			if (option.ramp) tools.createDiv({ cls: 'views-color-list-ramp', attr: { 'aria-hidden': 'true' } });
		}
		const ramp = tools.querySelector<HTMLElement>('.views-color-list-ramp');
		if (ramp) {
			const stops = values.filter(isCssColor);
			ramp.hidden = stops.length < 2;
			ramp.style.backgroundImage = stops.length >= 2 ? `linear-gradient(to right, ${stops.join(', ')})` : '';
		}
	}

	/** `index` is the stop being changed, or -1 to add one at the end. */
	private open(row: HTMLElement, label: string, option: { key: string; ramp: boolean }, index: number): void {
		const values = readPills(row);
		const config = this.configFor(row);
		const current = index >= 0 ? values[index] : null;
		this.picker?.close();
		this.picker = new ColorPickerModal(this.app, {
			title: index >= 0 ? `Change color ${index + 1} of ${label.replace(/,.*$/, '').toLowerCase()}` : `Add to ${label.replace(/,.*$/, '').toLowerCase()}`,
			description: option.ramp
				? 'Stops run from the lowest value on the left to the highest on the right.'
				: 'Used in order for automatic colors when the color pack is Custom.',
			current: current && isCssColor(current) ? current : null,
			swatches: values.filter(isCssColor),
			clearLabel: index >= 0 ? 'Remove this color' : undefined,
			saveLabel: index >= 0 ? 'Save' : 'Add',
			onSave: async value => {
				const next = editColorList(values, index, value);
				await this.write(row, option.key, values, next, config);
			},
		});
		this.picker.open();
	}

	private async write(row: HTMLElement, key: string, before: string[], next: string[], config: ViewConfigLike | null): Promise<void> {
		if (row.isConnected && sameList(readPills(row), before)) {
			const { keep, append } = colorListEditPlan(before, next);
			for (let i = before.length - 1; i >= keep; i--) {
				row.querySelectorAll<HTMLElement>('.multi-select-pill')[i]?.querySelector<HTMLElement>('.multi-select-pill-remove-button')?.click();
				await nextFrame();
			}
			const input = row.querySelector<HTMLElement>('.multi-select-input');
			for (const value of append) {
				if (!input) break;
				input.focus();
				input.textContent = value;
				input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
				input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
				await nextFrame();
			}
			input?.blur();
			if (sameList(readPills(row), next)) return;
		}
		if (!config) throw new Error('The view options closed. Reopen them and try again.');
		config.set(key, next);
	}

	/** The view whose options are open: the active Base's view named in the form. */
	private configFor(row: HTMLElement): ViewConfigLike | null {
		const form = row.closest('.bases-toolbar-menu-container');
		const name = form?.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')?.value?.trim();
		const leaf = this.app.workspace.getMostRecentLeaf();
		const query = (leaf?.view as unknown as { controller?: { query?: { views?: unknown } } } | undefined)?.controller?.query;
		const views = Array.isArray(query?.views) ? query.views as ViewConfigLike[] : [];
		return views.find(view => view?.name === name && typeof view.set === 'function') ?? null;
	}
}

export function readPills(row: HTMLElement): string[] {
	return Array.from(row.querySelectorAll('.multi-select-pill-content')).map(el => el.textContent?.trim() ?? '');
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((value, i) => value === b[i]);
}
