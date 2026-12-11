import { Modal, Setting, Notice, type App } from 'obsidian';
import { DEFAULT_ACTIONS, writableProperty, type ExploreAction, type ActionKind } from './actions';

export class ActionEditor extends Modal {
	private readonly draft: ExploreAction[];
	constructor(app: App, actions: ExploreAction[], private readonly save: (actions: ExploreAction[]) => void) {
		super(app); this.draft = actions.map(a => ({ ...a }));
	}
	onOpen(): void { this.setTitle('Explore actions'); this.draw(); }
	private draw(): void {
		this.contentEl.empty();
		this.contentEl.createEl('p', { text: 'Buttons target the note you tap, not the active editor. Changes stay in this Base. Comments append Markdown to the source note; no social account or network is involved.' });
		for (const [i, action] of this.draft.entries()) {
			const block = this.contentEl.createDiv({ cls: 'views-action-editor-row' });
			new Setting(block).setName(`Button ${i + 1}`).addText(t => t.setPlaceholder('Label').setValue(action.label).onChange(v => action.label = v))
				.addText(t => t.setPlaceholder('Lucide icon, e.g. heart').setValue(action.icon).onChange(v => action.icon = v))
				.addButton(b => b.setButtonText('↑').setTooltip('Move earlier').setDisabled(i === 0).onClick(() => {
					[this.draft[i - 1], this.draft[i]] = [this.draft[i], this.draft[i - 1]]; this.draw();
				})).addButton(b => b.setButtonText('Remove').onClick(() => { this.draft.splice(i, 1); this.draw(); }));
			new Setting(block).setName('Action').addDropdown(d => d.addOptions({ toggle: 'Toggle checkbox', set: 'Set property', comment: 'Append comment', open: 'Open note' })
				.setValue(action.kind).onChange(v => { action.kind = v as ActionKind; this.draw(); }));
			if (action.kind === 'toggle' || action.kind === 'set') new Setting(block).setName('Note property')
				.setDesc('Use a property name, such as saved or status. File and formula properties are read-only.')
				.addText(t => t.setValue(action.property).onChange(v => action.property = v));
			if (action.kind === 'set') new Setting(block).setName('Value').setDesc('true/false become checkboxes; numbers become numbers; other text stays text.')
				.addText(t => t.setValue(action.value).onChange(v => action.value = v));
		}
		new Setting(this.contentEl).addButton(b => b.setButtonText('Add action').setDisabled(this.draft.length >= 12).onClick(() => {
			this.draft.push({ label: 'Done', icon: 'check', kind: 'set', property: 'status', value: 'done' }); this.draw();
		})).addButton(b => b.setButtonText('Reset draft').onClick(() => { this.draft.splice(0, this.draft.length, ...DEFAULT_ACTIONS.map(a => ({ ...a }))); this.draw(); }));
		new Setting(this.contentEl).addButton(b => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(b => b.setButtonText('Save').setCta().onClick(() => {
				if (this.draft.some(a => !a.label.trim() || (['toggle', 'set'].includes(a.kind) && !writableProperty(a.property)))) {
					new Notice('Give every button a label and a writable note property where required.'); return;
				}
				this.save(this.draft.map(a => ({ ...a, label: a.label.trim() }))); this.close();
			}));
	}
	onClose(): void { this.contentEl.empty(); }
}

export class CommentEditor extends Modal {
	constructor(app: App, private readonly title: string, private readonly submit: (text: string) => Promise<void>) { super(app); }
	onOpen(): void {
		this.setTitle(`Comment on ${this.title}`);
		this.contentEl.createEl('p', { text: 'Appends a new “Explore comment” section to this note. The original content is kept.' });
		const input = this.contentEl.createEl('textarea', { cls: 'views-comment-input', attr: { 'aria-label': 'Comment', rows: '6' } });
		new Setting(this.contentEl).addButton(b => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(b => b.setButtonText('Append comment').setCta().onClick(async () => {
				if (!input.value.trim()) { input.focus(); return; }
				b.setDisabled(true);
				try { await this.submit(input.value); this.close(); } catch (e) { new Notice(String(e)); b.setDisabled(false); }
			}));
		input.focus();
	}
	onClose(): void { this.contentEl.empty(); }
}
