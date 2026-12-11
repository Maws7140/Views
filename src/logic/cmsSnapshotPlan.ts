import type { BasesPropertyId } from 'obsidian';
import { MISSING, type ChangePlan, type PropertyChange } from './cmsChangePlan';

export interface CmsFrontmatterRow {
	path: string;
	frontmatter: ReadonlyMap<string, unknown>;
	available?: boolean;
}

interface StoredValue { key: string; value: unknown; }
type StoredRow = Map<string, StoredValue>;

/** Build the document shown by Obsidian's real MetadataEditor. Shared values
 * are preserved; mixed/missing-on-some values use a native empty value. */
export function buildCombinedFrontmatter(
	rows: readonly CmsFrontmatterRow[],
	configuredProperties: readonly BasesPropertyId[] = [],
): Record<string, unknown> {
	const available = rows.filter((row) => row.available !== false);
	const keys = new Map<string, string>();
	for (const row of available) {
		for (const key of row.frontmatter.keys()) if (!keys.has(normalizeKey(key))) keys.set(normalizeKey(key), key);
	}
	for (const property of configuredProperties) {
		if (!property.startsWith('note.')) continue;
		const key = property.slice('note.'.length);
		if (key && !keys.has(normalizeKey(key))) keys.set(normalizeKey(key), key);
	}
	const combined: Record<string, unknown> = {};
	for (const [normalized, key] of keys) {
		let shared = available.length > 0;
		let first: unknown = MISSING;
		for (let index = 0; index < available.length; index += 1) {
			const value = lookup(available[index]!.frontmatter, normalized);
			if (index === 0) first = value;
			else if (!sameValue(first, value)) shared = false;
		}
		combined[key] = shared && first !== MISSING ? cloneValue(first) : null;
	}
	return combined;
}

/** Replay complete native-editor snapshots over private per-note copies. The
 * result is still only a ChangePlan; this class never writes to the vault. */
export class CmsSnapshotPlanner {
	private previousSnapshot: Record<string, unknown>;
	private readonly original = new Map<string, StoredRow>();
	private readonly desired = new Map<string, StoredRow>();

	constructor(
		rows: readonly CmsFrontmatterRow[],
		initialSnapshot: Record<string, unknown>,
		private readonly skipped: readonly { path: string; reason: string }[] = [],
	) {
		this.previousSnapshot = cloneSnapshot(initialSnapshot);
		for (const row of rows) {
			if (row.available === false) continue;
			const stored = storeRow(row.frontmatter);
			this.original.set(row.path, stored);
			this.desired.set(row.path, cloneStoredRow(stored));
		}
	}

	acceptSnapshot(snapshot: Record<string, unknown>): ChangePlan {
		const next = cloneSnapshot(snapshot);
		this.replayTransition(this.previousSnapshot, next);
		this.previousSnapshot = next;
		return this.plan();
	}

	plan(): ChangePlan {
		const changes: PropertyChange[] = [];
		const unchanged: string[] = [];
		for (const [path, beforeRow] of this.original) {
			const afterRow = this.desired.get(path)!;
			const keys = new Set([...beforeRow.keys(), ...afterRow.keys()]);
			let changed = false;
			for (const normalized of keys) {
				const before = beforeRow.get(normalized);
				const after = afterRow.get(normalized);
				if (sameValue(before?.value ?? MISSING, after?.value ?? MISSING)) continue;
				changed = true;
				changes.push({
					path,
					property: `note.${after?.key ?? before!.key}` as BasesPropertyId,
					before: before?.value ?? MISSING,
					after: after?.value ?? MISSING,
					kind: before === undefined ? 'create' : after === undefined ? 'remove' : 'set',
				});
			}
			if (!changed) unchanged.push(path);
		}
		changes.sort((a, b) => a.path.localeCompare(b.path) || String(a.property).localeCompare(String(b.property)));
		return {
			label: `Set ${changes.length} propert${changes.length === 1 ? 'y change' : 'y changes'}`,
			changes,
			unchanged: unchanged.sort((a, b) => a.localeCompare(b)),
			skipped: [...this.skipped],
		};
	}

	private replayTransition(previous: Record<string, unknown>, next: Record<string, unknown>): void {
		const previousKeys = objectKeys(previous);
		const nextKeys = objectKeys(next);
		const removed = [...previousKeys.keys()].filter((key) => !nextKeys.has(key));
		const added = [...nextKeys.keys()].filter((key) => !previousKeys.has(key));
		const usedAdded = new Set<string>();
		const renamedRemoved = new Set<string>();

		// Native rename emits one removed and one added key. Move the actual
		// value on each note, not the synthetic null standing for mixed values.
		for (const from of removed) {
			const match = added.find((to) => !usedAdded.has(to) && sameValue(previousKeys.get(from)!.value, nextKeys.get(to)!.value));
			if (!match) continue;
			renamedRemoved.add(from);
			usedAdded.add(match);
			for (const row of this.desired.values()) {
				const source = row.get(from);
				row.delete(from);
				if (source) row.set(match, { key: nextKeys.get(match)!.key, value: cloneValue(source.value) });
			}
		}
		for (const normalized of removed) {
			if (!renamedRemoved.has(normalized)) for (const row of this.desired.values()) row.delete(normalized);
		}
		for (const normalized of added) {
			if (usedAdded.has(normalized)) continue;
			const entry = nextKeys.get(normalized)!;
			for (const row of this.desired.values()) row.set(normalized, { key: entry.key, value: cloneValue(entry.value) });
		}
		for (const [normalized, entry] of nextKeys) {
			const old = previousKeys.get(normalized);
			if (!old || sameValue(old.value, entry.value)) continue;
			for (const row of this.desired.values()) row.set(normalized, { key: entry.key, value: cloneValue(entry.value) });
		}
	}
}

function normalizeKey(key: string): string { return key.toLocaleLowerCase(); }
function lookup(values: ReadonlyMap<string, unknown>, normalized: string): unknown | typeof MISSING {
	for (const [key, value] of values) if (normalizeKey(key) === normalized) return value;
	return MISSING;
}
function objectKeys(snapshot: Record<string, unknown>): Map<string, StoredValue> {
	const result = new Map<string, StoredValue>();
	for (const [key, value] of Object.entries(snapshot)) result.set(normalizeKey(key), { key, value });
	return result;
}
function storeRow(values: ReadonlyMap<string, unknown>): StoredRow {
	const row: StoredRow = new Map();
	for (const [key, value] of values) row.set(normalizeKey(key), { key, value: cloneValue(value) });
	return row;
}
function cloneStoredRow(row: StoredRow): StoredRow {
	return new Map([...row].map(([key, entry]) => [key, { key: entry.key, value: cloneValue(entry.value) }]));
}
function cloneSnapshot(snapshot: Record<string, unknown>): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(snapshot)) result[key] = cloneValue(value);
	return result;
}
function cloneValue(value: unknown): unknown {
	if (value instanceof Date) return new Date(value.getTime());
	if (Array.isArray(value)) return value.map(cloneValue);
	if (value && typeof value === 'object') {
		const result: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value as Record<string, unknown>)) result[key] = cloneValue(child);
		return result;
	}
	return value;
}
function sameValue(left: unknown, right: unknown): boolean {
	if (left === MISSING || right === MISSING) return left === right;
	return valueSeed(left) === valueSeed(right);
}
function valueSeed(value: unknown): string {
	if (value instanceof Date) return `date:${value.toISOString()}`;
	if (Array.isArray(value)) return `array:[${value.map(valueSeed).join(',')}]`;
	if (value && typeof value === 'object') return `object:{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${valueSeed(child)}`).join(',')}}`;
	return `${typeof value}:${String(value)}`;
}
