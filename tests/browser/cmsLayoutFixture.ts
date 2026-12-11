import { CmsRenderer, type CmsModel } from '../../src/cms/CmsRenderer';

const proto = HTMLElement.prototype as any;
proto.createEl = function(tag: string, options: any = {}) {
	const el = document.createElement(tag);
	if (options.cls) el.className = options.cls;
	if (options.text) el.textContent = options.text;
	if (options.type) el.setAttribute('type', options.type);
	for (const [key, value] of Object.entries(options.attr ?? {})) el.setAttribute(key, String(value));
	this.append(el); return el;
};
proto.createDiv = function(options: any) { return this.createEl('div', options); };
proto.createSpan = function(options: any) { return this.createEl('span', options); };
proto.empty = function() { this.replaceChildren(); };
proto.setText = function(text: string) { this.textContent = text; };
proto.setAttr = function(key: string, value: string) { this.setAttribute(key, value); };
proto.toggleClass = function(name: string, value: boolean) { this.classList.toggle(name, value); };
proto.addClass = function(name: string) { this.classList.add(name); };
proto.removeClass = function(name: string) { this.classList.remove(name); };
Object.defineProperty(proto, 'win', { get() { return window; } });

const model: CmsModel = {
	groups: [{ key: 'all', rows: Array.from({ length: 40 }, (_, i) => ({ key: String(i), path: `Note ${i}.md`, title: `Note ${i} ${'long title '.repeat(20)}`, icons: [], selected: false })) }],
	columns: ['Status', 'Tags', 'Description'].map(id => ({ id, label: id, storedWidth: 160 })),
	showGroupHeadings: false, titleLabel: 'Note', titleColumnWidth: 180, density: 'comfortable', pageSize: 0,
	emptyNotice: '', selectedOnPage: 0, totalOnPage: 40,
	footer: { summary: '40 notes', hasSelection: false, propertiesLabel: 'Properties', selectAllLabel: 'Select all' },
};
const renderer = new CmsRenderer(document.getElementById('app')!, {
	open() {}, menu() {}, renderIcon() {}, onToggleRow() {}, onToggleAllOnPage() {}, onOpenProperties() {}, onClearSelection() {}, onSelectAllMatching() {}, onOpenHistory() {},
	renderProperties(row) {
		for (let i = 0; i < 3; i++) {
			const cell = row.createDiv({ cls: `views-cms-prop views-property-value ${i === 0 ? 'is-boolean is-checked' : i === 1 ? 'is-list' : 'is-text'}` });
			if (i === 0) {
				const label = cell.createEl('label', { cls: 'views-property-checkbox' });
				const input = label.createEl('input', { type: 'checkbox', attr: { 'aria-label': 'Status' } }); input.checked = true;
				label.createSpan({ cls: 'views-property-toggle', attr: { 'aria-hidden': 'true' } });
				label.createSpan({ cls: 'views-property-value-text', text: 'Yes' });
				continue;
			}
			for (let n = 0; n < (i === 1 ? 3 : 1); n++) cell.createSpan({ cls: 'views-property-pill', text: `${i === 1 ? 'Tag' : 'Value'} ${'very-long-value-'.repeat(20)}` });
		}
		return true;
	},
});
renderer.update(model);
(window as any).cmsLayout = { width(value: number) { model.columns[0]!.storedWidth = value; renderer.update(model); } };
