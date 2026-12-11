export type ChartAggregation = 'count' | 'sum' | 'average' | 'min' | 'max';
export interface ChartSample { label: string; value: unknown; path: string }
export interface ChartBucket { label: string; value: number; paths: string[] }

/** Missing/boolean/non-numeric values are not zero-valued measurements. */
export function chartNumber(value: unknown): number | null {
	if (value == null || typeof value === 'boolean') return null;
	const text = String(value).trim();
	if (!text || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
	const number = Number(text);
	return Number.isFinite(number) ? number : null;
}

export function aggregateChart(samples: ChartSample[], aggregation: ChartAggregation): ChartBucket[] {
	const groups = new Map<string, { sum: number; count: number; min: number; max: number; paths: Set<string> }>();
	for (const sample of samples) {
		const value = aggregation === 'count' ? 1 : chartNumber(sample.value);
		if (value === null) continue;
		const label = sample.label.trim() || 'No value';
		let group = groups.get(label);
		if (!group) groups.set(label, group = { sum: 0, count: 0, min: Infinity, max: -Infinity, paths: new Set() });
		if (group.paths.has(sample.path)) continue;
		group.paths.add(sample.path);
		group.sum += value;
		group.count++;
		group.min = Math.min(group.min, value);
		group.max = Math.max(group.max, value);
	}
	return [...groups].map(([label, group]) => ({ label, paths: [...group.paths],
		value: aggregation === 'average' ? group.sum / group.count : aggregation === 'min' ? group.min
			: aggregation === 'max' ? group.max : group.sum })).filter(bucket => Number.isFinite(bucket.value));
}

export function chartDomain(buckets: ChartBucket[]): [number, number] {
	let low = 0, high = 0;
	for (const bucket of buckets) { low = Math.min(low, bucket.value); high = Math.max(high, bucket.value); }
	return low === high ? [0, 1] : [low, high];
}
