import { BasesView, Modal, TFile, type QueryController, type ViewOption } from 'obsidian';
import type ViewsPlugin from './main';
import { aggregateChart, type ChartAggregation, type ChartBucket, type ChartSample } from './charts/chartModel';
import { renderChart, type ChartMode } from './charts/ChartRenderer';
import { stringifyValue } from './logic/graphModel';
import { resolveColorPalette, stableColor } from './table-colors/palettes';

export const ChartViewType = 'views-charts';

export class ChartView extends BasesView {
	type = ChartViewType;
	private readonly host: HTMLElement;
	private readonly unsubscribe: () => void;
	constructor(private readonly plugin: ViewsPlugin, controller: QueryController, container: HTMLElement) {
		super(controller);
		this.host = container.createDiv({ cls: 'views-chart-host' });
		this.unsubscribe = plugin.onPropertyColorSettingsChanged(() => this.onDataUpdated());
	}
	onunload(): void { this.unsubscribe(); this.host.remove(); }
	static getViewOptions(): ViewOption[] {
		return [
			{ type: 'dropdown', key: 'chartMode', displayName: 'Chart', default: 'bar', options: { bar: 'Bar', horizontal: 'Horizontal bar', line: 'Line', pie: 'Pie', donut: 'Donut' } },
			{ type: 'property', key: 'categoryProperty', displayName: 'Category / X axis', placeholder: 'Use the base’s Group by', filter: () => true },
			{ type: 'dropdown', key: 'aggregation', displayName: 'Calculate', default: 'count', options: { count: 'Count notes', sum: 'Sum', average: 'Average', min: 'Minimum', max: 'Maximum' } },
			{ type: 'property', key: 'valueProperty', displayName: 'Value / Y axis', placeholder: 'Numeric property for calculations', filter: () => true },
			{ type: 'dropdown', key: 'chartSort', displayName: 'Category order', default: 'base', options: { base: 'Base order', label: 'Category ascending', descending: 'Value descending', ascending: 'Value ascending' } },
		];
	}
	onDataUpdated(): void {
		const modes: ChartMode[] = ['bar', 'horizontal', 'line', 'pie', 'donut'];
		const storedMode = this.config.get('chartMode');
		const mode = modes.includes(storedMode as ChartMode) ? storedMode as ChartMode : 'bar';
		const operations: ChartAggregation[] = ['count', 'sum', 'average', 'min', 'max'];
		const storedOp = this.config.get('aggregation');
		const aggregation = operations.includes(storedOp as ChartAggregation) ? storedOp as ChartAggregation : 'count';
		const category = this.config.getAsPropertyId('categoryProperty');
		const value = this.config.getAsPropertyId('valueProperty');
		if (aggregation !== 'count' && !value) {
			this.host.empty(); this.host.createDiv({ cls: 'views-chart-empty', text: 'Choose a numeric Value / Y axis property in the view settings.' }); return;
		}
		const samples: ChartSample[] = [];
		for (const group of this.data?.groupedData ?? []) {
			for (const entry of group.entries) samples.push({
				label: category ? stringifyValue(entry.getValue(category)) : stringifyValue(group.key) || 'All notes',
				value: value ? entry.getValue(value) : null, path: entry.file.path,
			});
		}
		const buckets = aggregateChart(samples, aggregation);
		const sort = this.config.get('chartSort');
		if (sort === 'label') buckets.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
		else if (sort === 'descending') buckets.sort((a, b) => b.value - a.value);
		else if (sort === 'ascending') buckets.sort((a, b) => a.value - b.value);
		const palette = resolveColorPalette(this.plugin.settings.colorPack, this.plugin.settings.customPalette);
		const overrides = category ? this.plugin.settings.propertyValueColorOverrides[String(category)] ?? {} : {};
		renderChart(this.host, buckets, mode, label => overrides[label] ?? stableColor(label, palette), bucket => this.showNotes(bucket));
	}
	private showNotes(bucket: ChartBucket): void {
		const modal = new Modal(this.app);
		modal.setTitle(bucket.label);
		modal.contentEl.createEl('p', { text: `${bucket.paths.length} contributing notes` });
		for (const path of bucket.paths) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			const link = modal.contentEl.createEl('a', { text: file.basename, cls: 'views-chart-note', attr: { href: '#', title: path } });
			link.addEventListener('click', event => { event.preventDefault(); modal.close(); void this.app.workspace.getLeaf(event.ctrlKey || event.metaKey).openFile(file); });
		}
		modal.open();
	}
}
