import { App, Component, Menu, TFile } from 'obsidian';
import type { EventRef } from 'obsidian';
import { RenderScheduler } from '../performance/RenderScheduler';
import { iconValueKey, isEmptyIconValue } from '../logic/semanticIcons';
import { SemanticIconService } from './SemanticIconService';

const TABLE = '.bases-view[data-view-type="table"]';
const CELL = '.bases-tbody .bases-td[data-property]';
const SHARED = '.views-property-item[data-views-property]';
const OWN = '.views-semantic-icon';
const HEADER = '.bases-thead .bases-td';
interface Paint { signature: string; node: HTMLElement; }

/** Native DOM adapter only. Identity decisions live in the shared service. */
export class SemanticIconEnhancer extends Component {
	private observer: MutationObserver | null = null;
	private readonly pending = new Set<Element>();
	private readonly paints = new Map<HTMLElement, Paint>();
	private readonly headerOriginals = new Map<HTMLElement, Node[]>();
	private readonly boundHeaders = new WeakSet<HTMLElement>();
	private readonly scheduler = new RenderScheduler(() => this.flush());

	constructor(private readonly app: App, private readonly service: SemanticIconService) { super(); }

	onload(): void {
		this.register(this.service.registry.subscribe(() => this.refresh()));
		this.register(this.service.providers.watchNavigator(() => this.refresh()));
		this.registerEvent(this.app.workspace.on('layout-change', () => this.refresh()));
		this.registerEvent(this.app.metadataCache.on('resolved', () => this.refresh()));
		this.registerEvent(this.app.vault.on('rename', () => this.refresh()));
		// Provider settings have no shared public event, but vault config changes
		// still reach the adapter. Never poll or rescan the vault for icon work.
		const rawEvents = this.app.vault as unknown as { on(event: 'raw', callback: (path: string) => void): EventRef };
		this.registerEvent(rawEvents.on('raw', path => {
			if (typeof path === 'string' && /\.obsidian\/plugins\/(?:notebook-navigator|iconic)\/data\.json$/.test(path.replace(/\\/g, '/'))) this.refresh();
		}));
		this.observer = new MutationObserver(records => {
			for (const record of records) {
				const target = record.target instanceof Element ? record.target : record.target.parentElement;
				if (target?.closest(OWN)) continue;
				const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
				if (nodes.length && nodes.every(node => node instanceof Element && node.matches(OWN))) continue;
				const cell = target?.closest(CELL), shared = target?.closest(SHARED), header = target?.closest(HEADER);
				if (cell) this.pending.add(cell);
				if (shared) this.pending.add(shared);
				if (header) this.pending.add(header);
				for (const node of Array.from(record.addedNodes)) {
					if (!(node instanceof Element) || node.closest(OWN)) continue;
					if (node.matches(`${TABLE}, ${SHARED}, ${HEADER}, ${CELL}`)) this.pending.add(node);
					node.querySelectorAll(`${TABLE}, ${SHARED}`).forEach(el => this.pending.add(el));
					if (node.closest(TABLE)) node.querySelectorAll(`${CELL}, ${HEADER}`).forEach(el => this.pending.add(el));
				}
			}
			if (this.pending.size) this.scheduler.schedule();
		});
		this.observer.observe(document.body, { childList: true, subtree: true, characterData: true,
			attributes: true, attributeFilter: ['data-property', 'data-property-value', 'data-views-property', 'data-views-value', 'data-view-type'] });
		this.registerDomEvent(document, 'contextmenu', event => this.valueMenu(event));
		this.registerDomEvent(document, 'click', event => {
			const icon = event.target instanceof Element ? event.target.closest<HTMLElement>(OWN) : null;
			if (!icon?.hasAttribute('data-folder')) return;
			event.preventDefault(); event.stopPropagation(); this.service.open('folders', icon.dataset.folder ?? '');
		}, true);
		for (const type of ['pointerdown', 'mousedown', 'dblclick'] as const) this.registerDomEvent(document, type, event => {
			if (event.target instanceof Element && event.target.closest(`${OWN}[data-folder]`)) event.stopPropagation();
		}, true);
		this.registerDomEvent(document, 'keydown', event => {
			if (!(event.target instanceof HTMLElement) || !event.target.matches(`${OWN}[data-folder]`) || !['Enter', ' '].includes(event.key)) return;
			event.preventDefault(); this.service.open('folders', event.target.dataset.folder!);
		});
		this.refresh();
	}

	refresh(): void {
		document.querySelectorAll(`${TABLE}, ${SHARED}`).forEach(root => this.pending.add(root)); this.scheduler.schedule();
	}

	onunload(): void {
		this.observer?.disconnect(); this.scheduler.cancel(); this.pending.clear();
		this.clear();
	}

	private clear(): void {
		for (const { node } of this.paints.values()) node.remove();
		this.paints.clear();
		for (const [header, nodes] of this.headerOriginals) {
			if (!header.children.length) header.append(...nodes);
		}
		this.headerOriginals.clear();
	}

	private flush(): void {
		const roots = [...this.pending]; this.pending.clear();
		for (const [target, paint] of this.paints) if (!target.isConnected || !paint.node.isConnected) { paint.node.remove(); this.paints.delete(target); }
		for (const header of this.headerOriginals.keys()) if (!header.isConnected) this.headerOriginals.delete(header);
		if (!this.service.registry.data.enabled) { this.clear(); return; }
		const cells = new Set<HTMLElement>(), headers = new Set<HTMLElement>(), shared = new Set<HTMLElement>();
		for (const root of roots) {
			if (!root.isConnected) continue;
			for (const [selector, set] of [[CELL, cells], [HEADER, headers], [SHARED, shared]] as const) {
				if (root.matches(selector)) set.add(root as HTMLElement);
				root.querySelectorAll<HTMLElement>(selector).forEach(el => set.add(el));
			}
		}
		for (const header of headers) if (header.closest(TABLE)) this.header(header);
		for (const cell of cells) if (cell.closest(TABLE)) this.cell(cell);
		for (const item of shared) this.shared(item);
	}

	private headerId(header: HTMLElement): string {
		if (header.dataset.property) return header.dataset.property;
		const root = header.closest(TABLE), index = Array.from(header.parentElement?.children ?? []).indexOf(header);
		if (!root || index < 0) return '';
		return root.querySelector<HTMLElement>('.bases-tbody .bases-tr')?.children[index]?.getAttribute('data-property') ?? '';
	}

	private header(header: HTMLElement): void {
		const property = this.headerId(header), target = header.querySelector<HTMLElement>('.bases-table-header-icon');
		if (!property || !target) return;
		// Keep the native icon nodes so the slot can be handed back untouched.
		if (!this.headerOriginals.has(target)) {
			this.headerOriginals.set(target, Array.from(target.childNodes));
			target.replaceChildren();
		}
		this.paint(target, this.service.property(property));
		const own = target.querySelector(OWN);
		if (own) {
			// Native re-renders (sorting, filtering, a vault file changing) append
			// their own type icon beside ours, which showed the same icon twice.
			for (const node of Array.from(target.childNodes)) if (node !== own) node.remove();
		} else this.restore(target);
		if (this.boundHeaders.has(header)) return;
		this.boundHeaders.add(header);
		// Target listener runs after native's own menu listener and appends to it.
		this.registerDomEvent(header, 'contextmenu', event => {
			if (!this.service.registry.data.enabled || event.target instanceof Element && event.target.closest('.bases-table-header-resizer')) return;
			const id = this.headerId(header);
			if (!id) return;
			const menu = this.menu(event);
			menu.addItem(item => item.setTitle('Change property icon…').setIcon('shapes')
				.onClick(() => this.service.open('properties', id)));
			if (id === 'file.folder') return;
			menu.addItem(item => item.setTitle('Repeat this icon in every cell')
				.setIcon(this.service.repeatCellIcon(id) ? 'check-square' : 'square')
				.setChecked(this.service.repeatCellIcon(id))
				.onClick(() => { void this.service.setRepeatCellIcon(id, !this.service.repeatCellIcon(id)); }));
		});
	}

	private cell(cell: HTMLElement): void {
		const property = cell.dataset.property ?? '';
		const target = cell.querySelector<HTMLElement>('.views-value-chip') ?? cell.querySelector<HTMLElement>('.bases-table-cell') ?? cell;
		if (property === 'file.folder') {
			const value = this.text(cell);
			this.paint(cell.querySelector<HTMLElement>('.views-value-chip') ?? cell.querySelector<HTMLElement>('.bases-rendered-value') ?? cell,
				this.service.folder(value), value, value || '/'); return;
		}
		const repeat = this.service.repeatCellIcon(property);
		if (property === 'file.tags' || property === 'note.tags') {
			const pills = Array.from(cell.querySelectorAll<HTMLElement>('a.tag, .multi-select-pill'));
			for (const tag of pills) this.paint(tag, this.service.tag(this.tagValue(tag)));
			// One header icon per row, before the first pill, never per tag. A row
			// without tags stays plain, so the icon means "has tags", not "column".
			const painted = repeat && pills.length ? this.service.property(property) : [];
			this.paint(target, painted); return;
		}
		if (!property.startsWith('note.')) {
			this.paint(target, repeat && this.hasContent(cell) ? this.service.property(property) : []); return;
		}
		// Native editors, rich values, dates and checkbox/number controls keep
		// their behaviour. Injected icons sit OUTSIDE the editable control and
		// never take pointer events.
		const type = cell.querySelector<HTMLElement>('[data-property-type]')?.dataset.propertyType;
		const editable = ['date', 'datetime', 'checkbox'].includes(type ?? '') || !!cell.querySelector('.internal-link, a.tag, input[type=checkbox]');
		const value = editable ? null : this.rawValue(cell, property);
		const specific = value === null ? [] : this.service.value(property, value);
		// A specific value icon describes the thing better than a repeated type icon.
		this.paint(target, specific.length ? specific : repeat && this.hasContent(cell) ? this.service.property(property) : []);
	}

	private shared(item: HTMLElement): void {
		const property = item.dataset.viewsProperty!;
		let value: unknown;
		try { value = JSON.parse(item.dataset.viewsValue ?? 'null'); } catch { return; }
		const repeat = this.service.repeatCellIcon(property);
		if (property === 'file.folder' && typeof value === 'string') this.paint(item, this.service.folder(value), value, value || '/');
		else if (item.dataset.viewsKind === 'tag' && typeof value === 'string') this.paint(item, isEmptyIconValue(value) ? [] : this.service.tag(value));
		else {
			const specific = this.service.value(property, value);
			this.paint(item, specific.length ? specific : repeat && !isEmptyIconValue(value) ? this.service.property(property) : []);
		}
	}

	private restore(target: HTMLElement): void {
		const originals = this.headerOriginals.get(target);
		if (!originals) return;
		target.replaceChildren(...originals); this.headerOriginals.delete(target);
	}

	private paint(target: HTMLElement, icons: string[], folder?: string, folderLabel?: string): void {
		const signature = JSON.stringify([icons, folder]), previous = this.paints.get(target);
		if (!icons.length) { previous?.node.remove(); this.paints.delete(target); return; }
		if (previous?.signature === signature && previous.node.parentElement === target) return;
		previous?.node.remove();
		const node = target.ownerDocument.createElement('span'); node.className = 'views-semantic-icon';
		node.setAttribute('aria-hidden', 'true');
		if (folder !== undefined) {
			node.dataset.folder = folder; node.tabIndex = 0; node.setAttribute('role', 'button'); node.removeAttribute('aria-hidden');
			node.setAttribute('aria-label', `Change folder icon: ${folderLabel}`); node.title = `Change folder icon: ${folderLabel}`;
		}
		target.prepend(node); this.paints.set(target, { signature, node });
		this.service.paint(node, icons);
		// Nothing renderable (for example an uninstalled icon font): drop the
		// empty slot so a cell keeps its plain text and a header keeps its icon.
		if (!node.firstChild) { node.remove(); this.paints.delete(target); }
	}

	private text(element: HTMLElement): string {
		const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		let text = '', node: Node | null;
		while ((node = walker.nextNode())) if (!node.parentElement?.closest(OWN)) text += node.textContent;
		return text.trim();
	}
	private tagValue(tag: HTMLElement): string { return tag.dataset.propertyValue ?? tag.querySelector('.multi-select-pill-content')?.textContent ?? this.text(tag); }
	/** An empty cell keeps no repeated icon; controls and placeholders still count as values. */
	private hasContent(cell: HTMLElement): boolean {
		if (cell.querySelector('input, a.tag, .multi-select-pill, .internal-link, button')) return true;
		const value = this.text(cell);
		return !!value && !/^[-–—]$/.test(value);
	}
	private rawValue(cell: HTMLElement, property: string): unknown {
		const source = cell.dataset.sourcePath ?? cell.closest('.bases-tr')?.querySelector<HTMLElement>('[data-property="file.name"] .internal-link')?.dataset.href;
		const file = source ? this.app.vault.getAbstractFileByPath(source) : null;
		if (file instanceof TFile) {
			const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
			const key = Object.keys(frontmatter ?? {}).find(key => key.toLocaleLowerCase() === property.slice(5).toLocaleLowerCase());
			if (key) return frontmatter![key];
		}
		return this.text(cell);
	}

	/** Extend a menu another component already opened, never replace it. */
	private menu(event: MouseEvent): Menu {
		try { return Menu.forEvent(event); } catch {
			const menu = new Menu(); menu.showAtMouseEvent(event); return menu;
		}
	}

	private valueMenu(event: MouseEvent): void {
		if (!this.service.registry.data.enabled || !(event.target instanceof Element)) return;
		const cell = event.target.closest<HTMLElement>(CELL), shared = event.target.closest<HTMLElement>(SHARED);
		if (!shared && (!cell || !cell.closest(TABLE))) return;
		const property = shared?.dataset.viewsProperty ?? cell?.dataset.property ?? '';
		if (event.target.closest('.views-table-note-icon')) return;
		const tag = event.target.closest<HTMLElement>('a.tag, .multi-select-pill');
		if ((property === 'file.tags' || property === 'note.tags' || shared?.dataset.viewsKind === 'tag') && (tag || shared)) {
			const value = tag ? this.tagValue(tag) : JSON.parse(shared!.dataset.viewsValue ?? 'null');
			if (typeof value === 'string') Menu.forEvent(event).addItem(item => item.setTitle('Change tag icon…').setIcon('tag').onClick(() => this.service.open('tags', value)));
		} else if (property === 'file.folder') {
			const value = shared ? JSON.parse(shared.dataset.viewsValue ?? 'null') : this.text(cell!);
			if (typeof value === 'string') Menu.forEvent(event).addItem(item => item.setTitle('Change folder icon…').setIcon('folder').onClick(() => this.service.open('folders', value)));
		} else if (property.startsWith('note.')) {
			const value = shared ? JSON.parse(shared.dataset.viewsValue ?? 'null') : this.rawValue(cell!, property);
			const type = cell?.querySelector<HTMLElement>('[data-property-type]')?.dataset.propertyType;
			if (iconValueKey(value) && !['date', 'datetime', 'checkbox'].includes(type ?? '') && !cell?.querySelector('.internal-link, input[type=checkbox]')) {
				Menu.forEvent(event).addItem(item => item.setTitle('Set value icon…').setIcon('shapes').onClick(() => this.service.openValue(property, value)));
			}
		}
	}
}
