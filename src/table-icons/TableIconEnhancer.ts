import { App, BasesPropertyId, Component, TFile } from 'obsidian';
import { getNotebookNavigatorApi, invalidateNotebookNavigatorIconCache, parseFolderIconRules, renderCollectionIcon, resolveFileIcons, type NotebookNavigatorApi, type CollectionAppearanceConfig } from '../collection/appearance';
import { normalizeTableIcons, type TableIconSettings } from '../logic/tableIcons';
import { withIconColor } from '../logic/iconStyle';
import { readRawFrontmatter } from '../ui/writeProperty';
import { RenderScheduler } from '../performance/RenderScheduler';

const TABLE = '.bases-view[data-view-type="table"]';
const LINK = '.bases-tbody .internal-link';
const OWN = '.views-table-note-icon';

/** Decorates native table links without replacing their text or navigation handlers. */
export class TableIconEnhancer extends Component {
	private observer: MutationObserver | null = null;
	private navigatorApi: NotebookNavigatorApi | null = null;
	private navigatorCleanup: (() => void) | null = null;
	private readonly pending = new Set<Element>();
	private readonly buttons = new Map<HTMLElement, HTMLButtonElement>();
	private readonly signatures = new WeakMap<HTMLButtonElement, string>();
	private readonly ownedButtons = new WeakSet<HTMLButtonElement>();
	private readonly scheduler = new RenderScheduler(() => this.flush());

	constructor(
		private readonly app: App,
		private readonly getSettings: () => TableIconSettings | undefined,
		private readonly openPicker: (file: TFile) => void,
	) { super(); }

	onload(): void {
		this.observer = new MutationObserver(records => {
			for (const record of records) {
				const target = record.target instanceof Element ? record.target : record.target.parentElement;
				if (target?.closest(OWN)) continue;
				// Ignore our own insertions/removals, avoiding a mutation/repaint loop.
				const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
				if (record.type === 'childList' && nodes.length
					&& nodes.every(n => n instanceof Element && n.matches(OWN))) continue;
				if (target?.closest(TABLE)) this.pending.add(target.closest('.bases-td') ?? target);
				for (const node of Array.from(record.addedNodes)) {
					if (!(node instanceof Element) || node.closest(OWN)) continue;
					if (node.matches(TABLE)) this.pending.add(node);
					else if (!target?.closest(TABLE)) node.querySelectorAll(TABLE).forEach(table => this.pending.add(table));
				}
			}
			if (this.pending.size) this.scheduler.schedule();
		});
		this.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-href', 'href', 'data-property', 'data-view-type'] });
		this.registerEvent(this.app.metadataCache.on('changed', file => {
			for (const [link, button] of this.buttons) {
				if (button.dataset.file === file.path) this.pending.add(link.parentElement ?? link);
			}
			if (this.pending.size) this.scheduler.schedule();
		}));
		this.registerEvent(this.app.workspace.on('layout-change', () => this.refresh()));
		this.registerEvent(this.app.vault.on('rename', () => this.refresh()));
		this.registerDomEvent(document, 'click', event => {
			const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(OWN) : null;
			if (!button || !this.owns(button)) return;
			event.preventDefault(); event.stopPropagation();
			const file = this.app.vault.getAbstractFileByPath(button.dataset.file ?? '');
			if (file instanceof TFile && file.extension === 'md') this.openPicker(file);
		}, true);
		// Keep the table's selection/edit gestures off the icon button.
		for (const type of ['pointerdown', 'mousedown', 'dblclick'] as const) {
			this.registerDomEvent(document, type, event => {
				const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(OWN) : null;
				if (button && this.owns(button)) event.stopPropagation();
			}, true);
		}
		this.refresh();
	}

	refresh(): void {
		document.querySelectorAll(TABLE).forEach(table => this.pending.add(table));
		this.scheduler.schedule();
	}

	onunload(): void {
		this.observer?.disconnect(); this.scheduler.cancel(); this.pending.clear();
		this.navigatorCleanup?.(); this.navigatorCleanup = null; this.navigatorApi = null;
		for (const button of this.buttons.values()) button.remove();
		this.buttons.clear();
	}

	private owns(button: HTMLButtonElement): boolean { return this.ownedButtons.has(button); }

	private flush(): void {
		const settings = normalizeTableIcons(this.getSettings());
		this.watchNavigator(settings.folderSource === 'notebook-navigator');
		for (const [link, button] of this.buttons) {
			if (!settings.enabled || !link.isConnected || !link.closest(TABLE) || button.parentElement !== link.parentElement) {
				button.remove(); this.buttons.delete(link);
			}
		}
		const roots = [...this.pending]; this.pending.clear();
		if (!settings.enabled) return;
		const appearance: CollectionAppearanceConfig = {
			colorMode: 'none', colorProperty: null, automaticColorSource: 'title', automaticColorProperty: null,
			colorPack: 'notion', customColors: [], showIcons: true,
			iconProperty: `note.${settings.property}` as BasesPropertyId,
			iconColorProperty: `note.${settings.colorProperty}` as BasesPropertyId,
			folderIconSource: settings.folderSource, folderIconRules: parseFolderIconRules(settings.folderRules),
			inheritFolderIcons: settings.inheritFolders,
		};
		const links = new Set<HTMLElement>();
		for (const root of roots) {
			if (!root.isConnected) continue;
			if (root.matches(LINK)) links.add(root as HTMLElement);
			root.querySelectorAll<HTMLElement>(LINK).forEach(link => links.add(link));
		}
		for (const link of links) this.decorate(link, appearance);
	}

	private watchNavigator(enabled: boolean): void {
		const api = enabled ? getNotebookNavigatorApi(this.app) : null;
		if (api === this.navigatorApi) return;
		this.navigatorCleanup?.(); this.navigatorCleanup = null; this.navigatorApi = api;
		if (!api) return;
		const refresh = () => { invalidateNotebookNavigatorIconCache(this.app); this.refresh(); };
		const refs = [api.on('folder-changed', refresh), api.on('storage-ready', refresh)];
		this.navigatorCleanup = () => refs.forEach(ref => api.off(ref));
	}

	private decorate(link: HTMLElement, appearance: CollectionAppearanceConfig): void {
		if (!link.closest(TABLE) || link.closest('[contenteditable="true"]')) return;
		const href = link.dataset.href ?? link.getAttribute('href') ?? '';
		const rowFile = link.closest('.bases-tr')?.querySelector<HTMLElement>('[data-property="file.name"] .internal-link');
		const source = link.closest<HTMLElement>('[data-source-path]')?.dataset.sourcePath ?? rowFile?.dataset.href ?? '';
		const file = this.app.metadataCache.getFirstLinkpathDest(href, source);
		let button = this.buttons.get(link);
		if (!(file instanceof TFile) || file.extension !== 'md') {
			button?.remove(); this.buttons.delete(link); return;
		}
		if (!button?.isConnected) {
			button = link.ownerDocument.createElement('button');
			button.className = 'views-table-note-icon clickable-icon'; button.type = 'button';
			link.before(button); this.buttons.set(link, button); this.ownedButtons.add(button);
		}
		button.dataset.file = file.path;
		button.setAttribute('aria-label', `Change icon for ${file.basename}`);
		button.title = `Change icon for ${file.basename}`;
		const resolved = resolveFileIcons(this.app, file, appearance);
		if (!resolved.includes('file-text')) resolved.push('file-text');
		// The fallback glyph counts as an icon here, so a note with only a
		// background color still gets its colored tile.
		const icons = withIconColor(resolved, readRawFrontmatter(this.app, file, appearance.iconColorProperty ?? ''));
		const signature = JSON.stringify([file.path, icons]);
		if (this.signatures.get(button) === signature) return;
		// Swap the paint target. An older asynchronous font lookup can then only
		// finish into its detached span, never overwrite this file's new icon.
		button.replaceChildren();
		const glyph = button.ownerDocument.createElement('span');
		glyph.className = 'views-table-note-icon-glyph'; glyph.setAttribute('aria-hidden', 'true');
		button.append(glyph); renderCollectionIcon(glyph, icons, this.app);
		this.signatures.set(button, signature);
	}
}
