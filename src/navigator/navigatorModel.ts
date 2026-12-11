import type { BasesSortConfig } from 'obsidian';

export type BasesFilterConfig = string | { and: BasesFilterConfig[] } | { or: BasesFilterConfig[] } | { not: BasesFilterConfig };

export interface NavigatorSection {
	id: string;
	name: string;
	/** Legacy selector fields remain readable so existing List+ sections migrate
	 * without changing what they contain. New sections use `filters` instead. */
	source?: 'all' | 'folder' | 'property';
	property?: string;
	value?: string;
	filters?: BasesFilterConfig | null;
	sort?: BasesSortConfig[];
	/** Positive integer maximum. Missing means show every matching result. */
	limit?: number;
}
export interface NavigatorEntry { file: { path: string }; value: (property: string) => string[] }

export function readSections(raw: unknown): NavigatorSection[] | null {
	if (!Array.isArray(raw)) return null;
	const ids = new Set<string>();
	return raw.flatMap(item => {
		if (!item || typeof item !== 'object') return [];
		const s = item as Partial<NavigatorSection>;
		if (typeof s.id !== 'string' || !s.id || ids.has(s.id) || typeof s.name !== 'string' || !s.name.trim()) return [];
		if (s.source !== undefined && s.source !== 'all' && s.source !== 'folder' && s.source !== 'property') return [];
		const source = s.source === 'folder' || s.source === 'property' ? s.source : 'all';
		ids.add(s.id);
		const sort = Array.isArray(s.sort) ? s.sort.flatMap(item => item && typeof item === 'object'
			&& typeof item.property === 'string' && (item.direction === 'ASC' || item.direction === 'DESC')
			? [{ property: item.property as BasesSortConfig['property'], direction: item.direction }]
			: []) : [];
		const limit = typeof s.limit === 'number' && Number.isFinite(s.limit) && s.limit >= 1 ? Math.floor(s.limit) : undefined;
		const legacy = !('filters' in s) && !('sort' in s) && !('limit' in s);
		return [{ id: s.id, name: s.name.trim(), source,
			property: typeof s.property === 'string' ? s.property : '', value: typeof s.value === 'string' ? s.value : '',
			...('filters' in s ? { filters: (s.filters ?? null) as BasesFilterConfig | null } : {}), ...(legacy ? {} : { sort }),
			...(limit === undefined ? {} : { limit }) }];
	});
}

export function applySectionLimit<T>(entries: T[], limit: number | undefined): T[] {
	return typeof limit === 'number' && Number.isFinite(limit) && limit >= 1
		? entries.slice(0, Math.floor(limit))
		: entries;
}

/** Section rules only filter query results. They never broaden the base or write notes. */
export function inSection(entry: NavigatorEntry, section: NavigatorSection): boolean {
	if (section.source === 'all') return true;
	if (section.source === 'folder') {
		const folder = (section.value ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
		return !folder || entry.file.path.startsWith(folder + '/');
	}
	if (!(section.property ?? '').trim()) return false;
	const property = /^(note|file|formula)\./.test(section.property!) ? section.property! : `note.${section.property}`;
	return entry.value(property).some(value => value === (section.value ?? '').trim());
}

export function stringList(raw: unknown): string[] {
	return Array.isArray(raw) ? [...new Set(raw.filter((v): v is string => typeof v === 'string'))] : [];
}
