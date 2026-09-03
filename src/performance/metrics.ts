const DEBUG_KEY = 'views.debug.performance';

export function performanceMetricsEnabled(): boolean {
	try {
		return window.localStorage.getItem(DEBUG_KEY) !== null;
	} catch {
		return false;
	}
}

/**
 * Aggregated samples, readable from the console as `window.__viewsPerf`. Frame
 * timings are useless one line at a time, so they are summarised instead.
 */
interface PerformanceSummary {
	count: number;
	totalMs: number;
	maxMs: number;
	p95Ms: number;
	/** A bounded recent window keeps percentile calculation useful without
	 * turning debug instrumentation into a memory leak. */
	samplesMs: number[];
	last: Record<string, number>;
}

const MAX_SAMPLES = 120;

function sink(): Record<string, PerformanceSummary> {
	const scope = window as unknown as { __viewsPerf?: Record<string, PerformanceSummary> };
	if (!scope.__viewsPerf) scope.__viewsPerf = {};
	return scope.__viewsPerf;
}

export function reportPerformance(name: string, startedAt: number, fields: Record<string, number>): void {
	if (!performanceMetricsEnabled()) return;
	const durationMs = performance.now() - startedAt;
	const store = sink();
	const summary = store[name] ?? { count: 0, totalMs: 0, maxMs: 0, p95Ms: 0, samplesMs: [], last: {} };
	const roundedDuration = Number(durationMs.toFixed(2));
	summary.count += 1;
	summary.totalMs = Number((summary.totalMs + durationMs).toFixed(2));
	summary.maxMs = Math.max(summary.maxMs, roundedDuration);
	summary.samplesMs.push(roundedDuration);
	if (summary.samplesMs.length > MAX_SAMPLES) summary.samplesMs.splice(0, summary.samplesMs.length - MAX_SAMPLES);
	const sorted = [...summary.samplesMs].sort((a, b) => a - b);
	summary.p95Ms = sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
	summary.last = { durationMs: roundedDuration, ...fields };
	store[name] = summary;
	if (window.localStorage.getItem(DEBUG_KEY) === 'verbose') {
		console.info(`[Views performance] ${name}`, { durationMs: Number(durationMs.toFixed(2)), ...fields });
	}
}
