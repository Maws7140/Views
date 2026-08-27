/**
 * The order in which icon candidates are tried, as pure data.
 *
 * Every view resolves a note's icon the same way, and it is an ordered fallback
 * rather than a single lookup: the most specific thing wins, and anything that
 * cannot be painted falls through to the next candidate. Keeping the order here
 * rather than inside `src/collection/appearance.ts` means it can be tested,
 * which it could not be while it was tangled up with `TFolder` walking and the
 * Notebook Navigator API.
 *
 * `appearance.ts` does the Obsidian-shaped work of walking the real parent
 * chain and asking Notebook Navigator for each folder's metadata, then hands
 * the results here as plain strings.
 */

/** One folder in the note's parent chain, nearest first. */
export interface FolderIconCandidate {
	/** Normalized path, `''` for the vault root, used against the rules map. */
	path: string;
	/** Icon from Notebook Navigator's metadata API, when it is available. */
	metadataIcon?: string | null;
	/** Icon from Notebook Navigator's loaded settings. Its metadata API is
	 * unavailable during storage bootstrap, and the settings cover direct
	 * folder assignments, so this keeps a large vault from showing empty icon
	 * slots for the first few seconds after a reload. */
	settingsIcon?: string | null;
}

export interface IconChainInput {
	/** Value of the view's frontmatter icon property on this note. */
	noteIcon?: string | null;
	/** Value of Notebook Navigator's own frontmatter icon field, when it has
	 * one configured and enabled. */
	notebookFrontmatterIcon?: string | null;
	/** Notebook Navigator's per-file icon assignment for this note. */
	notebookFileIcon?: string | null;
	/** Parent chain, nearest folder first. A single entry when icons are not
	 * inherited from ancestors. */
	folders?: FolderIconCandidate[];
	/** The view's own path-to-icon rules, already normalized. */
	rules?: Map<string, string> | null;
	/** Notebook Navigator's configured root icon. */
	rootIcon?: string | null;
	/** Last resort, so a slot is never left empty. */
	defaultIcon?: string | null;
	/** Which folder-derived candidates take part: the view's own rules, or
	 * Notebook Navigator's, or neither. */
	folderSource: 'none' | 'rules' | 'notebook-navigator';
}

/**
 * Ordered, de-duplicated, blank-free. The first entry a renderer can actually
 * paint is the icon the user sees.
 */
export function buildIconChain(input: IconChainInput): string[] {
	const icons: string[] = [];
	const add = (icon: string | null | undefined): void => {
		const normalized = icon?.trim();
		if (normalized && !icons.includes(normalized)) icons.push(normalized);
	};

	// The note's own property is the most specific statement of intent there
	// is, so it wins even over an explicit Notebook Navigator file assignment.
	add(input.noteIcon);
	if (input.folderSource === 'none') return icons;

	if (input.folderSource === 'notebook-navigator') {
		add(input.notebookFrontmatterIcon);
		add(input.notebookFileIcon);
	}

	for (const folder of input.folders ?? []) {
		if (input.folderSource === 'rules') {
			add(input.rules?.get(folder.path));
			continue;
		}
		add(folder.metadataIcon);
		add(folder.settingsIcon);
	}

	if (input.folderSource === 'notebook-navigator') {
		add(input.rootIcon);
		add(input.defaultIcon);
	}
	return icons;
}
