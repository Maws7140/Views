import { TFile, parseYaml, stringifyYaml, type App } from 'obsidian';
import { planWorkflow, readWorkflow, safeVaultPath, type NoteSnapshot, type FileChange, type WorkflowPlan, type Workflow, type WorkflowStep } from './model';
import { runDesktop } from './desktop';

export interface ActionRecord { date: string; name: string; results: string[]; undo: FileChange[] }
export interface ActionProvider { id: string; name: string; plan(notes: readonly NoteSnapshot[]): Promise<WorkflowStep[]> }
export class CmsWorkflowService {
	busy = false;
	private providers = new Map<string, ActionProvider>();
	private context: NoteSnapshot[] = [];
	private active: AbortController | null = null;
	cancelActive(): void { this.active?.abort(); }
	/** Capture synchronously in a command callback before awaiting other work. */
	getSelectedNotes(): NoteSnapshot[] { return this.context.map(n => ({ ...n })); }
	constructor(private readonly app: App, private readonly storage: string) {}
	register(provider: ActionProvider): () => void {
		if (this.providers.has(provider.id)) throw new Error(`Duplicate CMS provider: ${provider.id}`);
		this.providers.set(provider.id, provider); return () => { if (this.providers.get(provider.id) === provider) this.providers.delete(provider.id); };
	}
	list(): ActionProvider[] { return [...this.providers.values()]; }
	async snapshots(paths: readonly string[]): Promise<NoteSnapshot[]> {
		const notes: NoteSnapshot[] = []; let size = 0;
		for (const path of new Set(paths)) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile) || file.extension !== 'md') throw new Error(`Missing or non-Markdown selection: ${path}`);
			safeVaultPath(path);
			if (file.stat.size > 2_000_000) throw new Error(`Note too large for a bulk snapshot: ${path}`);
			const content = await this.app.vault.read(file); size += content.length;
			if (size > 10_000_000) throw new Error('Selection exceeds the 10 MB snapshot limit. Select fewer notes.');
			notes.push({ path, content });
		}
		return notes;
	}
	plan(notes: NoteSnapshot[], workflow: Workflow): WorkflowPlan {
		return planWorkflow(notes, readWorkflow(workflow), this.app.vault.getAllLoadedFiles().map(f => f.path), (source, step) => {
			const header = source.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
			if (!header && /^\uFEFF?---\r?\n/.test(source)) throw new Error('Malformed frontmatter; repair it before running property workflows.');
			const data = header ? parseYaml(header[1]) ?? {} : {};
			if (typeof data !== 'object' || Array.isArray(data)) throw new Error('Frontmatter is not a property map.');
			const property = step.property.replace(/^note\./, '');
			if (step.remove) delete data[property]; else data[property] = step.value ?? null;
			const eol = source.includes('\r\n') ? '\r\n' : '\n';
			return '---' + eol + stringifyYaml(data).trimEnd().replace(/\r?\n/g, eol) + eol + '---' + eol + source.slice(header?.[0].length ?? 0);
		}, source => {
			const header = source.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
			const data = header ? parseYaml(header[1]) : {};
			return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
		});
	}
	async history(): Promise<ActionRecord[]> {
		if (!await this.app.vault.adapter.exists(this.storage)) return [];
		const records = JSON.parse(await this.app.vault.adapter.read(this.storage));
		if (!Array.isArray(records)) throw new Error('Action history is invalid.');
		for (const record of records) {
			if (!record || typeof record.date !== 'string' || typeof record.name !== 'string' || !Array.isArray(record.results) || record.results.some((r: unknown) => typeof r !== 'string') || !Array.isArray(record.undo)) throw new Error('Action history record is invalid.');
			for (const change of record.undo) {
				if (!change || !['update', 'create', 'trash'].includes(change.kind) || typeof change.path !== 'string' || typeof change.destination !== 'string' || (change.before !== null && typeof change.before !== 'string') || (change.after !== null && typeof change.after !== 'string')) throw new Error('Action undo record is invalid.');
			}
		}
		return records;
	}
	private async record(record: ActionRecord): Promise<void> {
		const records = [record, ...await this.history()].slice(0, 20);
		// Reports survive; older full-content undo snapshots are pruned first.
		while (JSON.stringify(records).length > 5_000_000) {
			const oldest = [...records].reverse().find(r => r.undo.length);
			if (!oldest) break;
			oldest.undo = []; oldest.results.push('Undo snapshot pruned by the 5 MB history limit.');
		}
		await this.app.vault.adapter.write(this.storage, JSON.stringify(records));
	}
	private async parent(path: string): Promise<void> {
		const parts = path.split('/'); parts.pop();
		let parent = '';
		for (const part of parts) { parent += (parent ? '/' : '') + part; if (!this.app.vault.getAbstractFileByPath(parent)) await this.app.vault.createFolder(parent); }
	}
	async apply(name: string, plan: WorkflowPlan, notes: NoteSnapshot[], signal: AbortSignal, report: (text: string) => void): Promise<ActionRecord> {
		if (this.busy) throw new Error('Another CMS workflow is running.');
		this.busy = true;
		const upstream = signal;
		this.active = new AbortController();
		const abort = () => this.active?.abort();
		upstream.addEventListener('abort', abort, { once: true });
		if (upstream.aborted) this.active.abort();
		signal = this.active.signal;
		const record: ActionRecord = { date: new Date().toISOString(), name, results: [], undo: [] };
		const log = (text: string) => { record.results.push(text); report(text); };
		try {
			await this.history(); // Refuse to mutate if existing history cannot be read.
			for (const change of plan.changes) {
				if (signal.aborted) { log('Stopped before next file. Completed operations remain applied.'); break; }
				try {
					safeVaultPath(change.path); safeVaultPath(change.destination);
					const file = this.app.vault.getAbstractFileByPath(change.path);
					if (change.kind === 'create') {
						if (this.app.vault.getAbstractFileByPath(change.destination)) throw new Error('Destination exists.');
						await this.parent(change.destination); await this.app.vault.create(change.destination, change.after!);
						record.undo.unshift({ kind: 'trash', path: change.destination, destination: change.destination, before: change.after, after: null });
					} else {
						if (!(file instanceof TFile) || await this.app.vault.read(file) !== change.before) throw new Error('Source changed since preview.');
						if (change.kind === 'trash') {
							await this.app.fileManager.trashFile(file);
							record.undo.unshift({ kind: 'create', path: change.path, destination: change.path, before: null, after: change.before });
						} else {
							if (change.path !== change.destination && this.app.vault.getAbstractFileByPath(change.destination)) throw new Error('Destination exists.');
							if (change.path !== change.destination) {
								if (change.after !== change.before) {
									await this.app.vault.process(file, current => { if (current !== change.before) throw new Error('Concurrent edit detected.'); return change.after!; });
									record.undo.unshift({ kind: 'update', path: change.path, destination: change.path, before: change.after, after: change.before });
								}
								await this.parent(change.destination); await this.app.fileManager.renameFile(file, change.destination);
								// Obsidian can rewrite links during rename. Capture its actual resulting content.
								const moved = await this.app.vault.read(file);
								record.undo.unshift({ kind: 'update', path: change.destination, destination: change.path, before: moved, after: moved });
							} else {
								await this.app.vault.process(file, current => { if (current !== change.before) throw new Error('Concurrent edit detected.'); return change.after!; });
								record.undo.unshift({ kind: 'update', path: change.path, destination: change.path, before: change.after, after: change.before });
							}
						}
					}
					log(`Applied ${change.kind}: ${change.path}${change.destination !== change.path ? ' → ' + change.destination : ''}`);
				} catch (error) { log(`Failed/skipped ${change.path}: ${String(error)}`); break; }
			}
			for (const command of plan.commands) {
				if (signal.aborted) break;
				try {
					// Commands get the reviewed snapshot only; fail rather than silently changing their target context.
					const current = await this.snapshots(plan.selectedPaths);
					if (JSON.stringify(current) !== JSON.stringify(notes)) throw new Error('Selection changed since preview.');
					const targets = command.paths ? notes.filter(n => command.paths!.includes(n.path)) : notes;
					if (command.kind === 'obsidian-command') {
						if (command.each) throw new Error('Obsidian command completion is not awaitable. Run once, or select a single note.');
						const commands = (this.app as unknown as { commands?: { executeCommandById(id: string): boolean } }).commands;
						if (!commands) throw new Error('Obsidian command API unavailable in this version.');
						if (targets.length === 1) {
							const target = this.app.vault.getAbstractFileByPath(targets[0].path);
							if (target instanceof TFile) await this.app.workspace.getLeaf(false).openFile(target);
						}
						this.context = targets;
						try { if (!commands.executeCommandById(command.id)) throw new Error('Command missing or unavailable.'); }
						finally { this.context = []; }
						log(`Dispatched Obsidian command ${command.id}. Completion/effects are managed by that plugin; not undoable.`);
						// Native API returns dispatch status, not an awaitable completion. Never chain blindly.
						break;
					} else {
						await runDesktop(this.app, command, targets, signal, report); log(`Completed executable: ${command.executable} (not undoable).`);
					}
				} catch (error) { log(`Command failed: ${String(error)}`); break; }
			}
			await this.record(record); return record;
		} finally { upstream.removeEventListener('abort', abort); this.active = null; this.busy = false; }
	}
}
