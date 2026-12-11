import { App, Component } from 'obsidian';
import { classifyIconSpec, lookupExternalIconChar, renderCollectionIcon } from '../collection/appearance';
import { defaultPropertyIcon, folderIconCandidates, iconCandidates, iconValueKey, isCellIconRepeat, normalizeFolderIconKey, normalizePropertyIconKey, normalizeTagIconKey, ownIcon, putIcon, setCellIconRepeat, valueIconOverride, type IconScope } from '../logic/semanticIcons';
import { IconPickerModal } from '../ui/IconPickerModal';
import { IconProviders } from './IconProviders';
import { IconRegistry } from './IconRegistry';

const services = new WeakMap<App, SemanticIconService>();
export function semanticIcons(app: App): SemanticIconService | undefined { return services.get(app); }

export class SemanticIconService extends Component {
	readonly registry: IconRegistry;
	readonly providers: IconProviders;
	private picker: IconPickerModal | null = null;

	constructor(private readonly app: App) { super(); this.registry = new IconRegistry(app); this.providers = new IconProviders(app); }
	async initialize(): Promise<void> { await this.registry.initialize(); }
	onload(): void { services.set(this.app, this); this.addChild(this.registry); }
	onunload(): void { services.delete(this.app); this.picker?.close(); this.picker = null; }

	property(property: string): string[] {
		const key = normalizePropertyIconKey(property), registry = this.registry.data;
		const manager = (this.app as unknown as { metadataTypeManager?: {
			getPropertyInfo?: (key: string) => { widget?: string };
			registeredTypeWidgets?: Record<string, { icon?: string }>;
		} }).metadataTypeManager;
		let widgetIcon: string | undefined;
		try { const type = manager?.getPropertyInfo?.(key.replace(/^note\./, ''))?.widget; widgetIcon = type ? manager?.registeredTypeWidgets?.[type]?.icon : undefined; } catch { /* Native schema changed: use restrained fallback. */ }
		return iconCandidates(ownIcon(registry.properties, key), this.providers.property(registry.provider, key), defaultPropertyIcon(key, widgetIcon));
	}

	folder(path: string): string[] {
		return folderIconCandidates(this.registry.data, path, key => this.providers.folder(this.registry.data.provider, key));
	}

	tag(tag: string): string[] {
		const key = normalizeTagIconKey(tag), registry = this.registry.data;
		return iconCandidates(ownIcon(registry.tags, key), this.providers.tag(registry.provider, key));
	}

	value(property: string, value: unknown): string[] {
		const registry = this.registry.data, key = normalizePropertyIconKey(property);
		return iconCandidates(valueIconOverride(registry, key, value),
			typeof value === 'string' ? this.providers.property(registry.provider, key, value) : null);
	}

	/** Off by default: a column repeats its type icon only when asked. */
	repeatCellIcon(property: string): boolean { return isCellIconRepeat(this.registry.data, property); }

	setRepeatCellIcon(property: string, repeat: boolean): Promise<void> {
		return this.registry.update(registry => setCellIconRepeat(registry, property, repeat));
	}

	/** A fresh paint node keeps late font work from overwriting a recycled cell. */
	paint(container: HTMLElement, candidates: string[]): void { void this.paintAvailable(container, candidates); }
	private async paintAvailable(container: HTMLElement, candidates: string[]): Promise<void> {
		for (const raw of candidates) {
			if (!container.isConnected) return;
			const spec = classifyIconSpec(raw);
			if (!spec) continue;
			if (spec.kind === 'font' && !await lookupExternalIconChar(this.app, spec.descriptor)) continue;
			if (!container.isConnected) return;
			delete container.dataset.viewsIconEmpty;
			renderCollectionIcon(container, [raw], this.app); return;
		}
		// The container belongs to the caller (a cell, a tag, a native header
		// slot). Mark it empty instead of deleting another component's node.
		if (!container.isConnected) return;
		container.dataset.viewsIconEmpty = '1';
	}

	open(scope: IconScope, raw: string): void {
		const key = scope === 'properties' ? normalizePropertyIconKey(raw) : scope === 'folders' ? normalizeFolderIconKey(raw) : normalizeTagIconKey(raw);
		const label = scope === 'properties' ? 'property' : scope === 'folders' ? 'folder' : 'tag';
		this.picker?.close();
		this.picker = new IconPickerModal(this.app, {
			title: `Icon for ${label}: ${raw || '/'}`,
			current: ownIcon(this.registry.data[scope], key) ?? undefined,
			fallbackIcon: (scope === 'properties' ? this.property(key) : scope === 'folders' ? this.folder(key) : this.tag(key))[0] ?? 'tag',
			description: `Changes this ${label}'s identity in Bases and Views. Saved as a Views override; the selected provider's settings are never changed.`,
			removeLabel: 'Reset to provider/default',
			onChoose: icon => this.registry.update(registry => putIcon(registry[scope], key, icon)),
		}); this.picker.open();
	}

	openValue(property: string, value: unknown): void {
		const key = normalizePropertyIconKey(property), valueKey = iconValueKey(value);
		if (!valueKey || !key.startsWith('note.')) return;
		this.picker?.close();
		this.picker = new IconPickerModal(this.app, {
			title: `Icon for ${property.replace(/^note\./, '')}: ${String(value)}`,
			current: valueIconOverride(this.registry.data, key, value) ?? undefined,
			description: 'Applies only to this value of this property. The same word in a different property keeps its own identity.',
			removeLabel: 'Reset value icon', fallbackIcon: this.property(key)[0],
			onChoose: icon => this.registry.update(registry => {
				if (!Object.prototype.hasOwnProperty.call(registry.values, key)) registry.values[key] = {};
				putIcon(registry.values[key], valueKey, icon);
				if (!Object.keys(registry.values[key]).length) delete registry.values[key];
			}),
		}); this.picker.open();
	}
}
