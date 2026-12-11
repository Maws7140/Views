import { DEFAULT_ICON_COLOR_PROPERTY, normalizeIconColorProperty } from './iconStyle';

export interface TableIconSettings {
	enabled: boolean;
	property: string;
	/** Note property holding the hex color painted behind the icon only. */
	colorProperty: string;
	folderSource: 'none' | 'rules' | 'notebook-navigator';
	folderRules: string[];
	inheritFolders: boolean;
}

export const DEFAULT_TABLE_ICONS: TableIconSettings = {
	enabled: true, property: 'icon', colorProperty: DEFAULT_ICON_COLOR_PROPERTY, folderSource: 'none', folderRules: [], inheritFolders: true,
};

export function normalizeTableIcons(raw: unknown): TableIconSettings {
	const value = raw && typeof raw === 'object' ? raw as Partial<TableIconSettings> : {};
	return {
		enabled: typeof value.enabled === 'boolean' ? value.enabled : true,
		property: normalizeIconProperty(value.property),
		colorProperty: normalizeIconColorProperty(value.colorProperty),
		folderSource: value.folderSource === 'rules' || value.folderSource === 'notebook-navigator' ? value.folderSource : 'none',
		folderRules: Array.isArray(value.folderRules) ? value.folderRules.filter((rule): rule is string => typeof rule === 'string') : [],
		inheritFolders: typeof value.inheritFolders === 'boolean' ? value.inheritFolders : true,
	};
}

/** Table icons always write a note property, never file metadata or a formula. */
export function normalizeIconProperty(value: unknown): string {
	if (typeof value !== 'string') return 'icon';
	const key = value.trim().replace(/^note\./, '');
	return !key || /[\r\n]/.test(key) || /^(file|formula)\./.test(key) || ['__proto__', 'prototype', 'constructor', 'position'].includes(key.toLowerCase()) ? 'icon' : key;
}
