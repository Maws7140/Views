/**
 * The legacy view type ids written into .base files before the 2026-08
 * rename of this plugin's internals to "Views", mapped to their permanent
 * replacement. Six of these carried the old `more-bases-` prefix; the
 * timeline view's id predates even that and was `bases-timeline-view`.
 *
 * These are string literals rather than imports from CalendarView.ts,
 * SearchView.ts and friends on purpose: every one of those files is a value
 * import of 'obsidian', which has no runtime JS and crashes the moment
 * Node tries to load it. This module stays pure so the migration itself is
 * unit-testable headless, the same reasoning `contentIndex.ts` and its
 * neighbours follow.
 */
export const LEGACY_VIEW_TYPE_IDS: Readonly<Record<string, string>> = {
	'more-bases-calendar': 'views-calendar',
	'more-bases-collection': 'views-collection',
	'more-bases-graph': 'views-graph',
	'more-bases-heatmap': 'views-heatmap',
	'more-bases-kanban': 'views-kanban',
	'more-bases-raycast': 'views-search',
	'bases-timeline-view': 'views-timeline',
};

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const LEGACY_IDS_PATTERN = Object.keys(LEGACY_VIEW_TYPE_IDS).map(escapeRegExp).join('|');

/**
 * Matches only the `type:` value of a Bases view block, not the whole line:
 * the surrounding indentation, quoting, trailing comment and line ending are
 * left completely untouched. `$` runs in multiline mode so it stops before
 * `\n` without consuming it, which keeps CRLF line endings intact too.
 */
const LEGACY_TYPE_VALUE_RE = new RegExp(
	`(^[ \\t]*(?:-[ \\t]*)?type:[ \\t]*)(['"]?)(${LEGACY_IDS_PATTERN})\\2(?=[ \\t]*(?:#.*)?$)`,
	'gm',
);

export interface BaseFileMigrationResult {
	content: string;
	changed: boolean;
	replacedTypes: string[];
}

/**
 * Rewrites every legacy view type id found in a .base file's raw text to its
 * new id, with a targeted substring edit rather than a YAML parse and
 * re-serialize, so the user's key order, formatting and comments survive
 * untouched. Idempotent: a file with no legacy ids left comes back unchanged,
 * `changed: false`, and the exact same content reference-equal in value.
 */
export function migrateBaseFileContent(content: string): BaseFileMigrationResult {
	const replacedTypes: string[] = [];
	const nextContent = content.replace(LEGACY_TYPE_VALUE_RE, (_match, prefix: string, quote: string, legacyId: string) => {
		replacedTypes.push(legacyId);
		return `${prefix}${quote}${LEGACY_VIEW_TYPE_IDS[legacyId]}${quote}`;
	});
	return { content: nextContent, changed: replacedTypes.length > 0, replacedTypes };
}
