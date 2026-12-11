import type { App, TFile } from 'obsidian';

interface NativeMetadataEditorOwner {
	getFile(): TFile | null;
	getHoverSource(): string;
	focusAfterMetadata(): void;
	focusBeforeMetadata(): void;
	onMarkdownFold(): void;
	saveFrontmatter(frontmatter: Record<string, unknown>): void;
}
interface NativeMetadataEditorInstance {
	containerEl: HTMLElement;
	synchronize(frontmatter: Record<string, unknown> | null): void;
	load?(): void;
	unload?(): void;
}
type NativeMetadataEditorConstructor = new (app: App, owner: NativeMetadataEditorOwner) => NativeMetadataEditorInstance;
interface WorkspaceWithLeaves {
	iterateAllLeaves?(callback: (leaf: { view?: unknown }) => void): void;
	getLeavesOfType?(type: string): { view?: unknown }[];
}
interface ViewRegistryWithCreator {
	getViewCreatorByType?(type: string): ((leaf: { view?: unknown }) => { metadataEditor?: NativeMetadataEditorInstance }) | undefined;
}
export interface NativeMetadataEditorHandle {
	containerEl: HTMLElement;
	dispose(): void;
}
export interface NativeMetadataEditorOptions {
	app: App;
	initialFrontmatter: Record<string, unknown>;
	file: TFile | null;
	onSave(frontmatter: Record<string, unknown>): void;
}

/** Harvest the constructor from a MetadataEditor Obsidian itself created, then
 * mount the complete native system against an intercepted synthetic owner. */
export function mountNativeMetadataEditor(options: NativeMetadataEditorOptions): NativeMetadataEditorHandle | null {
	const Constructor = findMetadataEditorConstructor(options.app);
	if (!Constructor) return null;
	const owner: NativeMetadataEditorOwner = {
		getFile: () => options.file,
		getHoverSource: () => 'views-cms',
		focusAfterMetadata: () => undefined,
		focusBeforeMetadata: () => undefined,
		onMarkdownFold: () => undefined,
		saveFrontmatter: (frontmatter) => options.onSave(frontmatter),
	};
	try {
		const editor = new Constructor(options.app, owner);
		editor.load?.();
		editor.synchronize(options.initialFrontmatter);
		return { containerEl: editor.containerEl, dispose: () => editor.unload?.() };
	} catch (error) {
		console.error('Views CMS: failed to mount Obsidian MetadataEditor', error);
		return null;
	}
}

function findMetadataEditorConstructor(app: App): NativeMetadataEditorConstructor | null {
	const workspace = app.workspace as unknown as WorkspaceWithLeaves;
	const leaves: { view?: unknown }[] = [];
	workspace.iterateAllLeaves?.((leaf) => leaves.push(leaf));
	for (const type of ['markdown', 'file-properties']) {
		for (const leaf of workspace.getLeavesOfType?.(type) ?? []) if (!leaves.includes(leaf)) leaves.push(leaf);
	}
	for (const leaf of leaves) {
		const candidate = (leaf.view as { metadataEditor?: NativeMetadataEditorInstance } | undefined)?.metadataEditor;
		const Constructor = candidate?.constructor as NativeMetadataEditorConstructor | undefined;
		if (candidate?.containerEl && typeof candidate.synchronize === 'function' && Constructor) return Constructor;
	}
	// The Properties core plugin registers a native file-properties view even
	// when the user has no Markdown/Properties leaf open. Ask Obsidian's own
	// view registry to construct one detached instance solely to harvest the
	// editor constructor; never attach it or change workspace layout.
	const creator = (app as App & { viewRegistry?: ViewRegistryWithCreator }).viewRegistry
		?.getViewCreatorByType?.('file-properties');
	const leaf = leaves[0];
	if (creator && leaf) {
		try {
			const view = creator(leaf);
			const candidate = view.metadataEditor;
			const Constructor = candidate?.constructor as NativeMetadataEditorConstructor | undefined;
			if (candidate?.containerEl && typeof candidate.synchronize === 'function' && Constructor) return Constructor;
		} catch (error) {
			console.warn('Views CMS: could not inspect Obsidian file-properties view', error);
		}
	}
	return null;
}
