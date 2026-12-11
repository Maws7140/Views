import { Modal, Setting, type App, type BasesPropertyId, type BasesSortConfig, type QueryController } from 'obsidian';
import type { BasesFilterConfig, NavigatorSection } from './navigatorModel';

interface NativeFilterBuilder {
	updateQuery(save: (filters: BasesFilterConfig | null) => void, viewConfig: unknown, filters: unknown): void;
}
interface NativeQueryController extends QueryController {
	viewName: string;
	query: { clone(): NativeQuery; getViewConfig(name: string): { filters?: unknown } };
	filterMenu?: { viewFilterBuilder?: { constructor: new(app: App, host: HTMLElement, controller: QueryController) => NativeFilterBuilder } };
}
interface NativeQuery {
	setViewFilters(name: string, filters: BasesFilterConfig | null): void;
	getViewConfig(name: string): { filters?: unknown };
}

/** Edits a private draft; only Save updates the base configuration. */
export class SectionEditor extends Modal {
	private readonly draft: NavigatorSection[];
	constructor(app: App, sections: NavigatorSection[], private readonly properties: Record<string, string>,
		private readonly controller: QueryController, private readonly save: (sections: NavigatorSection[]) => void) {
		super(app); this.draft = sections.map(section => ({ ...section }));
	}
	onOpen(): void { this.setTitle('Customize List+'); this.draw(); }
	private draw(): void {
		this.contentEl.empty();
		this.contentEl.createEl('p', { text: 'Each section filters and sorts notes already included by the outer Base. Filters use the same builder and expression format as Bases.' });
		this.draft.forEach((section, index) => {
			const card = this.contentEl.createDiv({ cls: 'views-nav-section-editor' });
			new Setting(card).setName('Section name').addText(input => input.setValue(section.name).onChange(value => { section.name = value; }));
			this.renderFilter(card, section);
			this.renderSort(card, section);
			new Setting(card).setName('Result limit').setDesc('Maximum notes in this section. Leave empty to show all matches.')
				.addText(input => {
					input.inputEl.type = 'number'; input.inputEl.min = '1'; input.inputEl.step = '1';
					input.setPlaceholder('All').setValue(section.limit?.toString() ?? '').onChange(value => {
						const parsed = Number(value); section.limit = value.trim() && Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : undefined;
					});
				});
			new Setting(card).addButton(button => button.setButtonText('Move up').setDisabled(index === 0).onClick(() => { [this.draft[index - 1], this.draft[index]] = [this.draft[index], this.draft[index - 1]]; this.draw(); }))
				.addButton(button => button.setButtonText('Move down').setDisabled(index === this.draft.length - 1).onClick(() => { [this.draft[index + 1], this.draft[index]] = [this.draft[index], this.draft[index + 1]]; this.draw(); }))
				.addButton(button => button.setButtonText('Remove').onClick(() => { this.draft.splice(index, 1); this.draw(); }));
		});
		new Setting(this.contentEl).addButton(button => button.setButtonText('Add section').onClick(() => {
			this.draft.push({ id: `section-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: 'New section', filters: null, sort: [], limit: undefined }); this.draw();
		})).addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(button => button.setButtonText('Save sections').setCta().onClick(() => {
				if (this.draft.some(s => !s.name.trim())) {
					this.contentEl.createDiv({ text: 'Give each section a name.', attr: { role: 'alert' } }); return;
				}
				this.save(this.draft.map(s => ({ ...s, name: s.name.trim() }))); this.close();
			}));
	}
	private renderFilter(card: HTMLElement, section: NavigatorSection): void {
		const heading = card.createEl('h5', { text: 'Filter' });
		heading.addClass('setting-item-heading');
		const runtime = this.controller as NativeQueryController;
		const Builder = runtime.filterMenu?.viewFilterBuilder?.constructor;
		if (!Builder || !runtime.query?.clone || !runtime.viewName) {
			card.createEl('p', { cls: 'setting-item-description', text: 'The native Bases filter builder is unavailable in this Obsidian version.' });
			return;
		}
		const query = runtime.query.clone();
		query.setViewFilters(runtime.viewName, section.filters ?? null);
		const builder = new Builder(this.app, card, this.controller);
		builder.updateQuery(filters => { section.filters = filters; section.source = 'all'; }, query.getViewConfig(runtime.viewName), query.getViewConfig(runtime.viewName).filters);
	}
	private renderSort(card: HTMLElement, section: NavigatorSection): void {
		card.createEl('h5', { text: 'Sort by', cls: 'setting-item-heading' });
		const sorts = section.sort ?? (section.sort = []);
		sorts.forEach((sort, index) => new Setting(card)
			.addDropdown(input => {
				input.addOption('', 'Choose property').addOptions(this.properties);
				if (sort.property && !(sort.property in this.properties)) input.addOption(sort.property, sort.property);
				input.setValue(sort.property).onChange(value => { sort.property = value as BasesPropertyId; });
			})
			.addDropdown(input => input.addOptions({ ASC: 'Ascending', DESC: 'Descending' }).setValue(sort.direction)
				.onChange(value => { sort.direction = value as BasesSortConfig['direction']; }))
			.addButton(button => button.setIcon('trash-2').setTooltip('Remove sort').onClick(() => { sorts.splice(index, 1); this.draw(); })));
		new Setting(card).addButton(button => button.setButtonText('Add sort').onClick(() => {
			sorts.push({ property: 'file.name', direction: 'ASC' }); this.draw();
		}));
	}
	onClose(): void { this.contentEl.empty(); }
}
