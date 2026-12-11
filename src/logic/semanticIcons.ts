export type IconProvider = 'notebook-navigator' | 'iconic' | 'none';
export type IconScope = 'properties' | 'folders' | 'tags';
export interface SemanticIconRegistry {
	version: 1;
	enabled: boolean;
	provider: IconProvider;
	inheritFolderIcons: boolean;
	properties: Record<string, string>;
	folders: Record<string, string>;
	tags: Record<string, string>;
	values: Record<string, Record<string, string>>;
	/** Properties whose type icon repeats in every cell of the column. */
	cellIcons: Record<string, true>;
}

export function emptyIconRegistry(): SemanticIconRegistry {
	return { version: 1, enabled: true, provider: 'notebook-navigator', inheritFolderIcons: true, properties: {}, folders: {}, tags: {}, values: {}, cellIcons: {} };
}

export function isCellIconRepeat(registry: SemanticIconRegistry, property: string): boolean {
	return Object.prototype.hasOwnProperty.call(registry.cellIcons, normalizePropertyIconKey(property));
}

export function setCellIconRepeat(registry: SemanticIconRegistry, property: string, repeat: boolean): void {
	const key = normalizePropertyIconKey(property);
	if (repeat) Object.defineProperty(registry.cellIcons, key, { value: true, enumerable: true, writable: true, configurable: true });
	else delete registry.cellIcons[key];
}

export function normalizePropertyIconKey(raw: string): string {
	const key = raw.trim();
	if (key.startsWith('file.') || key.startsWith('formula.')) return key;
	return `note.${key.replace(/^note\./, '').toLocaleLowerCase()}`;
}
export function normalizeFolderIconKey(raw: string): string { return raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''); }
export function normalizeTagIconKey(raw: string): string { return raw.trim().replace(/^#/, '').toLocaleLowerCase(); }

export function iconValueKey(value: unknown): string | null {
	if (typeof value === 'string') return value.trim() ? `s:${value.trim()}` : null;
	if (typeof value === 'boolean') return `b:${value}`;
	if (typeof value === 'number' && Number.isFinite(value)) return `n:${value}`;
	return null;
}

/** True when a cell has nothing worth decorating: no value, no pill, no control. */
export function isEmptyIconValue(value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (typeof value === 'string') return !value.trim();
	if (Array.isArray(value)) return value.length === 0;
	return false;
}

export function folderAncestors(raw: string, inherit: boolean): string[] {
	const path = normalizeFolderIconKey(raw), result = [path];
	if (!inherit) return result;
	let current = path;
	while (current) { current = current.includes('/') ? current.slice(0, current.lastIndexOf('/')) : ''; result.push(current); }
	return result;
}

function cleanFlags(raw: unknown): Record<string, true> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	return Object.fromEntries(Object.entries(raw).filter(([, on]) => on === true)
		.map(([key]) => [normalizePropertyIconKey(key), true as const]));
}

function cleanMap(raw: unknown, normalize: (key: string) => string): Record<string, string> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	return Object.fromEntries(Object.entries(raw).filter(([, icon]) => typeof icon === 'string' && !!icon.trim())
		.map(([key, icon]) => [normalize(key), (icon as string).trim()]));
}

/** Reject unsupported versions instead of silently discarding future data. */
export function parseIconRegistry(text: string): SemanticIconRegistry {
	const raw = JSON.parse(text) as Partial<SemanticIconRegistry>;
	if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1) throw new Error('Unsupported icon assignments format. Expected version 1.');
	const values = raw.values && typeof raw.values === 'object' && !Array.isArray(raw.values) ? raw.values : {};
	return {
		...emptyIconRegistry(), enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
		provider: raw.provider === 'none' || raw.provider === 'iconic' ? raw.provider : 'notebook-navigator',
		inheritFolderIcons: raw.inheritFolderIcons !== false,
		properties: cleanMap(raw.properties, normalizePropertyIconKey), folders: cleanMap(raw.folders, normalizeFolderIconKey),
		tags: cleanMap(raw.tags, normalizeTagIconKey),
		values: Object.fromEntries(Object.entries(values).map(([property, entries]) => [normalizePropertyIconKey(property), cleanMap(entries, key => key)])),
		cellIcons: cleanFlags(raw.cellIcons),
	};
}

export function ownIcon(map: Record<string, string> | undefined, key: string): string | null {
	return map && Object.prototype.hasOwnProperty.call(map, key) && typeof map[key] === 'string' ? map[key] : null;
}

export function putIcon(map: Record<string, string>, key: string, icon: string | null): void {
	if (icon === null) delete map[key];
	else Object.defineProperty(map, key, { value: icon, enumerable: true, writable: true, configurable: true });
}

export function iconCandidates(...icons: (string | null | undefined)[]): string[] {
	return [...new Set(icons.map(icon => icon?.trim()).filter((icon): icon is string => !!icon))];
}

/** Explicit overrides are a separate tier; only the selected provider participates. */
export function folderIconCandidates(registry: SemanticIconRegistry, path: string, providerIcon: (path: string) => string | null): string[] {
	const ancestors = folderAncestors(path, registry.inheritFolderIcons);
	return iconCandidates(...ancestors.map(key => ownIcon(registry.folders, key)),
		...(registry.provider === 'none' ? [] : ancestors.map(providerIcon)), 'folder-closed');
}

export function valueIconOverride(registry: SemanticIconRegistry, property: string, value: unknown): string | null {
	const key = iconValueKey(value);
	const propertyKey = normalizePropertyIconKey(property);
	return key && Object.prototype.hasOwnProperty.call(registry.values, propertyKey) ? ownIcon(registry.values[propertyKey], key) : null;
}

export const FILE_PROPERTY_ICONS: Record<string, string> = {
	'file.name': 'file-text', 'file.basename': 'file-text', 'file.fullname': 'file-text', 'file.file': 'file-text',
	'file.path': 'route', 'file.folder': 'folder-closed', 'file.ext': 'file-type', 'file.size': 'hard-drive',
	'file.ctime': 'clock', 'file.mtime': 'clock', 'file.tags': 'tags',
	'file.links': 'link', 'file.backlinks': 'link-2', 'file.embeds': 'image', 'file.properties': 'list-filter',
};

export function defaultPropertyIcon(property: string, widgetIcon?: string): string {
	return FILE_PROPERTY_ICONS[property] ?? (property.startsWith('formula.') ? 'function-square' : widgetIcon || 'text');
}
