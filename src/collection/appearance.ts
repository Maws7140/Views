import {
	App,
	BasesEntry,
	BasesPropertyId,
	BasesViewConfig,
	EventRef,
	TFolder,
	TFile,
	ViewOption,
	getIcon,
	setIcon,
} from 'obsidian';
import { ColorAssigner, ColorPackId, isCssColor, normalizeColor, resolveColorPalette, stableColor } from '../table-colors/palettes';
import { buildIconChain, type FolderIconCandidate } from '../logic/iconChain';
import { isIconColorDirective, parseImageIcon, readableOn, splitIconChain, withIconColor, type ImageIconTarget } from '../logic/iconStyle';
import { readRawFrontmatter } from '../ui/writeProperty';

export type CollectionColorMode = 'none' | 'property' | 'automatic' | 'property-auto';
export type AutomaticColorSource = 'title' | 'folder' | 'property';
export type FolderIconSource = 'none' | 'rules' | 'notebook-navigator';

export interface CollectionAppearanceConfig {
	colorMode: CollectionColorMode;
	colorProperty: BasesPropertyId | null;
	automaticColorSource: AutomaticColorSource;
	automaticColorProperty: BasesPropertyId | null;
	colorPack: ColorPackId;
	customColors: string[];
	showIcons: boolean;
	iconProperty: BasesPropertyId | null;
	/** Note property holding a hex color painted behind the icon only. */
	iconColorProperty: BasesPropertyId | null;
	folderIconSource: FolderIconSource;
	folderIconRules: Map<string, string>;
	inheritFolderIcons: boolean;
}

interface FolderMetadata {
	icon?: string;
}

export interface NotebookNavigatorApi {
	isStorageReady(): boolean;
	metadata: {
		getFolderMeta(folder: TFolder): FolderMetadata | null;
	};
	on(event: 'folder-changed' | 'storage-ready', callback: () => void): EventRef;
	off(ref: EventRef): void;
}

interface NotebookNavigatorPlugin {
	api?: NotebookNavigatorApi | null;
	settings?: {
		folderIcons?: Record<string, string | undefined>;
		fileIcons?: Record<string, string | undefined>;
		interfaceIcons?: Record<string, string | undefined>;
		useFrontmatterMetadata?: boolean;
		frontmatterIconField?: string;
	};
}

interface AppWithPlugins extends App {
	appId?: string;
	plugins?: {
		plugins?: Record<string, NotebookNavigatorPlugin | undefined>;
	};
}

export interface ExternalIconDescriptor {
	provider: string;
	identifier: string;
	/** Class carrying the @font-face Notebook Navigator injects, for the DOM. */
	cssClass: string;
	/** The same face named directly, for a canvas, which cannot use a class.
	 * These names are Notebook Navigator's own and are stable; the second entry
	 * is the system-installed font the plugin itself falls back to. */
	fontFamily: string;
}

/** What a raw icon string turns out to be, decided once in `classifyIconSpec`. */
export type IconSpec =
	| { kind: 'emoji'; text: string }
	| { kind: 'image'; target: ImageIconTarget }
	| { kind: 'lucide'; name: string }
	| { kind: 'font'; descriptor: ExternalIconDescriptor };

const externalIconProviders: Record<string, Omit<ExternalIconDescriptor, 'identifier'>> = {
	'fontawesome-solid': {
		provider: 'fontawesome-solid',
		cssClass: 'nn-iconfont-fa-solid',
		fontFamily: "'NotebookNavigatorFontAwesomeSolid', 'Font Awesome 7 Free'",
	},
	'rpg-awesome': {
		provider: 'rpg-awesome',
		cssClass: 'nn-iconfont-rpg-awesome',
		fontFamily: "'NotebookNavigatorRpgAwesome', 'RPG Awesome'",
	},
	'bootstrap-icons': {
		provider: 'bootstrap-icons',
		cssClass: 'nn-iconfont-bootstrap-icons',
		fontFamily: "'NotebookNavigatorBootstrapIcons', 'Bootstrap Icons'",
	},
	'material-icons': {
		provider: 'material-icons',
		cssClass: 'nn-iconfont-material-icons',
		fontFamily: "'NotebookNavigatorMaterialIcons', 'Material Icons'",
	},
	phosphor: {
		provider: 'phosphor',
		cssClass: 'nn-iconfont-phosphor',
		fontFamily: "'NotebookNavigatorPhosphorIcons', 'Phosphor'",
	},
	'simple-icons': {
		provider: 'simple-icons',
		cssClass: 'nn-iconfont-simple-icons',
		fontFamily: "'NotebookNavigatorSimpleIcons', 'Simple Icons'",
	},
};

interface IconAssetRecord {
	metadata?: unknown;
}

const notebookNavigatorRootIcons = new WeakMap<NotebookNavigatorApi, string>();
const notebookNavigatorFolderIcons = new WeakMap<NotebookNavigatorApi, Record<string, string | undefined>>();
const notebookNavigatorFileIcons = new WeakMap<NotebookNavigatorApi, Record<string, string | undefined>>();
const notebookNavigatorFrontmatterIconFields = new WeakMap<NotebookNavigatorApi, string>();
const externalIconMetadata = new Map<string, Promise<Map<string, string>>>();

export function invalidateNotebookNavigatorIconCache(app: App): void {
	const appId = (app as AppWithPlugins).appId || 'default';
	for (const key of externalIconMetadata.keys()) {
		if (key.startsWith(`${appId}:`)) externalIconMetadata.delete(key);
	}
}

export function getNotebookNavigatorApi(app: App): NotebookNavigatorApi | null {
	const plugin = (app as AppWithPlugins).plugins?.plugins?.['notebook-navigator'];
	const candidate = plugin?.api;
	if (!candidate || typeof candidate.isStorageReady !== 'function') return null;
	if (!candidate.metadata || typeof candidate.metadata.getFolderMeta !== 'function') return null;
	if (plugin.settings?.folderIcons) notebookNavigatorFolderIcons.set(candidate, plugin.settings.folderIcons);
	else notebookNavigatorFolderIcons.delete(candidate);
	if (plugin.settings?.fileIcons) notebookNavigatorFileIcons.set(candidate, plugin.settings.fileIcons);
	else notebookNavigatorFileIcons.delete(candidate);
	const frontmatterIconField = plugin.settings?.useFrontmatterMetadata
		? plugin.settings.frontmatterIconField?.trim()
		: '';
	if (frontmatterIconField) notebookNavigatorFrontmatterIconFields.set(candidate, frontmatterIconField);
	else notebookNavigatorFrontmatterIconFields.delete(candidate);
	const rootIcon = plugin.settings?.folderIcons?.['/']?.trim()
		|| plugin.settings?.interfaceIcons?.['nav-folder-root']?.trim();
	if (rootIcon) notebookNavigatorRootIcons.set(candidate, rootIcon);
	else notebookNavigatorRootIcons.delete(candidate);
	return candidate;
}

export function parseFolderIconRules(values: unknown): Map<string, string> {
	const rules = new Map<string, string>();
	if (!Array.isArray(values)) return rules;
	for (const value of values) {
		if (typeof value !== 'string') continue;
		const separator = value.indexOf('=');
		if (separator < 0) continue;
		const path = normalizeFolderPath(value.slice(0, separator));
		const icon = value.slice(separator + 1).trim();
		if (icon) rules.set(path, icon);
	}
	return rules;
}

export function normalizeFolderPath(value: string): string {
	const normalized = value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
	return normalized === '.' || normalized === '/' ? '' : normalized;
}

/**
 * The plugin's shared appearance vocabulary. Every view declares the same color
 * and icon options with the same keys and defaults, so a Base configured for
 * one view means the same thing in another, and a colour choice made in a
 * Collection reads identically on a Kanban card or a timeline bar.
 */
export function colorViewOptions(itemLabel: string): ViewOption {
	return {
		type: 'group',
		displayName: 'Colors',
		items: [
			{
				type: 'dropdown',
				key: 'colorMode',
				displayName: itemLabel,
				default: 'none',
				options: {
					'property-auto': 'Frontmatter, then automatic',
					property: 'Frontmatter only',
					automatic: 'Automatic only',
					none: 'Off',
				},
			},
			{
				type: 'property',
				key: 'colorProperty',
				displayName: 'Frontmatter color property',
				default: 'note.color',
				placeholder: 'Named color or CSS hex value',
			},
			{
				type: 'dropdown',
				key: 'automaticColorSource',
				displayName: 'Automatic colors from',
				default: 'title',
				options: { title: 'Title', folder: 'Folder name', property: 'Property value' },
			},
			{
				type: 'property',
				key: 'automaticColorProperty',
				displayName: 'Automatic color property',
				placeholder: 'Status, type, category…',
			},
			{
				type: 'dropdown',
				key: 'colorPack',
				displayName: 'Color pack',
				default: 'notion',
				options: { notion: 'Notion', pastel: 'Pastel', vivid: 'Vivid', earth: 'Earth', custom: 'Custom' },
			},
			{
				type: 'multitext',
				key: 'customColors',
				displayName: 'Custom palette colors',
				default: [],
			},
		],
	};
}

/** Extra items let a view add its own, such as Collection's icon placement. */
export function iconViewOptions(
	extraItems: Exclude<ViewOption, { type: 'group' }>[] = [],
	toggleLabel = 'Show icons',
): ViewOption {
	return {
		type: 'group',
		displayName: 'Icons',
		items: [
			{
				type: 'toggle',
				key: 'showIcons',
				displayName: toggleLabel,
				default: true,
			},
			...extraItems,
			{
				type: 'property',
				key: 'iconProperty',
				displayName: 'Frontmatter icon property',
				default: 'note.icon',
				placeholder: 'Emoji, Lucide name or image',
			},
			{
				type: 'property',
				key: 'iconColorProperty',
				displayName: 'Icon background color property',
				default: 'note.iconColor',
				placeholder: 'Hex color, fills only the icon',
			},
			{
				type: 'dropdown',
				key: 'folderIconSource',
				displayName: 'Folder icon source',
				default: 'none',
				options: {
					'notebook-navigator': 'Notebook Navigator',
					rules: 'Views folder rules',
					none: 'None',
				},
			},
			{
				type: 'multitext',
				key: 'folderIconRules',
				displayName: 'Folder icon rules (path=icon)',
				default: [],
			},
			{
				type: 'toggle',
				key: 'inheritFolderIcons',
				displayName: 'Inherit icons in subfolders',
				default: true,
			},
		],
	} as ViewOption;
}

/** Reads the shared options above out of any view's config, identically. */
export function readAppearanceConfig(config: BasesViewConfig): CollectionAppearanceConfig {
	const automaticColorProperty = config.getAsPropertyId('automaticColorProperty');
	const automaticColorSource = config.get('automaticColorSource');
	const folderIconSource = normalizeFolderIconSource(config.get('folderIconSource'));
	const customColors = config.get('customColors');
	return {
		colorMode: normalizeColorMode(config.get('colorMode')),
		colorProperty: config.getAsPropertyId('colorProperty') ?? ('note.color' as BasesPropertyId),
		// An automatic property set without an explicit source means the user
		// picked the property expecting it to be used.
		automaticColorSource: automaticColorSource === undefined && automaticColorProperty
			? 'property'
			: normalizeAutomaticColorSource(automaticColorSource),
		automaticColorProperty,
		colorPack: normalizeColorPack(config.get('colorPack')),
		customColors: Array.isArray(customColors)
			? customColors.filter((value): value is string => typeof value === 'string')
			: [],
		showIcons: config.get('showIcons') !== false,
		iconProperty: config.getAsPropertyId('iconProperty')
			?? (folderIconSource === 'notebook-navigator' ? null : ('note.icon' as BasesPropertyId)),
		iconColorProperty: config.getAsPropertyId('iconColorProperty') ?? ('note.iconColor' as BasesPropertyId),
		folderIconSource,
		folderIconRules: parseFolderIconRules(config.get('folderIconRules')),
		inheritFolderIcons: config.get('inheritFolderIcons') !== false,
	};
}

function normalizeColorMode(value: unknown): CollectionColorMode {
	return value === 'property' || value === 'automatic' || value === 'property-auto' ? value : 'none';
}

function normalizeAutomaticColorSource(value: unknown): AutomaticColorSource {
	return value === 'folder' || value === 'property' ? value : 'title';
}

function normalizeColorPack(value: unknown): ColorPackId {
	return value === 'pastel' || value === 'vivid' || value === 'earth' || value === 'custom' ? value : 'notion';
}

export function normalizeFolderIconSource(value: unknown): FolderIconSource {
	return value === 'rules' || value === 'notebook-navigator' ? value : 'none';
}

export function resolveCardColor(
	entry: BasesEntry,
	config: CollectionAppearanceConfig,
	title: string,
	app?: App,
	automaticPalette?: string[],
	assigner?: ColorAssigner,
): string | null {
	if (config.colorMode === 'none') return null;
	if (config.colorMode === 'property' || config.colorMode === 'property-auto') {
		const basesValue = config.colorProperty ? entry.getValue(config.colorProperty) : null;
		const frontmatterValue = config.colorProperty && app
			? readRawFrontmatter(app, entry.file, config.colorProperty) ?? null
			: null;
		for (const candidate of [basesValue, frontmatterValue]) {
			const normalized = normalizeColor(candidate);
			if (normalized && isCssColor(normalized)) return normalized;
		}
		if (config.colorMode === 'property') return null;
	}

	// An explicit colour on the note always wins above; only the automatic seed
	// reaches here, and that is the one that can collide.
	const seed = automaticColorSeed(entry, config, title);
	if (assigner) return assigner.color('card', seed);
	return stableColor(seed, automaticPalette ?? automaticColorPalette(config));
}

export function automaticColorPalette(config: CollectionAppearanceConfig): string[] {
	return resolveColorPalette(config.colorPack, config.customColors, false);
}

export function automaticColorSeed(
	entry: BasesEntry,
	config: CollectionAppearanceConfig,
	title: string,
): string {
	if (config.automaticColorSource === 'folder') return entry.file.parent?.path || 'Vault';
	if (config.automaticColorSource === 'property') {
		return config.automaticColorProperty ? scalarValue(entry, config.automaticColorProperty) : '';
	}
	return title;
}

/**
 * The one icon resolver. Every view calls this and nothing else: it looks the
 * Notebook Navigator API up itself, so a view cannot forget to pass it and a
 * view that has never heard of Notebook Navigator still honours a user who
 * chose it as their icon source.
 *
 * The returned list is ordered by specificity, and it is a list rather than one
 * icon because a candidate can fail to resolve at paint time (a Lucide name
 * that no longer exists, an icon font that is not installed). The renderer
 * paints the first one it can.
 */
export function resolveEntryIcons(
	app: App,
	entry: BasesEntry,
	config: CollectionAppearanceConfig,
): string[] {
	return resolveFileIcons(app, entry.file, config, (property) => scalarValue(entry, property));
}

/** Native tables have a file, not a public BasesEntry. Keep the same fallback chain. */
export function resolveFileIcons(
	app: App,
	file: TFile,
	config: CollectionAppearanceConfig,
	valueFor: (property: BasesPropertyId) => string = (property) => {
		const value = readRawFrontmatter(app, file, property);
		return typeof value === 'string' ? value.trim() : '';
	},
): string[] {
	if (!config.showIcons) return [];
	const useNotebookNavigator = config.folderIconSource === 'notebook-navigator';
	const notebookNavigator = useNotebookNavigator ? getNotebookNavigatorApi(app) : null;
	const noteFolder = file.parent;

	let notebookFrontmatterIcon: string | null = null;
	if (notebookNavigator) {
		const field = notebookNavigatorFrontmatterIconFields.get(notebookNavigator);
		if (field) {
			const property = (field.startsWith('note.') ? field : `note.${field}`) as BasesPropertyId;
			notebookFrontmatterIcon = valueFor(property);
		}
	}

	const folderIcons = notebookNavigator ? notebookNavigatorFolderIcons.get(notebookNavigator) : undefined;
	const storageReady = notebookNavigator?.isStorageReady() === true;
	const folders: FolderIconCandidate[] = folderCandidates(noteFolder, config.inheritFolderIcons)
		.map((folder) => ({
			path: normalizeFolderPath(folder.path),
			// Metadata is assigned per folder, so walking the real parent chain is
			// what lets an unstyled subfolder inherit the closest icon above it.
			metadataIcon: storageReady ? folderMetadataIcon(notebookNavigator, folder) : null,
			// The metadata API is unavailable during Notebook Navigator's storage
			// bootstrap. Its loaded settings cover direct folder assignments, which
			// keeps a large vault from showing empty icon slots for the first few
			// seconds after a reload.
			settingsIcon: folderIcons?.[folder.path || '/'] ?? null,
		}));

	const chain = buildIconChain({
		noteIcon: config.iconProperty ? valueFor(config.iconProperty) : '',
		notebookFrontmatterIcon,
		notebookFileIcon: notebookNavigator
			? notebookNavigatorFileIcons.get(notebookNavigator)?.[file.path] ?? null
			: null,
		folders,
		rules: config.folderIconRules,
		rootIcon: notebookNavigator ? notebookNavigatorRootIcons.get(notebookNavigator) ?? null : null,
		// Notebook Navigator does not expose its configurable interface icons
		// through the metadata API, so the matching Obsidian default closes the
		// chain instead of an empty slot.
		defaultIcon: defaultFolderIcon(noteFolder),
		folderSource: config.folderIconSource,
	});
	return config.iconColorProperty ? withIconColor(chain, valueFor(config.iconColorProperty)) : chain;
}

function folderMetadataIcon(api: NotebookNavigatorApi | null, folder: TFolder): string | null {
	if (!api) return null;
	try {
		return api.metadata.getFolderMeta(folder)?.icon?.trim() ?? null;
	} catch {
		// A stale folder object must not stop the rest of the card from rendering.
		return null;
	}
}

export function renderCollectionIcon(container: HTMLElement, rawIcons: string[], app: App): void {
	void renderFirstAvailableIcon(container, rawIcons, app);
}

async function renderFirstAvailableIcon(container: HTMLElement, rawIcons: string[], app: App): Promise<void> {
	const { icons, color } = splitIconChain(rawIcons);
	applyIconBackdrop(container, color);
	// CMS and Search build each row before attaching it, so a container that
	// is not on the page yet is normal on the first pass. Only a container
	// that went away while an icon pack was loading is abandoned.
	let waited = false;
	for (const rawIcon of icons) {
		if (waited && !container.isConnected) return;
		const spec = classifyIconSpec(rawIcon);
		if (!spec) continue;
		if (spec.kind === 'emoji') {
			container.setText(spec.text);
			container.addClass('is-emoji');
			return;
		}
		if (spec.kind === 'image') {
			const src = resolveImageIconSource(app, spec.target);
			if (!src) continue;
			renderImageIcon(container, src);
			return;
		}
		if (spec.kind === 'lucide') {
			setIcon(container, spec.name);
			return;
		}
		waited = true;
		if (await renderExternalIcon(container, spec.descriptor, app)) return;
	}
	if (waited && !container.isConnected) return;
	setIcon(container, 'folder-closed');
}

/**
 * Paints a color behind the icon box only. Inline so it beats each view's own
 * icon color rule (card color, muted text) without touching the card, row or
 * bar that holds the icon. Cleared when a later paint has no color, since a
 * caller may reuse the container.
 */
function applyIconBackdrop(container: HTMLElement, color: string | null): void {
	container.removeClass('is-image', 'is-emoji', 'views-icon-has-backdrop');
	if (!color) {
		if (container.dataset.viewsIconBackdrop) {
			container.style.removeProperty('background-color');
			container.style.removeProperty('color');
			container.style.removeProperty('--views-icon-backdrop');
			delete container.dataset.viewsIconBackdrop;
		}
		return;
	}
	container.addClass('views-icon-has-backdrop');
	container.dataset.viewsIconBackdrop = color;
	container.style.setProperty('--views-icon-backdrop', color);
	container.style.backgroundColor = color;
	container.style.color = readableOn(color);
}

/** A URL the DOM and a canvas can load, or null when a vault image is missing. */
export function resolveImageIconSource(app: App, target: ImageIconTarget): string | null {
	if (target.source === 'url') return target.url;
	const file = app.metadataCache.getFirstLinkpathDest(target.linkpath, '')
		?? app.vault.getFileByPath(target.linkpath);
	return file instanceof TFile ? app.vault.getResourcePath(file) : null;
}

/**
 * An image wrapped in an SVG the size of a Lucide icon, so every container's
 * existing `svg` sizing rule fits it without per-view CSS.
 */
function renderImageIcon(container: HTMLElement, src: string): void {
	const ns = 'http://www.w3.org/2000/svg';
	container.empty();
	container.addClass('is-image');
	const svg = container.ownerDocument.createElementNS(ns, 'svg');
	svg.setAttribute('class', 'svg-icon views-icon-image');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('width', '24');
	svg.setAttribute('height', '24');
	svg.setAttribute('aria-hidden', 'true');
	const image = container.ownerDocument.createElementNS(ns, 'image');
	image.setAttribute('href', src);
	image.setAttribute('width', '24');
	image.setAttribute('height', '24');
	image.setAttribute('preserveAspectRatio', 'xMidYMid meet');
	image.addEventListener('error', () => {
		if (!container.isConnected || !svg.isConnected) return;
		container.removeClass('is-image');
		setIcon(container, 'image-off');
	}, { once: true });
	svg.append(image);
	container.append(svg);
}

/**
 * Which tier an icon spec belongs to, and the single place that decides. The
 * DOM path above and the graph's canvas rasterizer both go through this, so the
 * two cannot answer the question differently for the same string.
 */
export function classifyIconSpec(rawIcon: string | null | undefined): IconSpec | null {
	const icon = rawIcon?.trim();
	if (!icon || isIconColorDirective(icon)) return null;

	const image = parseImageIcon(icon);
	if (image) return { kind: 'image', target: image };

	const emoji = icon.startsWith('emoji:') ? icon.slice('emoji:'.length).trim() : icon;
	if (emoji && containsNonAscii(emoji)) return { kind: 'emoji', text: emoji };

	const lucideName = icon.replace(/^lucide[:-]/, '');
	if (getIcon(lucideName)) return { kind: 'lucide', name: lucideName };

	const descriptor = parseExternalIcon(icon);
	return descriptor ? { kind: 'font', descriptor } : null;
}

/**
 * The character an external icon-font spec paints, or null when the provider's
 * metadata is not installed. Exported so the graph can paint one on a canvas
 * rather than falling back to a generic glyph.
 */
export async function lookupExternalIconChar(
	app: App,
	descriptor: ExternalIconDescriptor,
): Promise<string | null> {
	try {
		const metadata = await getExternalIconMetadata(app, descriptor.provider);
		const unicode = metadata.get(descriptor.identifier);
		if (!unicode) return null;
		const codePoint = Number.parseInt(unicode.replace(/^0x/i, ''), 16);
		if (!Number.isFinite(codePoint) || codePoint <= 0) return null;
		return String.fromCodePoint(codePoint);
	} catch {
		return null;
	}
}

function parseExternalIcon(icon: string): ExternalIconDescriptor | null {
	const prefixes: Record<string, string> = {
		fas: 'fontawesome-solid',
		ra: 'rpg-awesome',
		bi: 'bootstrap-icons',
		mi: 'material-icons',
		ph: 'phosphor',
		si: 'simple-icons',
	};

	const colon = icon.indexOf(':');
	let providerId = '';
	let identifier = '';
	if (colon > 0) {
		providerId = icon.slice(0, colon);
		identifier = icon.slice(colon + 1);
	} else {
		const separator = icon.indexOf('-');
		if (separator < 1) return null;
		providerId = prefixes[icon.slice(0, separator)] ?? '';
		identifier = icon.slice(separator + 1);
	}
	const provider = externalIconProviders[providerId];
	if (!provider || !identifier) return null;
	return { ...provider, identifier };
}

async function renderExternalIcon(
	container: HTMLElement,
	descriptor: ExternalIconDescriptor,
	app: App,
): Promise<boolean> {
	try {
		const metadata = await getExternalIconMetadata(app, descriptor.provider);
		if (!container.isConnected) return false;
		const unicode = metadata.get(descriptor.identifier);
		if (!unicode) return false;
		const codePoint = Number.parseInt(unicode.replace(/^0x/i, ''), 16);
		if (!Number.isFinite(codePoint) || codePoint <= 0) return false;
		container.empty();
		container.addClass('nn-iconfont', descriptor.cssClass);
		container.setText(String.fromCodePoint(codePoint));
		container.setAttr('aria-label', descriptor.identifier);
		container.setAttr('title', descriptor.identifier);
		return true;
	} catch {
		return false;
	}
}

function getExternalIconMetadata(app: App, provider: string): Promise<Map<string, string>> {
	const appId = (app as AppWithPlugins).appId || 'default';
	const cacheKey = `${appId}:${provider}`;
	let pending = externalIconMetadata.get(cacheKey);
	if (!pending) {
		pending = readExternalIconMetadata(appId, provider).catch((error: unknown) => {
			externalIconMetadata.delete(cacheKey);
			throw error;
		});
		externalIconMetadata.set(cacheKey, pending);
	}
	return pending;
}

function readExternalIconMetadata(appId: string, provider: string): Promise<Map<string, string>> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(`notebooknavigator/icons/${appId}`);
		request.onupgradeneeded = () => {
			request.transaction?.abort();
			reject(new Error('Notebook Navigator icon database is not installed.'));
		};
		request.onerror = () => reject(request.error ?? new Error('Unable to open Notebook Navigator icon database.'));
		request.onsuccess = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains('providers')) {
				database.close();
				reject(new Error('Notebook Navigator icon provider store is unavailable.'));
				return;
			}
			const transaction = database.transaction('providers', 'readonly');
			const read = transaction.objectStore('providers').get(provider);
			read.onerror = () => reject(read.error ?? new Error('Unable to read Notebook Navigator icon metadata.'));
			read.onsuccess = () => {
				database.close();
				resolve(parseIconMetadata((read.result as IconAssetRecord | undefined)?.metadata));
			};
		};
	});
}

function parseIconMetadata(raw: unknown): Map<string, string> {
	const icons = new Map<string, string>();
	if (typeof raw !== 'string') return icons;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return icons;
	}
	if (Array.isArray(parsed)) {
		for (const value of parsed) addIconMetadata(icons, value);
		return icons;
	}
	if (!parsed || typeof parsed !== 'object') return icons;
	for (const [identifier, value] of Object.entries(parsed)) addIconMetadata(icons, value, identifier);
	return icons;
}

function addIconMetadata(icons: Map<string, string>, raw: unknown, fallbackId = ''): void {
	if (!raw || typeof raw !== 'object') return;
	const value = raw as { id?: unknown; unicode?: unknown };
	const identifier = typeof value.id === 'string' ? value.id : fallbackId;
	const unicode = typeof value.unicode === 'string' || typeof value.unicode === 'number'
		? String(value.unicode).trim()
		: '';
	if (identifier && unicode) icons.set(identifier, unicode);
}

function folderCandidates(folder: TFolder | null, inherit: boolean): TFolder[] {
	if (!folder) return [];
	if (!inherit) return [folder];
	const folders: TFolder[] = [];
	let current: TFolder | null = folder;
	while (current) {
		folders.push(current);
		current = current.parent;
	}
	return folders;
}

function defaultFolderIcon(folder: TFolder | null): string {
	return folder && normalizeFolderPath(folder.path) ? 'folder-closed' : 'vault';
}

function scalarValue(entry: BasesEntry, property: BasesPropertyId): string {
	const raw = entry.getValue(property)?.toString().trim() ?? '';
	if (!raw) return '';
	const quoted = raw.match(/^['"](.*)['"]$/);
	return (quoted?.[1] ?? raw).trim();
}

function containsNonAscii(value: string): boolean {
	for (let index = 0; index < value.length; index += 1) {
		if (value.charCodeAt(index) > 127) return true;
	}
	return false;
}
