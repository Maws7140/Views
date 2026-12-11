import { CalendarView, CalendarViewType } from '../CalendarView';
import { CmsView, CmsViewType } from '../CmsView';
import { CollectionView, CollectionViewType } from '../CollectionView';
import { GraphView, GraphViewType } from '../GraphView';
import { HeatmapView, HeatmapViewType } from '../HeatmapView';
import { KanbanView, KanbanViewType } from '../KanbanView';
import { SearchView, SearchViewType } from '../SearchView';
import { TimelineView, TimelineViewType } from '../TimelineView';
import { TreeView, TreeViewType } from '../TreeView';
import { ChartView, ChartViewType } from '../ChartView';
import { NavigatorView, NavigatorViewType } from '../NavigatorView';
import { ExploreView, ExploreViewType } from '../ExploreView';
import { MatrixView, MatrixViewType } from '../MatrixView';
import type ViewsPlugin from '../main';
import type { BasesViewFactory, IconName, ViewOption } from 'obsidian';

/**
 * One Bases view, declared as data.
 *
 * `type`, `name` and `icon` sit out here rather than inside the call to
 * `registerBasesView` so that anything else needing to know what a view looks
 * like reads the same record Obsidian was handed. The horizontal tab strip is
 * the reason: it kept its own type-to-icon table, that table was never updated
 * as views were added, and six of the eight views drew the generic Bases panel
 * glyph on their tab. A second list of the same facts will always drift; there
 * is now one list.
 */
export interface ViewDefinition {
	/** The permanent wire id written into .base files. */
	type: string;
	/** As it reads in the Bases view selector. */
	name: string;
	icon: IconName;
	/** Takes the plugin because most views need it for settings and for the
	 * shared colour pipeline; Bases itself only ever sees the bound factory. */
	factory: (plugin: ViewsPlugin) => BasesViewFactory;
	options?: () => ViewOption[];
}

/** Add future Bases views here without expanding the plugin lifecycle entrypoint. */
export const VIEW_DEFINITIONS: readonly ViewDefinition[] = [
	{
		type: ExploreViewType,
		name: 'Views · Explore',
		icon: 'lucide-compass',
		factory: () => (controller, containerEl) => new ExploreView(controller, containerEl),
		options: ExploreView.getViewOptions,
	},
	{
		type: MatrixViewType,
		name: 'Views · Matrix',
		icon: 'lucide-table',
		factory: () => (controller, containerEl) => new MatrixView(controller, containerEl),
		options: MatrixView.getViewOptions,
	},
	{
		type: ChartViewType,
		name: 'Views · Charts',
		icon: 'lucide-chart-column',
		factory: (plugin) => (controller, containerEl) => new ChartView(plugin, controller, containerEl),
		options: ChartView.getViewOptions,
	},
	{
		type: NavigatorViewType,
		name: 'Views · List+',
		icon: 'lucide-list',
		factory: (plugin) => (controller, containerEl) => new NavigatorView(plugin, controller, containerEl),
		options: NavigatorView.getViewOptions,
	},
	{
		type: TimelineViewType,
		name: 'Views · Timeline',
		icon: 'lucide-chart-gantt',
		factory: (plugin) => (controller, containerEl) => new TimelineView(plugin, controller, containerEl),
		options: TimelineView.getViewOptions,
	},
	{
		type: KanbanViewType,
		name: 'Views · Kanban',
		icon: 'lucide-square-kanban',
		factory: (plugin) => (controller, containerEl) => new KanbanView(plugin, controller, containerEl),
		options: KanbanView.getViewOptions,
	},
	{
		type: HeatmapViewType,
		name: 'Views · Heatmap',
		// Obsidian's bundle spells it with the second hyphen, not Lucide's `grid-3x3`.
		icon: 'lucide-grid-3x-3',
		factory: () => (controller, containerEl) => new HeatmapView(controller, containerEl),
		options: HeatmapView.getViewOptions,
	},
	{
		type: CalendarViewType,
		name: 'Views · Calendar',
		icon: 'lucide-calendar-days',
		factory: (plugin) => (controller, containerEl) => new CalendarView(plugin, controller, containerEl),
		options: CalendarView.getViewOptions,
	},
	{
		type: SearchViewType,
		name: 'Views · Search',
		icon: 'lucide-search',
		factory: (plugin) => (controller, containerEl) => new SearchView(plugin, controller, containerEl),
		options: SearchView.getViewOptions,
	},
	{
		type: CollectionViewType,
		name: 'Views · Collection',
		icon: 'lucide-gallery-horizontal-end',
		factory: (plugin) => (controller, containerEl) => new CollectionView(plugin, controller, containerEl),
		options: CollectionView.getViewOptions,
	},
	{
		type: GraphViewType,
		name: 'Views · Graph',
		icon: 'lucide-git-fork',
		factory: (plugin) => (controller, containerEl) => new GraphView(plugin, controller, containerEl),
		options: GraphView.getViewOptions,
	},
	{
		type: TreeViewType,
		name: 'Views · Tree',
		// Verified present in Obsidian's bundled Lucide set; `network` and
		// `workflow` are not, and would have shipped as a blank icon.
		icon: 'lucide-list-tree',
		factory: (plugin) => (controller, containerEl) => new TreeView(plugin, controller, containerEl),
		options: TreeView.getViewOptions,
	},
	{
		type: CmsViewType,
		name: 'Views · CMS',
		// Verified present in Obsidian's bundled Lucide set; `grid-3x3`,
		// `sparkles` and `thermometer` are absent and would have shipped a
		// blank icon, the same trap `HeatmapView` and `TreeView` note above.
		icon: 'lucide-list-checks',
		factory: (plugin) => (controller, containerEl) => new CmsView(plugin, controller, containerEl),
		options: CmsView.getViewOptions,
	},
];

/**
 * Registers every view, and reports whether Bases accepted them all.
 *
 * `registerBasesView` returns false rather than throwing when Bases is off in
 * a vault, which is a state the plugin is expected to sit through quietly.
 */
export function registerViews(plugin: ViewsPlugin): boolean {
	let allRegistered = true;
	for (const view of VIEW_DEFINITIONS) {
		if (plugin.settings.hiddenViewTypes.includes(view.type)) continue;
		const registered = plugin.registerBasesView(view.type, {
			name: view.name,
			icon: view.icon,
			factory: view.factory(plugin),
			options: view.options,
		});
		if (!registered) allRegistered = false;
	}
	return allRegistered;
}

let byType: Map<string, ViewDefinition> | null = null;

/**
 * Every view this plugin registers, by wire id, for anything that has a
 * `.base` file's `type` string and needs to know what it is.
 *
 * Built on first call rather than at module load. This module imports every
 * view class, and the tab strip that reads this is reached from `main.ts`, so
 * the import graph has a cycle in it; a map built while that cycle is still
 * resolving would read half-initialised type constants.
 */
export function viewDefinitionsByType(): Map<string, ViewDefinition> {
	if (byType === null) byType = new Map(VIEW_DEFINITIONS.map((view) => [view.type, view]));
	return byType;
}
