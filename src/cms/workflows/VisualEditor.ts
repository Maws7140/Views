import { Notice } from 'obsidian';
import { readWorkflow, type Workflow, type WorkflowStep } from './model';

const LABELS: Record<WorkflowStep['kind'], string> = {
	property: 'Set / remove property', append: 'Append text', prepend: 'Prepend text', replace: 'Find and replace', write: 'Replace full content',
	move: 'Move / archive', rename: 'Rename', duplicate: 'Duplicate', trash: 'Move to trash', export: 'Export', command: 'Desktop executable', 'obsidian-command': 'Obsidian command',
};
function defaultStep(kind: WorkflowStep['kind']): WorkflowStep {
	switch (kind) {
		case 'property': return { kind, property: 'status', value: 'Draft' };
		case 'append': case 'prepend': case 'write': return { kind, text: '' };
		case 'replace': return { kind, find: 'old text', text: 'new text' };
		case 'move': case 'duplicate': return { kind, folder: kind === 'move' ? 'Archive' : 'Copies' };
		case 'rename': return { kind, pattern: '{name}' };
		case 'trash': return { kind };
		case 'export': return { kind, format: 'json', destination: 'Exports/selection.json', content: true };
		case 'command': return { kind, executable: '', args: [], timeout: 60 };
		case 'obsidian-command': return { kind, id: '' };
	}
}

/** One draft shared by the form and JSON modes. Switching never executes code. */
export class WorkflowVisualEditor {
	private draft: Workflow;
	private mode: 'visual' | 'json' = 'visual';
	private readonly form: HTMLElement;
	private readonly json: HTMLTextAreaElement;
	private readonly switcher: HTMLButtonElement;
	private readonly errors = new Map<HTMLElement, string>();
	constructor(private readonly host: HTMLElement, initial: Workflow) {
		this.draft = structuredClone(initial);
		host.addClass('views-cms-workflow-builder');
		const toolbar = host.createDiv({ cls: 'views-cms-builder-toolbar' });
		toolbar.createEl('h3', { text: 'Workflow steps' });
		this.switcher = toolbar.createEl('button', { text: 'Advanced JSON', attr: { type: 'button', 'aria-pressed': 'false' } });
		this.switcher.addEventListener('click', () => this.switchMode());
		this.form = host.createDiv({ cls: 'views-cms-builder-form' });
		this.json = host.createEl('textarea', { cls: 'views-cms-workflow-editor', attr: { rows: '16', spellcheck: 'false', 'aria-label': 'Workflow JSON' } });
		this.json.hidden = true; this.draw();
	}
	get(): Workflow {
		if (this.mode === 'json') return readWorkflow(JSON.parse(this.json.value));
		if (this.errors.size) { const [el, message] = this.errors.entries().next().value!; el.focus(); throw new Error(message); }
		return readWorkflow(this.draft);
	}
	set(workflow: Workflow): void {
		this.draft = structuredClone(workflow); this.errors.clear(); this.json.value = JSON.stringify(workflow, null, 2); this.draw();
	}
	private switchMode(): void {
		try {
			this.draft = this.get();
			if (this.mode === 'visual') { this.json.value = JSON.stringify(this.draft, null, 2); this.mode = 'json'; }
			else { this.mode = 'visual'; this.draw(); }
			this.form.hidden = this.mode === 'json'; this.json.hidden = this.mode !== 'json';
			this.switcher.setText(this.mode === 'json' ? 'Visual editor' : 'Advanced JSON');
			this.switcher.setAttribute('aria-pressed', String(this.mode === 'json'));
		} catch (error) { new Notice(String(error)); }
	}
	private button(host: HTMLElement, label: string, callback: () => void, disabled = false): HTMLButtonElement {
		const b = host.createEl('button', { text: label, attr: { type: 'button' } }); b.disabled = disabled;
		b.addEventListener('click', () => { try { if (this.errors.size) { this.get(); return; } callback(); } catch (e) { new Notice(String(e)); } }); return b;
	}
	private field(host: HTMLElement, label: string, value: string, update: (text: string) => void, multiline = false, help = ''): HTMLInputElement | HTMLTextAreaElement {
		const row = host.createEl('label', { cls: 'views-cms-builder-field' }); row.createSpan({ text: label });
		const input = multiline ? row.createEl('textarea', { attr: { rows: '3', 'aria-label': label } }) : row.createEl('input', { type: 'text', attr: { 'aria-label': label } });
		input.value = value;
		const error = row.createSpan({ cls: 'views-cms-builder-error', attr: { role: 'alert' } });
		if (help) row.createEl('small', { text: help });
		input.addEventListener('input', () => {
			try { update(input.value); this.errors.delete(input); input.removeAttribute('aria-invalid'); error.setText(''); }
			catch (e) { const message = String(e); this.errors.set(input, message); input.setAttribute('aria-invalid', 'true'); error.setText(message); }
		}); return input;
	}
	private select(host: HTMLElement, label: string, value: string, options: Record<string, string>, change: (v: string) => void): void {
		const row = host.createEl('label', { cls: 'views-cms-builder-field' }); row.createSpan({ text: label });
		const input = row.createEl('select', { attr: { 'aria-label': label } });
		for (const [key, text] of Object.entries(options)) input.createEl('option', { text, attr: { value: key } });
		input.value = value; input.addEventListener('change', () => {
			if (this.errors.size) { input.value = value; new Notice('Correct the invalid field before changing this option.'); return; }
			change(input.value);
		});
	}
	private draw(): void {
		this.form.empty(); this.errors.clear();
		this.field(this.form, 'Workflow name', this.draft.name, v => this.draft.name = v);
		if (!this.draft.steps.length) this.form.createEl('p', { text: 'No steps yet. Add an action below, or use a planner script.' });
		for (const [index, step] of this.draft.steps.entries()) {
			const card = this.form.createEl('section', { cls: 'views-cms-builder-step', attr: { 'aria-label': `Step ${index + 1}: ${LABELS[step.kind]}` } });
			const header = card.createDiv({ cls: 'views-cms-builder-step-header' });
			header.createEl('h4', { text: `${index + 1}. ${LABELS[step.kind]}` });
			const reorder = (delta: number) => { [this.draft.steps[index], this.draft.steps[index + delta]] = [this.draft.steps[index + delta], this.draft.steps[index]]; this.draw(); };
			this.button(header, 'Move up', () => reorder(-1), index === 0);
			this.button(header, 'Move down', () => reorder(1), index === this.draft.steps.length - 1);
			this.button(header, 'Remove step', () => { this.draft.steps.splice(index, 1); this.draw(); });
			this.stepFields(card, step);
			const target = card.createEl('details'); target.createEl('summary', { text: step.paths ? `${step.paths.length} specific targets` : 'Targets: all selected notes' });
			this.select(target, 'Target scope', step.paths ? 'specific' : 'all', { all: 'All selected notes', specific: 'Specific selected paths' }, v => { if (v === 'all') delete step.paths; else step.paths = []; this.draw(); });
			if (step.paths) this.field(target, 'Selected paths', step.paths.join('\n'), v => step.paths = v.split(/\r?\n/).filter(Boolean), true, 'One original selected path per line. Empty means no targets, not all notes.');
		}
		const add = this.form.createDiv({ cls: 'views-cms-builder-add' }); let kind: WorkflowStep['kind'] = 'property';
		this.select(add, 'New action', kind, LABELS, v => kind = v as WorkflowStep['kind']);
		this.button(add, 'Add step', () => { this.draft.steps.push(defaultStep(kind)); this.draw(); }, this.draft.steps.length >= 50);
		const script = this.form.createEl('details'); script.open = !!this.draft.script;
		script.createEl('summary', { text: 'Advanced: JavaScript planner' });
		this.field(script, 'Planner script', this.draft.script ?? '', v => { if (v) this.draft.script = v; else delete this.draft.script; }, true, 'Receives notes and returns steps. Trust is required before it runs; generated changes still require preview approval.');
	}
	private stepFields(host: HTMLElement, step: WorkflowStep): void {
		switch (step.kind) {
			case 'property': {
				this.field(host, 'Property name', step.property, v => step.property = v);
				this.select(host, 'Property operation', step.remove ? 'remove' : 'set', { set: 'Set value', remove: 'Remove property' }, v => { step.remove = v === 'remove'; this.draw(); });
				if (step.remove) break;
				let type = typeof step.value === 'string' ? 'text' : typeof step.value === 'number' ? 'number' : typeof step.value === 'boolean' ? 'boolean' : 'json';
				this.select(host, 'Value type', type, { text: 'Text', number: 'Number', boolean: 'Checkbox', json: 'JSON (list, object or null)' }, v => {
					step.value = v === 'text' ? String(step.value ?? '') : v === 'number' ? 0 : v === 'boolean' ? false : null; this.draw();
				});
				if (type === 'boolean') this.select(host, 'Property value', String(step.value), { true: 'Checked', false: 'Unchecked' }, v => step.value = v === 'true');
				else this.field(host, 'Property value', type === 'json' ? JSON.stringify(step.value ?? null) : String(step.value ?? ''), v => {
					if (type === 'number' && (!v.trim() || !Number.isFinite(Number(v)))) throw new Error('Enter a finite number.');
					step.value = type === 'json' ? JSON.parse(v) : type === 'number' ? Number(v) : v;
				}, type === 'json');
				break;
			}
			case 'append': case 'prepend': case 'write':
				this.field(host, step.kind === 'write' ? 'Full replacement content' : 'Text', step.text, v => step.text = v, true, step.kind === 'write' ? 'Replaces the entire source, including frontmatter. Review carefully.' : 'Whitespace and newlines are preserved exactly.'); break;
			case 'replace': this.field(host, 'Find text', step.find, v => step.find = v, true); this.field(host, 'Replacement text', step.text, v => step.text = v, true); break;
			case 'move': case 'duplicate': this.field(host, 'Destination folder', step.folder, v => step.folder = v); break;
			case 'rename': this.field(host, 'Filename pattern', step.pattern, v => step.pattern = v, false, 'Use {name} and {index}; .md is added automatically.'); break;
			case 'trash': host.createEl('p', { text: 'Moves selected notes to Obsidian trash after approval. Use in a separate workflow from edits to those notes.' }); break;
			case 'export':
				this.select(host, 'Export format', step.format, { json: 'JSON', csv: 'CSV', markdown: 'Markdown', html: 'HTML' }, v => step.format = v as typeof step.format);
				this.field(host, 'Export destination', step.destination, v => step.destination = v, false, 'A new file inside the vault. Existing files are not overwritten.');
				this.select(host, 'Include note content', String(step.content !== false), { true: 'Yes', false: 'No' }, v => step.content = v === 'true');
				this.field(host, 'Export properties', (step.fields ?? []).join('\n'), v => step.fields = v.split(/\r?\n/).map(p => p.trim()).filter(Boolean), true, 'One note-property name per line; formulas are not evaluated.'); break;
			case 'command':
				host.createEl('p', { cls: 'views-cms-builder-warning', text: 'Desktop only. Not sandboxed or undoable; keep separate from previewable steps.' });
				this.field(host, 'Executable', step.executable, v => step.executable = v);
				this.field(host, 'Arguments', step.args.join('\n'), v => step.args = v === '' ? [] : v.split('\n').map(a => a.replace(/\r$/, '')), true, 'One literal argument per line, no quoting needed. {{paths}} must be a whole argument. Use Advanced JSON for arguments containing newlines.');
				this.select(host, 'Execution scope', step.each ? 'each' : 'once', { once: 'Once for selection', each: 'Once per note' }, v => step.each = v === 'each');
				this.field(host, 'Timeout seconds', String(step.timeout ?? 60), v => { const n = Number(v); if (!Number.isFinite(n) || n < 1 || n > 600) throw new Error('Enter 1–600 seconds.'); step.timeout = n; }); break;
			case 'obsidian-command': this.field(host, 'Obsidian command ID', step.id, v => step.id = v, false, 'Dispatches once. Ordinary commands do not automatically act on a multi-note selection.'); break;
		}
	}
}
