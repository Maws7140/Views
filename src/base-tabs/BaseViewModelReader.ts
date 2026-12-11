import { App, parseYaml, TFile } from 'obsidian';
import { LEGACY_VIEW_TYPE_IDS } from '../logic/viewTypeMigration';
import { viewDefinitionsByType } from '../views/definitions';
import { normalizeViewIcon } from '../logic/baseViewIcons';

export interface BaseViewTabModel {
	index: number;
	name: string;
	icon: string;
	type: string;
	customIcon: string | null;
	active: boolean;
}

interface BaseDefinition {
	views?: Array<{ name?: unknown; type?: unknown; viewsIcon?: unknown }>;
}

/**
 * Bases' own view types. Ours are not listed here: they come from
 * `VIEW_DEFINITIONS`, the same record Obsidian is handed at registration, so a
 * view added to this plugin cannot end up with a tab icon that disagrees with
 * its icon in the Views menu. Keeping our views here by hand was the bug: six
 * of the eight had never been added, so their tabs drew the generic panel
 * glyph. What is left is the core types, which are Obsidian's to change and
 * ours only to recognise.
 */
const CORE_VIEW_ICONS: Record<string, string> = {
	table: 'table-2',
	cards: 'layout-grid',
	list: 'list',
	map: 'map',
	calendar: 'calendar-days',
	timeline: 'gantt-chart-square',
};

/** What a view type Bases does not know and this plugin did not register gets:
 * another plugin's view, or a `.base` file written by a newer Obsidian. */
const UNKNOWN_VIEW_ICON = 'panels-top-left';

/**
 * The icon for a `.base` file's view `type`.
 *
 * Legacy ids resolve through the migration's own table rather than through
 * duplicate entries here, so a file that has not been rewritten yet still
 * shows the right tab in the moment between plugin load and the migration.
 */
export function viewTypeIcon(type: string): string {
	const resolved = LEGACY_VIEW_TYPE_IDS[type] ?? type;
	return viewDefinitionsByType().get(resolved)?.icon
		?? CORE_VIEW_ICONS[resolved]
		?? UNKNOWN_VIEW_ICON;
}

export class BaseViewModelReader {
	constructor(private readonly app: App) {}

	async read(file: TFile | null, currentName: string): Promise<BaseViewTabModel[]> {
		if (!(file instanceof TFile) || file.extension !== 'base') return [];
		const source = await this.app.vault.cachedRead(file);
		let views: Array<{ name?: unknown; type?: unknown; viewsIcon?: unknown }> = [];
		try {
			const definition = parseYaml(source) as BaseDefinition | null;
			views = Array.isArray(definition?.views) ? definition.views : [];
		} catch (error) {
			console.warn('[Views] Falling back to structural Base view parsing.', error);
		}
		if (!views.length) views = this.parseViewBlocks(source);
		return views.flatMap((view, index) => {
			const name = typeof view.name === 'string' ? view.name.trim() : '';
			if (!name) return [];
			const type = typeof view.type === 'string' ? view.type : '';
			return [{
				index,
				name,
				type,
				customIcon: normalizeViewIcon(view.viewsIcon),
				icon: normalizeViewIcon(view.viewsIcon) ?? viewTypeIcon(type),
				active: name === currentName,
			}];
		});
	}

	private parseViewBlocks(source: string): Array<{ name: string; type: string; viewsIcon?: string }> {
		const views: Array<{ name: string; type: string; viewsIcon?: string }> = [];
		let inViews = false;
		let current: { name: string; type: string; viewsIcon?: string } | null = null;
		for (const line of source.split(/\r?\n/)) {
			if (/^views:\s*$/.test(line)) {
				inViews = true;
				continue;
			}
			if (!inViews) continue;
			if (/^\S/.test(line)) break;
			const start = line.match(/^\s{2}-\s+type:\s*(.+?)\s*$/);
			if (start) {
				if (current?.name) views.push(current);
				current = { name: '', type: this.unquote(start[1] ?? '') };
				continue;
			}
			const name = line.match(/^\s{4}name:\s*(.+?)\s*$/);
			if (name && current) current.name = this.unquote(name[1] ?? '');
			const icon = line.match(/^\s{4}viewsIcon:\s*(.+?)\s*$/);
			if (icon && current) current.viewsIcon = this.unquote(icon[1] ?? '');
		}
		if (current?.name) views.push(current);
		return views;
	}

	private unquote(value: string): string {
		const trimmed = value.trim();
		if ((trimmed.startsWith('"') && trimmed.endsWith('"'))
			|| (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
			return trimmed.slice(1, -1);
		}
		return trimmed;
	}
}
