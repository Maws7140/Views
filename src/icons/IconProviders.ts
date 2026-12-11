import type { App, TFolder } from 'obsidian';
import type { IconProvider } from '../logic/semanticIcons';

type IconMeta = { icon?: unknown } | null;
interface Navigator {
	api?: {
		isStorageReady?: () => boolean;
		metadata?: { getFolderMeta?: (folder: TFolder) => IconMeta; getTagMeta?: (tag: string) => IconMeta; getPropertyMeta?: (node: string) => IconMeta };
		propertyNodes?: { buildKey?: (key: string) => string | null; buildValue?: (key: string, value: string) => string | null };
		on?: (event: string, callback: () => void) => unknown;
		off?: (ref: unknown) => void;
	};
	settings?: { folderIcons?: Record<string, string>; tagIcons?: Record<string, string>; propertyIcons?: Record<string, string> };
}
interface Iconic {
	settings?: { fileIcons?: Record<string, { icon?: unknown }>; tagIcons?: Record<string, { icon?: unknown }>; propertyIcons?: Record<string, { icon?: unknown }> };
}

export class IconProviders {
	constructor(private readonly app: App) {}
	private plugin(id: string): unknown { return (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins?.[id]; }
	private string(raw: unknown): string | null { return typeof raw === 'string' && raw.trim() ? raw.trim() : null; }
	private safe(read: () => unknown): string | null { try { return this.string(read()); } catch { return null; } }

	folder(provider: IconProvider, path: string): string | null {
		if (provider === 'iconic') return this.string((this.plugin('iconic') as Iconic)?.settings?.fileIcons?.[path]?.icon);
		if (provider !== 'notebook-navigator') return null;
		const nn = this.plugin('notebook-navigator') as Navigator | undefined;
		const folder = this.app.vault.getAbstractFileByPath(path) as TFolder | null;
		const metadata = folder && nn?.api?.isStorageReady?.() ? this.safe(() => nn.api?.metadata?.getFolderMeta?.(folder)?.icon) : null;
		return metadata ?? this.string(nn?.settings?.folderIcons?.[path || '/']);
	}

	tag(provider: IconProvider, tag: string): string | null {
		if (provider === 'iconic') return this.string((this.plugin('iconic') as Iconic)?.settings?.tagIcons?.[tag]?.icon);
		if (provider !== 'notebook-navigator') return null;
		const nn = this.plugin('notebook-navigator') as Navigator | undefined;
		return this.safe(() => nn?.api?.metadata?.getTagMeta?.(tag)?.icon) ?? this.string(nn?.settings?.tagIcons?.[tag]);
	}

	property(provider: IconProvider, property: string, value?: string): string | null {
		if (!property.startsWith('note.')) return null;
		const key = property.slice(5);
		if (provider === 'iconic') return value === undefined ? this.string((this.plugin('iconic') as Iconic)?.settings?.propertyIcons?.[key]?.icon) : null;
		if (provider !== 'notebook-navigator') return null;
		const nn = this.plugin('notebook-navigator') as Navigator | undefined;
		const node = value === undefined ? nn?.api?.propertyNodes?.buildKey?.(key) : nn?.api?.propertyNodes?.buildValue?.(key, value);
		return node ? this.safe(() => nn?.api?.metadata?.getPropertyMeta?.(node)?.icon) ?? this.string(nn?.settings?.propertyIcons?.[node]) : null;
	}

	watchNavigator(refresh: () => void): () => void {
		const api = (this.plugin('notebook-navigator') as Navigator | undefined)?.api;
		if (!api?.on || !api.off) return () => {};
		const refs: unknown[] = [];
		for (const event of ['storage-ready', 'folder-changed', 'tag-changed', 'property-changed']) {
			try { refs.push(api.on(event, refresh)); } catch { /* Older providers may not expose every event. */ }
		}
		return () => { for (const ref of refs) api.off?.(ref); };
	}
}
