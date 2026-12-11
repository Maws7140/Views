import { App, Component, Notice, TFile } from 'obsidian';
import { emptyIconRegistry, parseIconRegistry, type SemanticIconRegistry } from '../logic/semanticIcons';

export const ICON_REGISTRY_PATH = 'Meta/Views/Icon assignments.json';

/** Explicit choices are vault content, not another device-local plugin setting. */
export class IconRegistry extends Component {
	data = emptyIconRegistry();
	private writeQueue: Promise<void> = Promise.resolve();
	private readonly listeners = new Set<() => void>();
	private failedRead = false;
	private generation = 0;

	constructor(private readonly app: App) { super(); }

	async initialize(): Promise<void> { await this.reload(); }

	onload(): void {
		const changed = (file: { path: string }) => { if (file.path === ICON_REGISTRY_PATH) void this.reload(); };
		this.registerEvent(this.app.vault.on('create', changed));
		this.registerEvent(this.app.vault.on('modify', changed));
		this.registerEvent(this.app.vault.on('delete', changed));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { if (oldPath === ICON_REGISTRY_PATH || file.path === ICON_REGISTRY_PATH) void this.reload(); }));
	}

	subscribe(callback: () => void): () => void { this.listeners.add(callback); return () => this.listeners.delete(callback); }

	async reload(): Promise<void> {
		const generation = ++this.generation;
		try {
			const file = this.app.vault.getAbstractFileByPath(ICON_REGISTRY_PATH);
			const next = file instanceof TFile ? parseIconRegistry(await this.app.vault.read(file)) : emptyIconRegistry();
			if (generation !== this.generation) return;
			this.failedRead = false;
			if (JSON.stringify(next) === JSON.stringify(this.data)) return;
			this.data = next; this.notify();
		} catch (error) {
			console.error('[Views] Cannot read icon assignments. Keeping last valid assignments.', error);
			if (!this.failedRead) new Notice(`Views could not read ${ICON_REGISTRY_PATH}. The file will not be overwritten. ${error instanceof Error ? error.message : error}`);
			this.failedRead = true;
		}
	}

	update(change: (registry: SemanticIconRegistry) => void): Promise<void> {
		const run = async () => {
			let file = this.app.vault.getAbstractFileByPath(ICON_REGISTRY_PATH);
			if (!file) {
				for (const folder of ['Meta', 'Meta/Views']) {
					if (!this.app.vault.getAbstractFileByPath(folder)) {
						try { await this.app.vault.createFolder(folder); }
						catch (error) { if (!this.app.vault.getAbstractFileByPath(folder)) throw error; }
					}
				}
				try { file = await this.app.vault.create(ICON_REGISTRY_PATH, JSON.stringify(emptyIconRegistry(), null, 2) + '\n'); }
				catch (error) { file = this.app.vault.getAbstractFileByPath(ICON_REGISTRY_PATH); if (!file) throw error; }
			}
			if (!(file instanceof TFile)) throw new Error('The icon registry path is not a file.');
			// Re-read and merge atomically. Updating one assignment must not replace
			// another choice that arrived through sync while a picker was open.
			await this.app.vault.process(file, text => {
				const next = parseIconRegistry(text); change(next);
				return JSON.stringify(next, null, 2) + '\n';
			});
			await this.reload();
		};
		const result = this.writeQueue.then(run);
		this.writeQueue = result.catch(() => {});
		return result;
	}

	private notify(): void { for (const listener of this.listeners) listener(); }
}
