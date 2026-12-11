import { performance } from 'node:perf_hooks';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const vault = process.argv[2] ?? String.raw`C:\Users\Lilly\vault`;
const basePath = process.argv[3] ?? join(vault, 'Meta', 'Bases', 'Notion folders.base');
const targetRows = Number(process.argv[4] ?? 3000);
const baseText = readFileSync(basePath, 'utf8');
if (!/type:\s*views-search\b/.test(baseText)) throw new Error(`No Search view in ${basePath}`);

function inventory(root) {
	const files = [];
	const walk = (folder) => {
		for (const item of readdirSync(folder, { withFileTypes: true })) {
			if (item.name === '.git' || item.name === '.obsidian') continue;
			const absolute = join(folder, item.name);
			if (item.isDirectory()) walk(absolute);
			else if (item.isFile()) {
				const stat = statSync(absolute);
				const path = relative(root, absolute).split(sep).join('/');
				files.push({ path, name: item.name, basename: item.name.slice(0, -extname(item.name).length) || item.name, mtime: stat.mtimeMs });
			}
		}
	};
	walk(root);
	return files.sort((a, b) => a.path.localeCompare(b.path));
}

function offsetWindow(offsets, scrollTop, viewportHeight, overscan = 10) {
	const count = offsets.length - 1;
	const itemAt = (position) => {
		let low = 0;
		let high = count;
		while (low < high) {
			const mid = Math.floor((low + high) / 2);
			if (offsets[mid + 1] <= position) low = mid + 1;
			else high = mid;
		}
		return Math.min(count - 1, low);
	};
	const first = itemAt(Math.max(0, scrollTop));
	const last = itemAt(Math.max(0, scrollTop) + viewportHeight);
	return { start: Math.max(0, first - overscan), end: Math.min(count, Math.max(first + 1, last + 1 + overscan)) };
}

function columnWindow(widths, leading, gap, left, viewport, overscan = viewport) {
	let x = leading + gap;
	const result = [];
	for (let index = 0; index < widths.length; index += 1) {
		const end = x + widths[index];
		if (end >= left - overscan && x <= left + viewport + overscan) result.push(index);
		x = end + gap;
	}
	return result;
}

function percentile(values, fraction) {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

const inventoryStarted = performance.now();
const allFiles = inventory(vault);
const entries = allFiles.slice(0, targetRows);
if (entries.length < targetRows) throw new Error(`Base-sized vault inventory has only ${entries.length} files; need ${targetRows}`);
const inventoryMs = performance.now() - inventoryStarted;

const records = new Map();
const cache = new Map();
const modelSamples = [];
for (let pass = 0; pass < 50; pass += 1) {
	const started = performance.now();
	const seen = new Set();
	const rows = [];
	for (let index = 0; index < entries.length; index += 1) {
		const entry = entries[index];
		seen.add(entry.path);
		const identity = `${entry.basename} ${entry.name} ${entry.path}`.toLowerCase();
		let record = records.get(entry.path);
		if (!record) records.set(entry.path, record = { ...entry, identityText: identity, searchText: identity });
		record.mtime = entry.mtime;
		record.identityText = identity;
		record.searchText = cache.get(entry.path)?.mtime === entry.mtime ? cache.get(entry.path).text : identity;
		rows.push({ path: entry.path, key: `0:${index}:${entry.path}`, record });
	}
	for (const path of records.keys()) if (!seen.has(path)) records.delete(path);
	modelSamples.push(performance.now() - started);
}

const indexStarted = performance.now();
for (const entry of entries) {
	const text = `${entry.basename} ${entry.name} ${entry.path} ${entry.mtime}`.toLowerCase();
	cache.set(entry.path, { mtime: entry.mtime, text });
	records.get(entry.path).searchText = text;
}
const indexMs = performance.now() - indexStarted;

const rowHeight = 44;
const viewportHeight = 720;
const viewportWidth = 1100;
const offsets = Array.from({ length: entries.length + 1 }, (_, index) => index * rowHeight);
const frameSamples = [];
let maxMountedRows = 0;
let maxMountedCells = 0;
let previousKeys = new Set();
for (let frame = 0; frame < 2000; frame += 1) {
	const started = performance.now();
	const maxScroll = offsets[offsets.length - 1] - viewportHeight;
	const scrollTop = (frame / 1999) * maxScroll;
	const horizontal = frame % 400 < 200 ? 0 : 600;
	const window = offsetWindow(offsets, scrollTop, viewportHeight);
	const columns = columnWindow([185.7969, 240], 640, 8, horizontal, viewportWidth);
	const nextKeys = new Set();
	for (let index = window.start; index < window.end; index += 1) nextKeys.add(`0:${index}:${entries[index].path}`);
	for (const key of previousKeys) if (!nextKeys.has(key)) previousKeys.delete(key);
	for (const key of nextKeys) previousKeys.add(key);
	const mountedRows = nextKeys.size;
	const mountedCells = mountedRows * (1 + columns.length);
	maxMountedRows = Math.max(maxMountedRows, mountedRows);
	maxMountedCells = Math.max(maxMountedCells, mountedCells);
	frameSamples.push(performance.now() - started);
}

const result = {
	base: relative(vault, basePath).split(sep).join('/'),
	vaultFilesMatchingBaseScope: allFiles.length,
	benchmarkedRows: entries.length,
	inventoryMs: Number(inventoryMs.toFixed(2)),
	model: {
		coldMs: Number(modelSamples[0].toFixed(2)),
		warmP95Ms: Number(percentile(modelSamples.slice(1), 0.95).toFixed(2)),
		warmMaxMs: Number(Math.max(...modelSamples.slice(1)).toFixed(2)),
	},
	index: { coldMs: Number(indexMs.toFixed(2)), cachedFiles: cache.size },
	scrollCore: {
		frames: frameSamples.length,
		p95Ms: Number(percentile(frameSamples, 0.95).toFixed(3)),
		maxMs: Number(Math.max(...frameSamples).toFixed(3)),
		maxMountedRows,
		maxMountedCells,
	},
};

console.log(JSON.stringify(result, null, 2));
if (result.model.warmP95Ms > 16 || result.scrollCore.p95Ms > 8 || maxMountedRows > 50) process.exitCode = 1;
