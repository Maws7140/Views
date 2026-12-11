import { chartDomain, type ChartBucket } from './chartModel';

export type ChartMode = 'bar' | 'horizontal' | 'line' | 'pie' | 'donut';
const NS = 'http://www.w3.org/2000/svg';
const format = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Responsive SVG marks, backed by an accessible data table and note drill-down. */
export function renderChart(host: HTMLElement, buckets: ChartBucket[], mode: ChartMode,
	color: (label: string) => string, onSelect: (bucket: ChartBucket) => void): void {
	host.empty();
	if (buckets.length === 0) { host.createDiv({ cls: 'views-chart-empty', text: 'No chart data. Choose a category and, for calculations, a numeric property.' }); return; }
	const circular = mode === 'pie' || mode === 'donut';
	if (circular && (buckets.some(b => b.value < 0) || !buckets.some(b => b.value > 0))) {
		host.createDiv({ cls: 'views-chart-empty', text: 'Pie and donut charts need non-negative values and a positive total. Use bar or line for signed values.' });
	} else {
		const scroll = host.createDiv({ cls: 'views-chart-plot' });
		const svg = document.createElementNS(NS, 'svg');
		const width = circular ? 600 : Math.max(600, buckets.length * (mode === 'horizontal' ? 0 : 54));
		const height = mode === 'horizontal' ? Math.max(320, buckets.length * 32 + 60) : 360;
		svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
		svg.setAttribute('role', 'img');
		svg.setAttribute('aria-label', `${mode} chart. Values and note links are in the table below.`);
		svg.style.minWidth = `${Math.min(width, circular ? 0 : width)}px`;
		scroll.appendChild(svg);
		const element = (tag: string, attrs: Record<string, string | number>, parent: Element = svg): SVGElement => {
			const el = document.createElementNS(NS, tag);
			for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
			parent.appendChild(el); return el;
		};
		const mark = (el: SVGElement, bucket: ChartBucket): void => {
			el.setAttribute('class', 'views-chart-mark');
			element('title', {}, el).textContent = `${bucket.label}: ${format(bucket.value)}`;
			el.addEventListener('click', () => onSelect(bucket));
		};
		if (circular) {
			// Scale first to avoid overflow when individually finite values have an infinite sum.
			const maximum = Math.max(...buckets.map(b => b.value));
			const total = buckets.reduce((sum, b) => sum + b.value / maximum, 0);
			let angle = -Math.PI / 2;
			for (const bucket of buckets) {
				if (bucket.value <= 0) continue;
				const sweep = bucket.value / maximum / total * Math.PI * 2;
				const end = angle + sweep;
				if (sweep >= Math.PI * 2 - 1e-10) mark(element('circle', { cx: 300, cy: 170, r: 140, fill: color(bucket.label) }), bucket);
				else mark(element('path', { d: `M 300 170 L ${300 + Math.cos(angle) * 140} ${170 + Math.sin(angle) * 140} A 140 140 0 ${sweep > Math.PI ? 1 : 0} 1 ${300 + Math.cos(end) * 140} ${170 + Math.sin(end) * 140} Z`, fill: color(bucket.label) }), bucket);
				angle = end;
			}
			if (mode === 'donut') element('circle', { cx: 300, cy: 170, r: 88, class: 'views-chart-hole' });
		} else {
			const [low, high] = chartDomain(buckets);
			const horizontal = mode === 'horizontal';
			const span = high - low;
			const ratio = (value: number) => Number.isFinite(span) ? (value - low) / span : (value / 2 - low / 2) / (high / 2 - low / 2);
			const position = (value: number) => horizontal ? 140 + ratio(value) * (width - 170) : 290 - ratio(value) * 260;
			for (let i = 0; i <= 4; i++) {
				const value = low * (1 - i / 4) + high * i / 4;
				const p = position(value);
				element('line', horizontal ? { x1: p, x2: p, y1: 20, y2: height - 35, class: 'views-chart-grid' }
					: { x1: 65, x2: width - 20, y1: p, y2: p, class: 'views-chart-grid' });
				element('text', horizontal ? { x: p, y: height - 10, 'text-anchor': 'middle' }
					: { x: 55, y: p + 4, 'text-anchor': 'end' }).textContent = format(value);
			}
			const step = (width - 90) / buckets.length;
			const points: string[] = [];
			buckets.forEach((bucket, i) => {
				const x = 65 + (i + 0.5) * step;
				const p = position(bucket.value), zero = position(0);
				if (horizontal) {
					const y = 25 + i * 32;
					mark(element('rect', { x: Math.min(zero, p), y, width: Math.max(1, Math.abs(p - zero)), height: 20, rx: 3, fill: color(bucket.label) }), bucket);
					element('text', { x: 130, y: y + 14, 'text-anchor': 'end' }).textContent = bucket.label.slice(0, 19);
				} else {
					if (mode === 'line') { points.push(`${x},${p}`); }
					else mark(element('rect', { x: x - step * 0.32, y: Math.min(zero, p), width: step * 0.64, height: Math.max(1, Math.abs(zero - p)), rx: 3, fill: color(bucket.label) }), bucket);
					element('text', { x, y: 312, 'text-anchor': 'middle' }).textContent = bucket.label.slice(0, 10);
				}
			});
			if (mode === 'line') {
				element('polyline', { points: points.join(' '), fill: 'none', stroke: 'var(--interactive-accent)', 'stroke-width': 3 });
				buckets.forEach((bucket, i) => mark(element('circle', { cx: 65 + (i + 0.5) * step, cy: position(bucket.value), r: 5, fill: color(bucket.label) }), bucket));
			}
		}
	}
	const table = host.createEl('table', { cls: 'views-chart-data' });
	table.createEl('caption', { text: 'Chart data — select a category to see its notes' });
	const header = table.createEl('thead').createEl('tr');
	for (const label of ['Category', 'Value', 'Notes']) header.createEl('th', { text: label, attr: { scope: 'col' } });
	const body = table.createEl('tbody');
	for (const bucket of buckets) {
		const row = body.createEl('tr');
		const button = row.createEl('td').createEl('button', { cls: 'views-chart-category', text: bucket.label });
		button.style.setProperty('--chart-color', color(bucket.label));
		button.addEventListener('click', () => onSelect(bucket));
		row.createEl('td', { text: format(bucket.value) });
		row.createEl('td', { text: String(bucket.paths.length) });
	}
}
