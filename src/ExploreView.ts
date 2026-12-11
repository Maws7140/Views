import { BasesView, Component, MarkdownRenderer, Notice, setIcon, type BasesEntry, type QueryController, type ViewOption } from 'obsidian';
import { stringifyValue } from './logic/graphModel';
import { readActions, applyAction, appendComment, writableProperty, actionValue, type ExploreAction } from './explore/actions';
import { ActionEditor, CommentEditor } from './explore/ActionEditor';
import { feedWindow } from './explore/window';

export const ExploreViewType = 'views-explore';
interface MountedCard { el: HTMLElement; component: Component; file: BasesEntry['file'] }

export class ExploreView extends BasesView {
	type = ExploreViewType;
	private readonly host: HTMLElement;
	private readonly viewport: HTMLElement;
	private readonly track: HTMLElement;
	private readonly counter: HTMLElement;
	private readonly previous: HTMLButtonElement;
	private readonly next: HTMLButtonElement;
	private readonly mounted = new Map<number, MountedCard>();
	private readonly pending = new Set<string>();
	private readonly resize: ResizeObserver;
	private frame = 0;
	private horizontal = false;
	private extent = 560;
	private disposed = false;
	constructor(controller: QueryController, container: HTMLElement) {
		super(controller);
		this.host = container.createDiv({ cls: 'views-explore' });
		const toolbar = this.host.createDiv({ cls: 'views-explore-toolbar' });
		this.previous = toolbar.createEl('button', { text: 'Previous', attr: { 'aria-label': 'Previous note' } });
		this.counter = toolbar.createSpan({ attr: { role: 'status', 'aria-live': 'polite' } });
		this.next = toolbar.createEl('button', { text: 'Next', attr: { 'aria-label': 'Next note' } });
		const actions = toolbar.createEl('button', { text: 'Customize actions' });
		this.registerDomEvent(this.previous, 'click', () => this.go(this.currentIndex() - 1));
		this.registerDomEvent(this.next, 'click', () => this.go(this.currentIndex() + 1));
		this.registerDomEvent(actions, 'click', () => new ActionEditor(this.app, readActions(this.config.get('exploreActions')), draft => {
			this.config.set('exploreActions', draft); this.onDataUpdated();
		}).open());
		this.viewport = this.host.createDiv({ cls: 'views-explore-viewport', attr: { tabindex: '0', role: 'region', 'aria-label': 'Explore notes. Use arrow keys or swipe to browse.' } });
		this.track = this.viewport.createDiv({ cls: 'views-explore-track' });
		this.registerDomEvent(this.viewport, 'scroll', () => this.schedule());
		this.registerDomEvent(this.viewport, 'keydown', event => {
			if (event.target !== this.viewport || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
			const forward = this.horizontal ? 'ArrowRight' : 'ArrowDown';
			const back = this.horizontal ? 'ArrowLeft' : 'ArrowUp';
			if (![forward, back, 'Home', 'End'].includes(event.key)) return;
			event.preventDefault(); this.go(event.key === 'Home' ? 0 : event.key === 'End' ? this.entries.length - 1 : this.currentIndex() + (event.key === forward ? 1 : -1));
		});
		const win = this.host.win;
		this.resize = new (win as Window & typeof globalThis).ResizeObserver(() => { const index = this.currentIndex(); this.measure(); this.go(index); });
		this.resize.observe(this.viewport);
	}
	private get entries(): BasesEntry[] { return this.data?.data ?? []; }
	static getViewOptions(): ViewOption[] {
		return [
			{ type: 'dropdown', key: 'exploreDirection', displayName: 'Browse direction', default: 'vertical', options: { vertical: 'Vertical feed', horizontal: 'Horizontal swipe' } },
			{ type: 'toggle', key: 'exploreSnap', displayName: 'Snap to notes', default: true },
			{ type: 'slider', key: 'exploreHeight', displayName: 'Feed height', default: 640, min: 320, max: 1200, step: 40 },
			{ type: 'toggle', key: 'exploreProperties', displayName: 'Show selected properties', default: true },
		];
	}
	onDataUpdated(): void {
		if (this.disposed) return;
		const focused = this.host.ownerDocument.activeElement as HTMLElement | null;
		const focusedLabel = focused?.closest('.views-explore-slot') ? focused.getAttribute('aria-label') : null;
		const index = this.currentIndex();
		const path = this.mounted.get(index)?.file.path;
		const offset = (this.horizontal ? this.viewport.scrollLeft : this.viewport.scrollTop) % this.extent;
		const oldDirection = this.horizontal;
		this.clear();
		this.horizontal = this.config.get('exploreDirection') === 'horizontal';
		this.host.toggleClass('is-horizontal', this.horizontal);
		this.host.toggleClass('is-snapping', this.config.get('exploreSnap') !== false);
		const height = Number(this.config.get('exploreHeight'));
		this.host.style.height = `${Number.isFinite(height) && height >= 320 ? Math.min(height, 1200) : 640}px`;
		this.measure();
		const found = path ? this.entries.findIndex(e => e.file.path === path) : -1;
		this.go(found >= 0 ? found : index, oldDirection === this.horizontal ? offset : 0);
		if (focusedLabel) Array.from(this.track.querySelectorAll<HTMLElement>('[aria-label]')).find(el => el.getAttribute('aria-label') === focusedLabel)?.focus({ preventScroll: true });
	}
	private measure(): void {
		this.extent = this.horizontal ? Math.max(280, this.viewport.clientWidth) : 560;
		this.track.style.width = this.horizontal ? `${this.entries.length * this.extent}px` : '100%';
		this.track.style.height = this.horizontal ? '100%' : `${this.entries.length * this.extent}px`;
		for (const [index, card] of this.mounted) this.position(card.el, index);
	}
	private currentIndex(): number { return Math.max(0, Math.min(this.entries.length - 1, Math.round((this.horizontal ? this.viewport.scrollLeft : this.viewport.scrollTop) / this.extent))); }
	private go(index: number, remainder = 0): void {
		index = Math.max(0, Math.min(this.entries.length - 1, index));
		this.viewport.scrollTo({ left: this.horizontal ? index * this.extent + remainder : 0, top: this.horizontal ? 0 : index * this.extent + remainder });
		this.draw();
	}
	private schedule(): void {
		if (this.frame || this.disposed) return;
		this.frame = this.host.win.requestAnimationFrame(() => { this.frame = 0; this.draw(); });
	}
	private position(el: HTMLElement, index: number): void {
		el.style.left = this.horizontal ? `${index * this.extent}px` : '0';
		el.style.top = this.horizontal ? '0' : `${index * this.extent}px`;
		el.style.width = this.horizontal ? `${this.extent}px` : '100%';
		el.style.height = this.horizontal ? '100%' : `${this.extent}px`;
	}
	private draw(): void {
		if (this.disposed) return;
		const entries = this.entries;
		const range = feedWindow(entries.length, this.horizontal ? this.viewport.scrollLeft : this.viewport.scrollTop,
			this.horizontal ? this.viewport.clientWidth : this.viewport.clientHeight, this.extent);
		for (const [index, card] of this.mounted) {
			if (index >= range.start && index < range.end) continue;
			// Never detach a focused action while a keyboard user is interacting with it.
			if (card.el.contains(this.host.ownerDocument.activeElement)) continue;
			this.removeChild(card.component); card.el.remove(); this.mounted.delete(index);
		}
		for (let i = range.start; i < range.end; i++) if (!this.mounted.has(i)) this.mount(entries[i], i);
		const index = this.currentIndex();
		this.counter.setText(entries.length ? `${index + 1} / ${entries.length}` : 'No matching notes');
		this.previous.disabled = !entries.length || index === 0;
		this.next.disabled = !entries.length || index >= entries.length - 1;
	}
	private mount(entry: BasesEntry, index: number): void {
		const el = this.track.createEl('article', { cls: 'views-explore-slot', attr: { 'aria-label': `${entry.file.basename}, ${index + 1} of ${this.entries.length}` } });
		// Keep keyboard reading order aligned when reverse-scrolling remounts earlier cards.
		const later = [...this.mounted].filter(([i]) => i > index).sort(([a], [b]) => a - b)[0];
		if (later) this.track.insertBefore(el, later[1].el);
		this.position(el, index);
		const card = el.createDiv({ cls: 'views-explore-card' });
		const heading = card.createEl('a', { text: entry.file.basename, cls: 'views-explore-title', attr: { href: entry.file.path } });
		heading.addEventListener('click', event => { event.preventDefault(); void this.app.workspace.getLeaf(event.ctrlKey || event.metaKey).openFile(entry.file); });
		if (this.config.get('exploreProperties') !== false) {
			const props = card.createDiv({ cls: 'views-explore-properties' });
			for (const property of this.config.getOrder()) {
				if (property === 'file.name') continue;
				props.createSpan({ text: `${this.config.getDisplayName(property)}: ${stringifyValue(entry.getValue(property))}`, cls: 'views-explore-property' });
			}
		}
		const body = card.createDiv({ cls: 'views-explore-body markdown-rendered' });
		const component = this.addChild(new Component());
		const mounted: MountedCard = { el, component, file: entry.file };
		this.mounted.set(index, mounted);
		const footer = card.createDiv({ cls: 'views-explore-actions' });
		for (const action of readActions(this.config.get('exploreActions'))) {
			const button = footer.createEl('button', { attr: { title: action.label, 'aria-label': `${action.label}: ${entry.file.basename}` } });
			setIcon(button.createSpan(), action.icon || 'circle'); button.createSpan({ text: action.label });
			const property = writableProperty(action.property);
			const value = property ? this.app.metadataCache.getFileCache(entry.file)?.frontmatter?.[property] : undefined;
			if (action.kind === 'toggle' || action.kind === 'set') button.setAttribute('aria-pressed', String(action.kind === 'toggle' ? value === true : value === actionValue(action.value)));
			button.disabled = this.pending.has(entry.file.path);
			button.addEventListener('click', () => { void this.runAction(entry.file, action, button); });
		}
		const open = footer.createEl('button', { text: 'Read note', attr: { 'aria-label': `Read full note: ${entry.file.basename}` } });
		open.addEventListener('click', () => { void this.app.workspace.getLeaf(false).openFile(entry.file); });
		if (entry.file.extension !== 'md') { body.createEl('p', { text: 'Use Read note to open this file in its native viewer.' }); return; }
		body.setText('Loading preview…');
		void this.app.vault.cachedRead(entry.file).then(async content => {
			if (this.disposed || this.mounted.get(index) !== mounted) return;
			body.empty();
			// Preview only: limit unusually large files and strip frontmatter, leaving the source intact.
			const markdown = content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').slice(0, 24000);
			await MarkdownRenderer.render(this.app, markdown, body, entry.file.path, component);
			if (this.disposed || this.mounted.get(index) !== mounted) component.unload();
		}).catch(error => { if (this.mounted.get(index) === mounted) body.setText(`Preview unavailable: ${String(error)}`); });
	}
	private async runAction(file: BasesEntry['file'], action: ExploreAction, button: HTMLButtonElement): Promise<void> {
		if (action.kind === 'open') { await this.app.workspace.getLeaf(false).openFile(file); return; }
		if (file.extension !== 'md') { new Notice('Explore writes only to Markdown notes.'); return; }
		if (action.kind === 'comment') {
			new CommentEditor(this.app, file.basename, async text => { await this.app.vault.process(file, source => appendComment(source, text)); }).open(); return;
		}
		if (this.pending.has(file.path)) return;
		const path = file.path; this.pending.add(path); button.disabled = true;
		try { await this.app.fileManager.processFrontMatter(file, fm => applyAction(fm, action)); }
		catch (error) { new Notice(`Explore: ${String(error)}`); }
		finally { this.pending.delete(path); if (!this.disposed) this.onDataUpdated(); }
	}
	private clear(): void { for (const card of this.mounted.values()) { this.removeChild(card.component); card.el.remove(); } this.mounted.clear(); }
	onunload(): void {
		this.disposed = true; this.resize.disconnect(); if (this.frame) this.host.win.cancelAnimationFrame(this.frame);
		this.clear(); this.host.remove();
	}
}
