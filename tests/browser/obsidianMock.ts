// Browser-only host adapter. The smoke test imports the actual production views.
// This is not a replacement for testing inside Obsidian.
export class TFile {
	stat = { size: 100 };
	extension = 'md'; basename: string;
	constructor(public path: string) { this.basename = path.replace(/\.md$/, '').split('/').pop()!; }
}
export class FileSystemAdapter {}
export const Keymap = { isModEvent: (event: MouseEvent) => event.ctrlKey || event.metaKey };
export class Menu {
	addItem(callback: (item: any) => void): this { callback({ setTitle() { return this; }, setIcon() { return this; }, setWarning() { return this; }, onClick() { return this; } }); return this; }
	addSeparator(): this { return this; }
	showAtMouseEvent(): void {}
}
export const Platform = { isDesktopApp: false };
export const parseYaml = JSON.parse;
export const stringifyYaml = JSON.stringify;
export class Component {
	children: Component[] = []; loaded = false; cleanups: (() => void)[] = [];
	addChild<T extends Component>(child: T): T { this.children.push(child); child.load(); return child; }
	removeChild(child: Component): void { child.unload(); this.children = this.children.filter(c => c !== child); }
	load(): void { this.loaded = true; }
	unload(): void { this.loaded = false; for (const c of [...this.children]) this.removeChild(c); for (const f of this.cleanups) f(); this.cleanups = []; (this as any).onunload?.(); }
	registerDomEvent(el: HTMLElement, name: string, callback: EventListener): void { el.addEventListener(name, callback); this.cleanups.push(() => el.removeEventListener(name, callback)); }
}
export class BasesView extends Component {
	app: any; config: any; data: any;
	constructor(controller: any) { super(); this.app = controller.app; this.config = controller.config; this.data = controller.data; }
}
export function setIcon(el: HTMLElement, icon: string): void { el.textContent = ({ heart: '♡', bookmark: '▱', 'message-circle': '◯', check: '✓' } as any)[icon] ?? '◇'; }
export class Notice { constructor(message: string) { (window as any).notices.push(message); } }
export class MarkdownRenderer {
	static async render(_app: any, markdown: string, el: HTMLElement): Promise<void> {
		await Promise.resolve();
		for (const line of markdown.split('\n')) {
			const p = document.createElement(line.startsWith('# ') ? 'h2' : 'p'); p.textContent = line.replace(/^# /, ''); el.append(p);
		}
	}
}
export class Modal {
	contentEl: HTMLElement; shell: HTMLElement;
	constructor(public app: any) { this.shell = document.createElement('section'); this.shell.className = 'mock-modal'; this.contentEl = document.createElement('div'); this.contentEl.className = 'modal-content'; this.shell.append(this.contentEl); }
	setTitle(title: string): void { this.shell.setAttribute('aria-label', title); }
	open(): void { document.body.append(this.shell); (this as any).onOpen?.(); }
	close(): void { (this as any).onClose?.(); this.shell.remove(); }
}
class Control {
	constructor(public el: HTMLInputElement | HTMLButtonElement | HTMLSelectElement) {}
	setPlaceholder(v: string): this { (this.el as HTMLInputElement).placeholder = v; return this; }
	setValue(v: string): this { this.el.value = v; return this; }
	setButtonText(v: string): this { this.el.textContent = v; return this; }
	setTooltip(v: string): this { this.el.title = v; return this; }
	setDisabled(v: boolean): this { this.el.disabled = v; return this; }
	setCta(): this { return this; }
	onClick(cb: () => void): this { this.el.addEventListener('click', cb); return this; }
	onChange(cb: (value: string) => void): this { this.el.addEventListener(this.el.tagName === 'SELECT' ? 'change' : 'input', () => cb(this.el.value)); return this; }
	addOption(value: string, label: string): this { const o = new Option(label, value); this.el.append(o); return this; }
	addOptions(options: Record<string, string>): this { for (const [v, l] of Object.entries(options)) this.addOption(v, l); return this; }
}
export class Setting {
	row: HTMLElement;
	constructor(host: HTMLElement) { this.row = document.createElement('div'); this.row.className = 'mock-setting'; host.append(this.row); }
	setName(text: string): this { const el = document.createElement('label'); el.textContent = text; this.row.append(el); return this; }
	setDesc(_text: string): this { return this; }
	private add(tag: string, cb: (c: Control) => void): this { const el = document.createElement(tag); this.row.append(el); cb(new Control(el as any)); return this; }
	addText(cb: (c: Control) => void): this { return this.add('input', cb); }
	addDropdown(cb: (c: Control) => void): this { return this.add('select', cb); }
	addButton(cb: (c: Control) => void): this { return this.add('button', cb); }
}
