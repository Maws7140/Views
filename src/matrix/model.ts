import { chartNumber, type ChartAggregation } from '../charts/chartModel';
export interface MatrixAxis { key: string; label: string; value: unknown; writable: boolean }
export interface MatrixSample { path: string; row: MatrixAxis; column: MatrixAxis; value: unknown }
export interface MatrixCell { paths: string[]; sum: number; count: number; min: number; max: number }
export interface MatrixData { rows: MatrixAxis[]; columns: MatrixAxis[]; cells: Map<string, MatrixCell>; total: MatrixCell; rowTotals: Map<string, MatrixCell>; columnTotals: Map<string, MatrixCell> }

export function matrixAxis(raw: unknown): MatrixAxis {
	// Bases scalar and list Value wrappers expose .value. Unwrap recursively.
	let value = raw;
	for (let i = 0; i < 8 && value && typeof value === 'object' && 'value' in value; i++) value = (value as { value: unknown }).value;
	if (value == null) return { key: 'null', label: 'No value', value: null, writable: true };
	if (Array.isArray(value)) {
		const children = value.map(matrixAxis);
		return { key: JSON.stringify(['list', children.map(c => c.key)]), label: children.map(c => c.label).join(', ') || 'Empty list', value, writable: false };
	}
	const type = typeof value;
	const scalar = type === 'string' || type === 'boolean' || (type === 'number' && Number.isFinite(value));
	return { key: JSON.stringify([scalar ? type : 'display', String(value)]), label: value === '' ? 'Empty text' : String(value), value, writable: scalar };
}
export function cellKey(row: string, column: string): string { return JSON.stringify([row, column]); }
function emptyCell(): MatrixCell { return { paths: [], sum: 0, count: 0, min: Infinity, max: -Infinity }; }
function add(cell: MatrixCell, path: string, value: unknown): void {
	cell.paths.push(path);
	const number = chartNumber(value);
	if (number === null) return;
	cell.count++; cell.sum += number; cell.min = Math.min(cell.min, number); cell.max = Math.max(cell.max, number);
}
export function matrixValue(cell: MatrixCell | undefined, operation: ChartAggregation): number | null {
	if (operation === 'count') return cell?.paths.length ?? 0;
	if (!cell?.count) return null;
	const result = operation === 'sum' ? cell.sum : operation === 'average' ? cell.sum / cell.count : operation === 'min' ? cell.min : cell.max;
	return Number.isFinite(result) ? result : null;
}
export function buildMatrix(samples: MatrixSample[]): MatrixData {
	const rows = new Map<string, MatrixAxis>(), columns = new Map<string, MatrixAxis>();
	const cells = new Map<string, MatrixCell>(), rowTotals = new Map<string, MatrixCell>(), columnTotals = new Map<string, MatrixCell>();
	const total = emptyCell(), seen = new Set<string>();
	for (const sample of samples) {
		if (seen.has(sample.path)) continue;
		seen.add(sample.path);
		rows.set(sample.row.key, sample.row); columns.set(sample.column.key, sample.column);
		const key = cellKey(sample.row.key, sample.column.key);
		if (!cells.has(key)) cells.set(key, emptyCell());
		if (!rowTotals.has(sample.row.key)) rowTotals.set(sample.row.key, emptyCell());
		if (!columnTotals.has(sample.column.key)) columnTotals.set(sample.column.key, emptyCell());
		for (const cell of [cells.get(key)!, rowTotals.get(sample.row.key)!, columnTotals.get(sample.column.key)!, total]) add(cell, sample.path, sample.value);
	}
	return { rows: [...rows.values()], columns: [...columns.values()], cells, rowTotals, columnTotals, total };
}

/** Validate both axes before changing either property. Missing values are cleared, not written as labels. */
export function moveMatrixNote(fm: Record<string, unknown>, rowName: string, columnName: string,
	from: [MatrixAxis, MatrixAxis], to: [MatrixAxis, MatrixAxis]): void {
	if (rowName === columnName) throw new Error('Moving requires two different note properties.');
	for (const [i, name] of [rowName, columnName].entries()) {
		if (!name || ['__proto__', 'constructor', 'prototype'].includes(name)) throw new Error('Invalid note property.');
		if (!to[i].writable || !from[i].writable) throw new Error('List and calculated categories are read-only.');
		if (matrixAxis(fm[name]).key !== from[i].key) throw new Error('This note changed. Refresh the Matrix before moving it.');
		if (fm[name] != null && to[i].value != null && typeof fm[name] !== typeof to[i].value) throw new Error('Cannot move between different property types.');
	}
	for (const [i, name] of [rowName, columnName].entries()) {
		if (to[i].value == null) delete fm[name]; else fm[name] = to[i].value;
	}
}
