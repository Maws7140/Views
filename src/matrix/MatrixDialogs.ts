import { Modal, Notice, Setting, TFile, type App } from 'obsidian';
import type { MatrixAxis } from './model';

export function showMatrixNotes(app: App, title: string, paths: string[]): void {
	const modal = new Modal(app); modal.setTitle(title);
	let page = 0;
	const draw = () => {
		modal.contentEl.empty();
		modal.contentEl.createEl('p', { text: `${paths.length} matching notes` });
		for (const path of paths.slice(page * 50, (page + 1) * 50)) {
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			const link = modal.contentEl.createEl('a', { text: file.basename, cls: 'views-matrix-note-link', attr: { href: path, title: path } });
			link.addEventListener('click', event => { event.preventDefault(); modal.close(); void app.workspace.getLeaf(event.ctrlKey || event.metaKey).openFile(file); });
		}
		new Setting(modal.contentEl).addButton(b => b.setButtonText('Previous').setDisabled(page === 0).onClick(() => { page--; draw(); }))
			.addButton(b => b.setButtonText('Next').setDisabled((page + 1) * 50 >= paths.length).onClick(() => { page++; draw(); }));
	};
	draw(); modal.open();
}
export class MatrixMoveDialog extends Modal {
	constructor(app: App, private readonly title: string, private readonly rows: MatrixAxis[], private readonly columns: MatrixAxis[],
		private row: string, private column: string, private readonly move: (row: MatrixAxis, column: MatrixAxis) => Promise<void>) { super(app); }
	onOpen(): void {
		this.setTitle(`Move ${this.title}`);
		this.contentEl.createEl('p', { text: 'Updates both axis properties on this note. Moving to No value removes that property.' });
		new Setting(this.contentEl).setName('Row').addDropdown(d => {
			for (const axis of this.rows) if (axis.writable) d.addOption(axis.key, axis.label);
			d.setValue(this.row).onChange(value => this.row = value);
		});
		new Setting(this.contentEl).setName('Column').addDropdown(d => {
			for (const axis of this.columns) if (axis.writable) d.addOption(axis.key, axis.label);
			d.setValue(this.column).onChange(value => this.column = value);
		});
		new Setting(this.contentEl).addButton(b => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(b => b.setButtonText('Move note').setCta().onClick(async () => {
				const row = this.rows.find(a => a.key === this.row), column = this.columns.find(a => a.key === this.column);
				if (!row || !column) return;
				b.setDisabled(true);
				try { await this.move(row, column); this.close(); } catch (error) { new Notice(String(error)); b.setDisabled(false); }
			}));
	}
	onClose(): void { this.contentEl.empty(); }
}
