import { ExploreView } from '../../src/ExploreView';
import { MatrixView } from '../../src/MatrixView';
import { TFile } from './obsidianMock';
import { CmsWorkbench } from '../../src/cms/workflows/Workbench';
import { CmsWorkflowService } from '../../src/cms/workflows/service';

const proto = HTMLElement.prototype as any;
Object.defineProperty(proto, 'win', { get() { return this.ownerDocument.defaultView; } });
proto.createEl = function(tag: string, options: any = {}) {
	const el = document.createElement(tag);
	if (options.cls) el.className = options.cls;
	if (options.text) el.textContent = options.text;
	for (const [key, value] of Object.entries(options.attr ?? {})) el.setAttribute(key, String(value));
	for (const key of ['type', 'placeholder']) if (options[key]) el.setAttribute(key, options[key]);
	this.append(el); return el;
};
proto.createDiv = function(options: any) { return this.createEl('div', options); };
proto.createSpan = function(options: any) { return this.createEl('span', options); };
proto.empty = function() { this.replaceChildren(); };
proto.setText = function(text: string) { this.textContent = text; };
proto.appendText = function(text: string) { this.append(document.createTextNode(text)); };
proto.toggleClass = function(name: string, value: boolean) { this.classList.toggle(name, value); };
proto.addClass = function(name: string) { this.classList.add(name); };

const w = window as any; w.notices = [];
const files = Array.from({ length: 3000 }, (_, i) => new TFile(`Notes/Idea ${String(i + 1).padStart(4, '0')}.md`));
const frontmatter = new Map(files.map((f, i) => [f.path, { status: ['Idea', 'Doing', 'Done'][i % 3], project: ['Personal', 'Work', 'Learning'][Math.floor(i / 3) % 3], score: i % 11, saved: false, favorite: false }]));
const contents = new Map(files.map(f => [f.path, `# ${f.basename}\nA note from your knowledge collection.\n${'Explore gives your notes room to breathe. Read, save, or add a thought without leaving the feed.\n'.repeat(15)}`]));
const historyStore = new Map<string, string>();
const entries = files.map(file => ({ file, getValue(property: string) {
	if (property === 'file.name') return file.basename;
	return { value: (frontmatter.get(file.path) as any)?.[property.replace('note.', '')], toString() { return String(this.value ?? ''); } };
}}));
const app = {
	vault: {
		adapter: { exists: async (p: string) => historyStore.has(p), read: async (p: string) => historyStore.get(p), write: async (p: string, text: string) => { historyStore.set(p, text); } },
		read: async (file: TFile) => contents.get(file.path),
		getAllLoadedFiles: () => files,
		create: async (path: string, text: string) => { const file = new TFile(path); files.push(file); contents.set(path, text); return file; },
		createFolder: async () => {},
		cachedRead: async (file: TFile) => contents.get(file.path),
		getAbstractFileByPath: (path: string) => files.find(f => f.path === path),
		process: async (file: TFile, cb: (source: string) => string) => { contents.set(file.path, cb(contents.get(file.path)!)); },
	},
	metadataCache: { getFileCache: (file: TFile) => ({ frontmatter: frontmatter.get(file.path) }) },
	fileManager: { processFrontMatter: async (file: TFile, cb: (fm: any) => void) => {
		const copy = { ...frontmatter.get(file.path) }; cb(copy); frontmatter.set(file.path, copy as any);
		setTimeout(() => w.activeView?.onDataUpdated(), 0);
	} },
	workspace: { getLeaf: () => ({ openFile: async (file: TFile) => { w.opened = file.path; } }) },
};
let settings: Record<string, unknown> = {};
const config = {
	get: (key: string) => settings[key], set: (key: string, value: unknown) => settings[key] = value,
	getAsPropertyId: (key: string) => settings[key] ?? null,
	getOrder: () => ['file.name', 'note.project', 'note.status'], getDisplayName: (key: string) => key.replace(/^(note|file)\./, ''),
};
w.fixture = {
	cms() { new CmsWorkbench(app as any, new CmsWorkflowService(app as any, 'history.json'), config as any, files.slice(0, 2).map(f => f.path), () => {}).open(); },
	show(kind: string, options: Record<string, unknown> = {}) {
		w.activeView?.unload(); settings = options;
		const host = document.getElementById('app')!; host.replaceChildren();
		const controller = { app, config, data: { data: entries } };
		w.activeView = kind === 'explore' ? new ExploreView(controller as any, host) : new MatrixView(controller as any, host);
		w.activeView.load(); w.activeView.onDataUpdated();
	},
	set(options: Record<string, unknown>) { Object.assign(settings, options); w.activeView.onDataUpdated(); },
	frontmatter: (index: number) => frontmatter.get(files[index].path),
	content: (index: number) => contents.get(files[index].path),
	settings: () => settings,
	filter(count: number) { w.activeView.data = { data: entries.slice(0, count) }; w.activeView.onDataUpdated(); },
};
