import { BasesView, TFile, Notice, type BasesPropertyId, type QueryController, type ViewOption } from 'obsidian';
import { buildMatrix, cellKey, matrixAxis, matrixValue, moveMatrixNote, type MatrixAxis, type MatrixCell, type MatrixData } from './matrix/model';
import { showMatrixNotes, MatrixMoveDialog } from './matrix/MatrixDialogs';
import type { ChartAggregation } from './charts/chartModel';
import { writableProperty } from './explore/actions';

export const MatrixViewType = 'views-matrix';
const AXIS_PAGE = 12;
export class MatrixView extends BasesView {
	type = MatrixViewType;
	private readonly host: HTMLElement;
	private rowPage = 0;
	private columnPage = 0;
	private model: MatrixData = buildMatrix([]);
	private rowProperty: BasesPropertyId | null = null;
	private columnProperty: BasesPropertyId | null = null;
	private operation: ChartAggregation = 'count';
	private cards = false;
	private dragging: { path: string; row: MatrixAxis; column: MatrixAxis } | null = null;
	private pending = new Set<string>();
	constructor(controller: QueryController, container: HTMLElement) { super(controller); this.host = container.createDiv({ cls: 'views-matrix' }); }
	static getViewOptions(): ViewOption[] {
		return [
			{ type: 'property', key: 'matrixRows', displayName: 'Rows', filter: () => true },
			{ type: 'property', key: 'matrixColumns', displayName: 'Columns', filter: () => true },
			{ type: 'dropdown', key: 'matrixMode', displayName: 'Cell display', default: 'cards', options: { cards: 'Note cards', aggregate: 'Aggregate values' } },
			{ type: 'dropdown', key: 'matrixOperation', displayName: 'Calculate', default: 'count', options: { count: 'Count notes', sum: 'Sum', average: 'Average', min: 'Minimum', max: 'Maximum' } },
			{ type: 'property', key: 'matrixValue', displayName: 'Numeric value', filter: () => true },
			{ type: 'dropdown', key: 'matrixOrder', displayName: 'Axis order', default: 'base', options: { base: 'Base order', alphabetical: 'Alphabetical' } },
		];
	}
	onDataUpdated(): void {
		const row = this.config.getAsPropertyId('matrixRows'), column = this.config.getAsPropertyId('matrixColumns');
		if (row !== this.rowProperty || column !== this.columnProperty) { this.rowPage = 0; this.columnPage = 0; }
		this.rowProperty = row; this.columnProperty = column;
		this.cards = this.config.get('matrixMode') !== 'aggregate';
		const operation = this.config.get('matrixOperation');
		this.operation = ['count', 'sum', 'average', 'min', 'max'].includes(String(operation)) ? operation as ChartAggregation : 'count';
		const value = this.config.getAsPropertyId('matrixValue');
		if (!row || !column || (!this.cards && this.operation !== 'count' && !value)) {
			this.host.empty(); this.host.createEl('p', { text: !row || !column ? 'Choose Rows and Columns properties in the view settings to build your Matrix.' : 'Choose a Numeric value property for this calculation.' }); return;
		}
		this.model = buildMatrix((this.data?.data ?? []).map(entry => ({ path: entry.file.path,
			row: matrixAxis(entry.getValue(row)), column: matrixAxis(entry.getValue(column)), value: value ? entry.getValue(value) : null })));
		if (this.config.get('matrixOrder') === 'alphabetical') {
			for (const axes of [this.model.rows, this.model.columns]) axes.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
		}
		this.draw();
	}
	private draw(): void {
		const old = this.host.querySelector<HTMLElement>('.views-matrix-scroll');
		const left = old?.scrollLeft ?? 0, top = old?.scrollTop ?? 0;
		this.host.empty();
		const { rows, columns } = this.model;
		if (!rows.length) { this.host.createEl('p', { text: 'No matching notes.' }); return; }
		this.rowPage = Math.min(this.rowPage, Math.floor((rows.length - 1) / AXIS_PAGE));
		this.columnPage = Math.min(this.columnPage, Math.floor((columns.length - 1) / AXIS_PAGE));
		const toolbar = this.host.createDiv({ cls: 'views-matrix-toolbar' });
		this.pageControls(toolbar, 'Rows', rows.length, this.rowPage, delta => { this.rowPage += delta; this.draw(); });
		this.pageControls(toolbar, 'Columns', columns.length, this.columnPage, delta => { this.columnPage += delta; this.draw(); });
		const op = this.cards ? 'count' : this.operation;
		toolbar.createSpan({ text: `Total: ${this.format(this.model.total, op)} · ${this.model.total.paths.length} notes` });
		const scroll = this.host.createDiv({ cls: 'views-matrix-scroll', attr: { tabindex: '0', role: 'region', 'aria-label': 'Matrix grid' } });
		const table = scroll.createEl('table', { cls: 'views-matrix-table' });
		table.createEl('caption', { text: `${this.config.getDisplayName(this.rowProperty!)} × ${this.config.getDisplayName(this.columnProperty!)}. Totals cover all matching notes, including offscreen categories.` });
		const visibleColumns = columns.slice(this.columnPage * AXIS_PAGE, (this.columnPage + 1) * AXIS_PAGE);
		const visibleRows = rows.slice(this.rowPage * AXIS_PAGE, (this.rowPage + 1) * AXIS_PAGE);
		const head = table.createEl('thead').createEl('tr');
		head.createEl('th', { text: this.config.getDisplayName(this.rowProperty!), attr: { scope: 'col' } });
		for (const column of visibleColumns) head.createEl('th', { text: column.label, attr: { scope: 'col' } });
		head.createEl('th', { text: 'Total', attr: { scope: 'col' } });
		const body = table.createEl('tbody');
		for (const row of visibleRows) {
			const tr = body.createEl('tr'); tr.createEl('th', { text: row.label, attr: { scope: 'row' } });
			for (const column of visibleColumns) {
				const td = tr.createEl('td');
				const cell = this.model.cells.get(cellKey(row.key, column.key));
				if (this.cards) this.renderCards(td, row, column, cell);
				else this.aggregateButton(td, `${row.label} × ${column.label}`, cell, op);
			}
			this.aggregateButton(tr.createEl('td'), `${row.label} total`, this.model.rowTotals.get(row.key), op);
		}
		const totals = table.createEl('tfoot').createEl('tr'); totals.createEl('th', { text: 'Total', attr: { scope: 'row' } });
		for (const column of visibleColumns) this.aggregateButton(totals.createEl('td'), `${column.label} total`, this.model.columnTotals.get(column.key), op);
		this.aggregateButton(totals.createEl('td'), 'All matching notes', this.model.total, op);
		scroll.scrollLeft = left; scroll.scrollTop = top;
	}
	private format(cell: MatrixCell | undefined, op: ChartAggregation): string {
		const value = matrixValue(cell, op); return value == null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 3 });
	}
	private aggregateButton(host: HTMLElement, title: string, cell: MatrixCell | undefined, op: ChartAggregation): void {
		const b = host.createEl('button', { text: this.format(cell, op), cls: 'views-matrix-value', attr: { 'aria-label': `${title}: ${this.format(cell, op)}. Show notes.` } });
		b.disabled = !cell?.paths.length;
		b.addEventListener('click', () => showMatrixNotes(this.app, title, cell?.paths ?? []));
	}
	private pageControls(host: HTMLElement, label: string, count: number, page: number, change: (delta: number) => void): void {
		if (count <= AXIS_PAGE) return;
		const group = host.createDiv();
		const previous = group.createEl('button', { text: '←', attr: { 'aria-label': `Previous ${label.toLowerCase()}` } });
		previous.disabled = page === 0; previous.addEventListener('click', () => change(-1));
		group.createSpan({ text: `${label} ${page * AXIS_PAGE + 1}–${Math.min(count, (page + 1) * AXIS_PAGE)} / ${count}` });
		const next = group.createEl('button', { text: '→', attr: { 'aria-label': `Next ${label.toLowerCase()}` } });
		next.disabled = (page + 1) * AXIS_PAGE >= count; next.addEventListener('click', () => change(1));
	}
	private canMove(row: MatrixAxis, column: MatrixAxis): boolean {
		return !!this.rowProperty?.startsWith('note.') && !!this.columnProperty?.startsWith('note.') && this.rowProperty !== this.columnProperty && row.writable && column.writable;
	}
	private renderCards(host: HTMLElement, row: MatrixAxis, column: MatrixAxis, cell?: MatrixCell): void {
		const paths = cell?.paths ?? [];
		if (!paths.length) host.createSpan({ text: '—', cls: 'views-matrix-empty' });
		for (const path of paths.slice(0, 5)) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			const card = host.createDiv({ cls: 'views-matrix-card' });
			const link = card.createEl('a', { text: file.basename, attr: { href: path, title: path } });
			link.addEventListener('click', event => { event.preventDefault(); void this.app.workspace.getLeaf(event.ctrlKey || event.metaKey).openFile(file); });
			if (!this.canMove(row, column) || file.extension !== 'md') continue;
			const move = card.createEl('button', { text: 'Move', attr: { 'aria-label': `Move ${file.basename}` } });
			move.disabled = this.pending.has(path);
			move.addEventListener('click', () => new MatrixMoveDialog(this.app, file.basename, this.model.rows, this.model.columns, row.key, column.key,
				(r, c) => this.move(path, row, column, r, c)).open());
			card.draggable = true;
			card.addEventListener('dragstart', event => { this.dragging = { path, row, column }; event.dataTransfer?.setData('text/plain', path); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; });
			card.addEventListener('dragend', () => { this.dragging = null; });
		}
		if (paths.length > 5) {
			const more = host.createEl('button', { text: `Show all ${paths.length} notes` });
			more.addEventListener('click', () => showMatrixNotes(this.app, `${row.label} × ${column.label}`, paths));
		}
		if (!this.canMove(row, column)) return;
		host.addEventListener('dragover', event => { if (this.dragging) event.preventDefault(); });
		host.addEventListener('drop', event => {
			const drag = this.dragging; this.dragging = null;
			if (!drag) return;
			event.preventDefault(); void this.move(drag.path, drag.row, drag.column, row, column).catch(error => new Notice(String(error)));
		});
	}
	private async move(path: string, fromRow: MatrixAxis, fromColumn: MatrixAxis, row: MatrixAxis, column: MatrixAxis): Promise<void> {
		if (this.pending.has(path)) throw new Error('This note is already being moved.');
		if (!(this.data?.data ?? []).some(e => e.file.path === path)) throw new Error('This note no longer matches the Base.');
		const file = this.app.vault.getAbstractFileByPath(path);
		const rowName = writableProperty(this.rowProperty ?? ''), columnName = writableProperty(this.columnProperty ?? '');
		if (!(file instanceof TFile) || file.extension !== 'md' || !rowName || !columnName || !this.canMove(row, column)) throw new Error('These axes are read-only.');
		this.pending.add(path);
		try { await this.app.fileManager.processFrontMatter(file, fm => moveMatrixNote(fm, rowName, columnName, [fromRow, fromColumn], [row, column])); }
		finally { this.pending.delete(path); }
	}
	onunload(): void { this.dragging = null; this.host.remove(); }
}
