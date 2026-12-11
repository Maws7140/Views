import { Modal, Notice, Setting, type App, type BasesViewConfig } from 'obsidian';
import { readWorkflow, type Workflow, type WorkflowPlan, type NoteSnapshot } from './model';
import { CmsWorkflowService, type ActionRecord } from './service';
import { desktopAvailable } from './desktop';
import { runPlannerScript } from './script';
import { WORKFLOW_PRESETS } from './presets';
import { WorkflowVisualEditor } from './VisualEditor';

export class CmsWorkbench extends Modal {
	private editor!: WorkflowVisualEditor;
	private preset = Object.keys(WORKFLOW_PRESETS)[0];
	private controller = new AbortController();
	private closed = false;
	constructor(app: App, private readonly service: CmsWorkflowService, private readonly config: BasesViewConfig, private readonly paths: string[], private readonly refresh: () => void, private readonly initial?: Workflow) { super(app); }
	onOpen(): void {
		this.setTitle('CMS actions');
		this.contentEl.createEl('p', { text: `${this.paths.length} selected notes, including selection outside the current query. Nothing runs automatically. Preview fixes the target list before execution.` });
		new Setting(this.contentEl).setName('Start with').addDropdown(d => {
			for (const key of Object.keys(WORKFLOW_PRESETS)) d.addOption(key, key);
			d.onChange(value => this.preset = value);
		}).addButton(b => b.setButtonText('Load preset').onClick(() => this.setDraft(WORKFLOW_PRESETS[this.preset])));
		const saved = this.saved(); let savedIndex = '0';
		new Setting(this.contentEl).setName('Saved in this Base').addDropdown(d => {
			if (!saved.length) d.addOption('0', 'No saved workflows');
			for (const [i, w] of saved.entries()) d.addOption(String(i), w.name);
			d.onChange(value => savedIndex = value);
		}).addButton(b => b.setButtonText('Load').setDisabled(!saved.length).onClick(() => this.setDraft(saved[Number(savedIndex)])))
			.addButton(b => b.setButtonText('Remove saved').setDisabled(!saved.length).onClick(() => {
				try { const draft = this.draft(); const next = this.saved().filter(w => w.name !== saved[Number(savedIndex)].name); this.config.set('cmsWorkflows', next); this.reopen(draft); } catch (error) { new Notice(String(error)); }
			}));
		this.editor = new WorkflowVisualEditor(this.contentEl.createDiv(), this.initial ?? WORKFLOW_PRESETS[this.preset]);
		const commands = (this.app as unknown as { commands?: { listCommands?(): { id: string; name: string }[] } }).commands?.listCommands?.() ?? [];
		if (commands.length) new Setting(this.contentEl).setName('Use an Obsidian command').setDesc('Runs once. With one selected note, opens it first; with multiple notes, the command keeps the current editor context unless it supports the CMS selection API.')
			.addDropdown(d => { d.addOption('', 'Choose installed command…'); for (const c of commands) d.addOption(c.id, c.name); d.onChange(id => { if (id) this.setDraft({ name: commands.find(c => c.id === id)?.name ?? id, steps: [{ kind: 'obsidian-command', id }] }); }); });
		const reference = this.contentEl.createEl('details'); reference.createEl('summary', { text: 'Advanced execution reference' });
		reference.createEl('p', { text: 'Commands use argument arrays; {{paths}} expands to separate selected paths, or {{path}} with each:true. Command stdin receives JSON {version, vaultRoot, paths, target, notes}. Working directory is the vault root. Git push publishes branch history, not just selected notes.' });
		this.contentEl.createEl('p', { text: 'Scripts require explicit trust before evaluation. External commands can read/write outside the selection and access the network; approval is not a sandbox. Do not put secrets in saved workflows. Commands cannot be mixed with previewable steps. Exports stay in the vault; HTML is escaped text, not live embedded content.' });
		new Setting(this.contentEl).addButton(b => b.setButtonText('Save workflow').onClick(() => {
			try { const w = this.draft(); const list = this.saved().filter(s => s.name !== w.name); if (list.length >= 50) throw new Error('Maximum 50 workflows per Base.'); this.config.set('cmsWorkflows', [...list, w]); new Notice('Workflow saved in this Base.'); this.reopen(w); } catch (e) { new Notice(String(e)); }
		})).addButton(b => b.setButtonText('Preview').setCta().setDisabled(!this.paths.length).onClick(async () => {
			b.setDisabled(true); try { await this.prepare(); } catch (e) { new Notice(String(e)); } finally { b.setDisabled(false); }
		})).addButton(b => b.setButtonText('Action history').onClick(() => { void this.history().catch(e => new Notice(String(e))); }));
		const providers = this.service.list();
		if (providers.length) new Setting(this.contentEl).setName('Installed action providers').addDropdown(d => {
			d.addOption('', 'Choose provider…');
			for (const p of providers) d.addOption(p.id, p.name);
			d.onChange(id => { const p = providers.find(p => p.id === id); if (!p) return;
				new TrustPrompt(this.app, `${p.name} is installed plugin code and can perform arbitrary actions while generating its plan.`, async () => {
					const notes = await this.service.snapshots(this.paths); const steps = await p.plan(notes.map(n => ({ ...n })));
					if (!this.closed) this.preview(p.name, notes, this.service.plan(notes, readWorkflow({ name: p.name, steps })));
				}).open();
			});
		});
	}
	private reopen(draft: Workflow): void { this.close(); new CmsWorkbench(this.app, this.service, this.config, this.paths, this.refresh, draft).open(); }
	private saved(): Workflow[] {
		const raw = this.config.get('cmsWorkflows'); if (!Array.isArray(raw)) return [];
		return raw.flatMap(item => { try { return [readWorkflow(item)]; } catch { return []; } });
	}
	private draft(): Workflow { return this.editor.get(); }
	private setDraft(workflow: Workflow): void {
		const confirm = new Modal(this.app); confirm.setTitle('Replace the current draft?');
		confirm.contentEl.createEl('p', { text: `Load “${workflow.name}”? Unsaved edits in the current workflow will be replaced. Your saved workflows are not changed.` });
		new Setting(confirm.contentEl).addButton(b => b.setButtonText('Cancel').onClick(() => confirm.close()))
			.addButton(b => b.setButtonText('Replace draft').onClick(() => { if (!this.closed) this.editor.set(workflow); confirm.close(); }));
		confirm.open();
	}
	private async prepare(): Promise<void> {
		const workflow = this.draft();
		if (workflow.script) {
			new TrustPrompt(this.app, 'Run this JavaScript planner? It receives the selected note contents. A Web Worker limits UI blocking, NOT network access or other script effects. Only run code you trust. Generated changes still require a separate preview approval.', async () => {
				const notes = await this.service.snapshots(this.paths);
				const generated = await runPlannerScript(workflow.script!, notes, this.controller.signal);
				const expanded = readWorkflow({ name: workflow.name, steps: [...workflow.steps, ...generated] });
				if (!this.closed) this.preview(workflow.name, notes, this.service.plan(notes, expanded));
			}).open(); return;
		}
		const notes = await this.service.snapshots(this.paths);
		if (!this.closed) this.preview(workflow.name, notes, this.service.plan(notes, workflow));
	}
	private preview(name: string, notes: NoteSnapshot[], plan: WorkflowPlan): void {
		new WorkflowPreview(this.app, name, notes, plan, this.service, this.refresh).open();
	}
	private async history(): Promise<void> {
		const records = await this.service.history(); const modal = new Modal(this.app); modal.setTitle('CMS action history');
		modal.contentEl.createEl('p', { text: 'Stores reports and up to 5 MB of note-content undo snapshots in the Views plugin folder. External stdout/stderr is not saved. Older undo snapshots are pruned. Property-editor history remains in its existing History panel.' });
		for (const record of records) {
			const details = modal.contentEl.createEl('details'); details.createEl('summary', { text: `${record.date} · ${record.name}` });
			details.createEl('pre', { text: record.results.join('\n') });
			new Setting(details).addButton(b => b.setButtonText('Preview undo').setDisabled(!record.undo.length).onClick(() => {
				this.preview(`Undo ${record.name}`, [], { changes: record.undo, commands: [], selectedPaths: [] });
			}));
		}
		if (!records.length) modal.contentEl.createEl('p', { text: 'No action runs yet.' });
		modal.open();
	}
	onClose(): void { this.closed = true; this.controller.abort(); this.contentEl.empty(); }
}

class TrustPrompt extends Modal {
	constructor(app: App, private readonly warning: string, private readonly run: () => Promise<void>) { super(app); }
	onOpen(): void {
		this.setTitle('Trust required'); this.contentEl.createEl('p', { text: this.warning });
		new Setting(this.contentEl).addButton(b => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(b => b.setButtonText('I trust this code — run').onClick(async () => { b.setDisabled(true); try { await this.run(); this.close(); } catch (e) { new Notice(String(e)); b.setDisabled(false); } }));
	}
}

class WorkflowPreview extends Modal {
	private controller = new AbortController();
	private running = false;
	constructor(app: App, private readonly name: string, private readonly notes: NoteSnapshot[], private readonly plan: WorkflowPlan,
		private readonly service: CmsWorkflowService, private readonly refresh: () => void) { super(app); }
	onOpen(): void {
		this.setTitle(`Preview: ${this.name}`);
		const status = this.contentEl.createEl('p', { text: `${this.plan.selectedPaths.length} selected notes · ${this.plan.changes.length} file operations · ${this.plan.commands.length} commands. No file changes have run yet.` });
		this.contentEl.createEl('p', { text: 'Runs sequentially and stops at the first error. Completed changes are not automatically rolled back. Source changes and destination collisions are checked again at apply. Rename uses Obsidian link updates, which may affect referring notes outside the selection. Undo is best-effort and rejects conflicts; empty created folders are not removed.' });
		this.contentEl.createEl('p', { text: 'Action reports and up to 5 MB of full-content undo snapshots are saved in the Views plugin folder (cms-action-history.json). This file may sync with your vault. Older snapshots are pruned; external command output is displayed only, not persisted.' });
		const selection = this.contentEl.createEl('details'); selection.createEl('summary', { text: 'Reviewed target paths' });
		selection.createEl('pre', { text: this.plan.selectedPaths.join('\n') });
		let page = 0;
		const changes = this.contentEl.createDiv();
		const draw = () => {
			changes.empty();
			for (const change of this.plan.changes.slice(page * 20, (page + 1) * 20)) {
				const item = changes.createEl('details'); item.createEl('summary', { text: `${change.kind}: ${change.path}${change.destination !== change.path ? ' → ' + change.destination : ''}` });
				item.createEl('h4', { text: 'Before' }); item.createEl('pre', { text: (change.before ?? '(absent)').slice(0, 16000) });
				item.createEl('h4', { text: 'After' }); item.createEl('pre', { text: (change.after ?? '(trash)').slice(0, 16000) });
				if ((change.before?.length ?? 0) > 16000 || (change.after?.length ?? 0) > 16000) item.createEl('p', { text: 'Display truncated to 16,000 characters per side; full snapshots are applied and checked.' });
			}
		}; draw();
		new Setting(this.contentEl).addButton(b => b.setButtonText('Previous changes').onClick(() => { page = Math.max(0, page - 1); draw(); }))
			.addButton(b => b.setButtonText('Next changes').onClick(() => { page = Math.min(Math.max(0, Math.ceil(this.plan.changes.length / 20) - 1), page + 1); draw(); }));
		for (const command of this.plan.commands) this.contentEl.createEl('pre', { text: JSON.stringify(command, null, 2) });
		if (this.plan.commands.length) this.contentEl.createEl('p', { text: 'EXTERNAL EXECUTION: not a dry run, not restricted to the selected files, and not undoable. Scripts, Git hooks, commits and network pushes may affect the entire repository or machine. Cancellation kills the direct process only; descendants and completed effects can remain. Commands use the vault root as working directory.' });
		const consent = this.contentEl.createEl('input', { type: 'text', attr: { placeholder: 'Type RUN to approve', 'aria-label': 'Type RUN to approve' } });
		const output = this.contentEl.createEl('pre', { cls: 'views-cms-action-output', attr: { 'aria-live': 'polite' } });
		new Setting(this.contentEl).addButton(b => b.setButtonText('Cancel / stop').onClick(() => { this.controller.abort(); if (!this.running) this.close(); }))
			.addButton(b => b.setButtonText('Apply approved action').setCta().setDisabled(!this.plan.changes.length && !this.plan.commands.length).onClick(async () => {
				if (consent.value !== 'RUN') { new Notice('Type RUN to approve these targets and effects.'); return; }
				if (this.plan.commands.some(c => c.kind === 'command') && !desktopAvailable(this.app)) { new Notice('External commands require desktop.'); return; }
				this.running = true; b.setDisabled(true); status.setText('Running approved action…');
				try { await this.service.apply(this.name, this.plan, this.notes, this.controller.signal, text => output.setText((output.textContent + '\n' + text).slice(-64000))); output.appendText('\nRun finished. Review the report above.'); }
				catch (e) { output.appendText(`\n${String(e)} — completed changes may remain; undo history might not have saved.`); }
				finally { this.running = false; status.setText('Execution ended. Review the report for applied, skipped or failed operations.'); this.refresh(); }
			}));
	}
	onClose(): void { this.controller.abort(); this.contentEl.empty(); }
}
