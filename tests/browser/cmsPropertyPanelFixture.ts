import { CmsPropertyPanel } from '../../src/cms/CmsPropertyPanel';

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
proto.setAttr = function(key: string, value: string) { this.setAttribute(key, value); };
proto.addClass = function(...names: string[]) { this.classList.add(...names); };
proto.removeClass = function(...names: string[]) { this.classList.remove(...names); };

const app = {
	metadataTypeManager: {
		getTypeInfo(key: string) {
			const list = key === 'tags';
			return { inferred: {
				type: list ? 'multitext' : 'text', icon: list ? 'lucide-list' : 'lucide-text',
				render(host: HTMLElement, value: unknown, context: any) {
					const input = host.createEl('input', { cls: list ? 'metadata-input-longtext' : 'metadata-input-longtext', attr: { type: 'text' } });
					input.value = Array.isArray(value) ? value.join(', ') : String(value ?? '');
					input.addEventListener('change', () => context.onChange(input.value));
				},
			} };
		},
	},
};
const rows = [
	{ path: 'One.md', values: new Map<any, unknown>([['note.status', 'Draft'], ['note.tags', ['cms', 'draft']]]) },
	{ path: 'Two.md', values: new Map<any, unknown>([['note.status', 'Published'], ['note.tags', ['cms', 'draft']]]) },
];
const panel = new CmsPropertyPanel(app as any, {
	properties: ['note.status', 'note.tags'] as any,
	displayName: (property: string) => property.replace('note.', ''),
	rows, unavailable: [], selectedCount: 2,
	planAction: (_id: string, property: string, value: unknown) => ({ label: `Set ${property}`, changes: [{ path: 'One.md', property, before: null, after: value }], unchanged: [], skipped: [] }) as any,
	onPlan() {},
});
panel.open();
