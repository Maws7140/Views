import { BasesView, TFile, setIcon, type BasesEntry, type BasesPropertyId, type QueryController, type ViewOption } from 'obsidian';
import type ViewsPlugin from './main';
import { iconViewOptions, readAppearanceConfig, renderCollectionIcon, resolveEntryIcons } from './collection/appearance';
import { EntryInteractions } from './ui/EntryInteractions';
import { stringifyValue } from './logic/graphModel';
import { applySectionLimit, inSection, readSections, stringList, type BasesFilterConfig, type NavigatorSection } from './navigator/navigatorModel';
import { SectionEditor } from './navigator/SectionEditor';
import { markIconPickable, stampIconPickProperties } from './ui/iconPickTarget';

export const NavigatorViewType = 'views-navigator';
interface SectionRows { id: string; name: string; entries: BasesEntry[] }

export class NavigatorView extends BasesView {
	type = NavigatorViewType;
	private readonly host: HTMLElement;
	private readonly list: HTMLElement;
	private readonly detach: () => void;
	private readonly controller: QueryController;
	private query = '';
	constructor(_plugin: ViewsPlugin, controller: QueryController, container: HTMLElement) {
		super(controller);
		this.controller = controller;
		this.host = container.createDiv({ cls: 'views-nav-host' });
		const toolbar = this.host.createDiv({ cls: 'views-nav-toolbar' });
		const search = toolbar.createEl('input', { type: 'search', placeholder: 'Find a note…', attr: { 'aria-label': 'Search List+' } });
		this.registerDomEvent(search, 'input', () => { this.query = search.value; this.draw(); });
		const customize = toolbar.createEl('button', { attr: { 'aria-label': 'Customize sections', title: 'Customize sections' } });
		setIcon(customize, 'lucide-settings-2');
		this.registerDomEvent(customize, 'click', () => this.customize());
		this.list = this.host.createDiv({ cls: 'views-nav-sections', attr: { role: 'navigation', 'aria-label': 'Base notes' } });
		this.detach = new EntryInteractions(this.app, { resolve: event => {
			const row = (event.target as HTMLElement)?.closest<HTMLElement>('[data-nav-path]');
			const file = row?.dataset.navPath ? this.app.vault.getAbstractFileByPath(row.dataset.navPath) : null;
			return row && file instanceof TFile ? { el: row, file } : null;
		} }).attach(this.list);
		this.registerEvent(this.app.workspace.on('file-open', () => this.updateActive()));
	}
	static getViewOptions(): ViewOption[] {
		return [
			{ type: 'dropdown', key: 'navigatorDensity', displayName: 'Density', default: 'comfortable', options: { compact: 'Compact', comfortable: 'Comfortable' } },
			{ type: 'toggle', key: 'navigatorFavorites', displayName: 'Show favorites', default: true },
			{ type: 'toggle', key: 'navigatorCounts', displayName: 'Show section counts', default: true },
			iconViewOptions(),
		];
	}
	onDataUpdated(): void { this.draw(); }
	onunload(): void { this.detach(); this.host.remove(); }
	private entryValues(entry: BasesEntry, property: string): string[] {
		const raw = entry.getValue(property as BasesPropertyId);
		// Bases list values wrap their children in .value; scalars use toString().
		const values = raw && typeof raw === 'object' && 'value' in raw ? (raw as { value: unknown }).value : raw;
		return Array.isArray(values) ? values.map(stringifyValue) : [stringifyValue(raw)];
	}
	private sections(): SectionRows[] {
		const custom = readSections(this.config.get('navigatorSections'));
		if (custom === null) return (this.data?.groupedData ?? []).map(group => ({
			id: `group:${stringifyValue(group.key)}`, name: stringifyValue(group.key) || 'Notes', entries: group.entries,
		}));
		return custom.map(section => {
			const matches = this.sectionPredicate(section);
			let entries = (this.data?.data ?? []).filter(matches);
			this.sortSection(entries, section);
			entries = applySectionLimit(entries, section.limit);
			return { id: section.id, name: section.name, entries };
		});
	}
	private sectionPredicate(section: NavigatorSection): (entry: BasesEntry) => boolean {
		if (!('filters' in section)) return entry => inSection({ file: entry.file, value: property => this.entryValues(entry, property) }, section);
		if (!section.filters) return () => true;
		try {
			const runtime = this.controller as QueryController & { viewName: string; query: { clone(): { setViewFilters(name: string, filters: BasesFilterConfig): void; getViewConfig(name: string): { filters?: { test(entry: BasesEntry): boolean } } } } };
			const query = runtime.query.clone();
			query.setViewFilters(runtime.viewName, section.filters);
			const filter = query.getViewConfig(runtime.viewName).filters;
			return entry => filter?.test(entry) ?? true;
		} catch { return () => false; }
	}
	private sortSection(entries: BasesEntry[], section: NavigatorSection): void {
		const sorts = section.sort ?? [];
		if (!sorts.length) return;
		const original = new Map(entries.map((entry, index) => [entry.file.path, index]));
		const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
		entries.sort((a, b) => {
			for (const sort of sorts) {
				const left = a.getValue(sort.property)?.toString() ?? '';
				const right = b.getValue(sort.property)?.toString() ?? '';
				const compared = collator.compare(left, right);
				if (compared) return sort.direction === 'DESC' ? -compared : compared;
			}
			return original.get(a.file.path)! - original.get(b.file.path)!;
		});
	}
	private draw(): void {
		const focusedPath = (this.host.ownerDocument.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-nav-path]')?.dataset.navPath;
		const focusedPin = (this.host.ownerDocument.activeElement as HTMLElement | null)?.classList.contains('views-nav-pin');
		const scroll = this.list.scrollTop;
		this.list.empty();
		this.host.toggleClass('is-compact', this.config.get('navigatorDensity') === 'compact');
		const pinned = new Set(stringList(this.config.get('navigatorPins')));
		const collapsed = new Set(stringList(this.config.get('navigatorCollapsed')));
		const query = this.query.trim().toLocaleLowerCase();
		const matches = (entry: BasesEntry) => !query || entry.file.path.toLocaleLowerCase().includes(query);
		const sections = this.sections();
		if (this.config.get('navigatorFavorites') !== false) sections.unshift({ id: 'favorites', name: 'Favorites', entries: (this.data?.data ?? []).filter(e => pinned.has(e.file.path)) });
		const appearance = readAppearanceConfig(this.config);
		stampIconPickProperties(this.host, appearance);
		let shown = 0;
		for (const section of sections) {
			const entries = section.entries.filter(matches);
			if (query && entries.length === 0) continue;
			shown += entries.length;
			const block = this.list.createDiv({ cls: 'views-nav-section' });
			const closed = !query && collapsed.has(section.id);
			const heading = block.createEl('button', { cls: 'views-nav-heading', attr: { 'aria-expanded': String(!closed) } });
			setIcon(heading.createSpan({ cls: 'views-nav-chevron' }), closed ? 'lucide-chevron-right' : 'lucide-chevron-down');
			heading.createSpan({ text: section.name });
			if (this.config.get('navigatorCounts') !== false) heading.createSpan({ cls: 'views-nav-count', text: String(entries.length) });
			heading.addEventListener('click', () => {
				if (query) return;
				if (collapsed.has(section.id)) collapsed.delete(section.id); else collapsed.add(section.id);
				this.config.set('navigatorCollapsed', [...collapsed]); this.draw();
				Array.from(this.list.querySelectorAll<HTMLElement>('.views-nav-heading')).find(el => el.dataset.sectionId === section.id)?.focus();
			});
			heading.dataset.sectionId = section.id;
			if (closed) continue;
			if (entries.length === 0) block.createDiv({ cls: 'views-nav-empty', text: section.id === 'favorites' ? 'Pin notes to keep them here.' : 'No matching notes.' });
			for (const entry of entries) {
				const row = block.createDiv({ cls: 'views-nav-row', attr: { tabindex: '0', role: 'link', 'aria-label': entry.file.basename, title: entry.file.path } });
				row.dataset.navPath = entry.file.path;
				const icons = resolveEntryIcons(this.app, entry, appearance);
				if (icons.length) {
					const iconEl = row.createSpan({ cls: 'views-nav-icon' });
					markIconPickable(iconEl, entry.file.path);
					renderCollectionIcon(iconEl, icons, this.app);
				}
				else if (appearance.showIcons) setIcon(row.createSpan({ cls: 'views-nav-icon' }), 'lucide-file-text');
				row.createSpan({ cls: 'views-nav-title', text: entry.file.basename });
				const isPinned = pinned.has(entry.file.path);
				const pin = row.createEl('button', { cls: 'views-nav-pin', attr: { 'aria-label': `${isPinned ? 'Unpin' : 'Pin'} ${entry.file.basename}`, 'aria-pressed': String(isPinned) } });
				setIcon(pin, 'lucide-pin');
				pin.addEventListener('click', event => {
					event.stopPropagation();
					if (pinned.has(entry.file.path)) pinned.delete(entry.file.path); else pinned.add(entry.file.path);
					this.config.set('navigatorPins', [...pinned]); this.draw();
				});
			}
		}
		if (query && shown === 0) this.list.createDiv({ cls: 'views-nav-empty', text: 'No notes match your search.' });
		if (sections.length === 0) this.list.createDiv({ cls: 'views-nav-empty', text: 'Add a section using Customize sections.' });
		this.updateActive();
		this.list.scrollTop = scroll;
		if (focusedPath) {
			const row = Array.from(this.list.querySelectorAll<HTMLElement>('[data-nav-path]')).find(el => el.dataset.navPath === focusedPath);
			(focusedPin ? row?.querySelector<HTMLElement>('.views-nav-pin') : row)?.focus({ preventScroll: true });
		}
	}
	private updateActive(): void {
		const path = this.app.workspace.getActiveFile()?.path;
		for (const row of Array.from(this.list.querySelectorAll<HTMLElement>('[data-nav-path]'))) {
			row.toggleClass('is-active', row.dataset.navPath === path);
			if (row.dataset.navPath === path) row.setAttribute('aria-current', 'page'); else row.removeAttribute('aria-current');
		}
	}
	private customize(): void {
		const saved = readSections(this.config.get('navigatorSections'));
		const sections: NavigatorSection[] = saved ?? [{ id: 'notes', name: 'Notes', filters: null, sort: [] }];
		const properties = Object.fromEntries(this.allProperties.map(property => [property, this.config.getDisplayName(property)]));
		new SectionEditor(this.app, sections, properties, this.controller, result => { this.config.set('navigatorSections', result); this.draw(); }).open();
	}
}
