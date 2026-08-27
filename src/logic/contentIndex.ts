import type { App, TFile } from 'obsidian';

/**
 * A slice of a note's body that a content column selector can point at.
 * `startLine`/`endLine` are 0-indexed and inclusive, and already exclude the
 * section's own marker line (the heading text, the callout's `[!type]`
 * line, a code fence line): they bound exactly the lines a selector's text
 * is sliced from, nothing more.
 */
export interface ContentSection {
	kind: 'heading' | 'callout' | 'code' | 'tasks';
	/** Heading text, callout type, code language, all lowercased except
	 * heading text (headings are matched case-insensitively at selector
	 * resolution time, not normalised here so the section still carries its
	 * real casing). Always '' for a tasks section. */
	key: string;
	/** Headings only. */
	level?: number;
	/** Tasks only: whether the checkbox is checked. */
	checked?: boolean;
	startLine: number;
	endLine: number;
}

/** Minimal shape of the parts of Obsidian's `CachedMetadata` that section
 * building reads. Kept separate from the real type so the pure slicing logic
 * below can be exercised with a plain object in a node script, with no
 * Obsidian runtime involved. */
export interface ContentCacheLike {
	headings?: { heading: string; level: number; position: { start: { line: number }; end: { line: number } } }[];
	sections?: { type: string; position: { start: { line: number }; end: { line: number } } }[];
	listItems?: { task?: string; position: { start: { line: number }; end: { line: number } } }[];
}

const CODE_FENCE_RE = /^\s*(?:```+|~~~+)\s*([^\s`~]*)/;
const CALLOUT_MARKER_RE = /^\s*>\s*\[!([^\]]+)\]/;
const CALLOUT_LINE_RE = /^\s*>\s?/;

/**
 * The cache's `sections` entry for a fenced code block only says the block is
 * there (`type: 'code'`); the language on the opening fence is not exposed,
 * so this reads it straight off the source line. Returns '' for an
 * unlabelled fence.
 */
export function extractCodeLanguage(line: string): string {
	const match = CODE_FENCE_RE.exec(line);
	if (!match) return '';
	return match[1].toLowerCase();
}

/**
 * Same story as the code language: the cache says a section is a callout
 * (`type: 'callout'`) but not which kind, so the `[!type]` marker on the
 * block's first line is read directly.
 */
export function extractCalloutType(line: string): string {
	const match = CALLOUT_MARKER_RE.exec(line);
	if (!match) return '';
	// A callout marker can carry a fold hint, e.g. `[!note]+`; only the type
	// name before it is the callout's kind.
	return match[1].trim().toLowerCase();
}

/**
 * Builds the ranges a content column selector resolves against. Positions
 * from `metadataCache` are line numbers into the whole file as read from
 * disk, front matter included, so `rawLines` has to be the unstripped file
 * and never front-matter-stripped text.
 *
 * Heading section end is the next heading whose level is less than or equal
 * to this one, or end of file. Stopping at the next heading of any level
 * would cut a `## Overview` section off before its own `### ` subsections,
 * which belong to it.
 */
export function buildSections(rawLines: string[], cache: ContentCacheLike | null): ContentSection[] {
	const sections: ContentSection[] = [];
	const headings = cache?.headings ?? [];
	for (let i = 0; i < headings.length; i += 1) {
		const heading = headings[i];
		let endLine = rawLines.length - 1;
		for (let j = i + 1; j < headings.length; j += 1) {
			if (headings[j].level <= heading.level) {
				endLine = headings[j].position.start.line - 1;
				break;
			}
		}
		sections.push({
			kind: 'heading',
			key: heading.heading.trim(),
			level: heading.level,
			startLine: heading.position.start.line + 1,
			endLine,
		});
	}
	for (const section of cache?.sections ?? []) {
		const markerLine = rawLines[section.position.start.line] ?? '';
		if (section.type === 'code') {
			sections.push({
				kind: 'code',
				key: extractCodeLanguage(markerLine),
				startLine: section.position.start.line + 1,
				endLine: section.position.end.line - 1,
			});
		} else if (section.type === 'callout') {
			sections.push({
				kind: 'callout',
				key: extractCalloutType(markerLine),
				startLine: section.position.start.line + 1,
				endLine: section.position.end.line,
			});
		}
	}
	for (const item of cache?.listItems ?? []) {
		if (item.task === undefined) continue;
		sections.push({
			kind: 'tasks',
			key: '',
			checked: item.task !== ' ',
			startLine: item.position.start.line,
			endLine: item.position.start.line,
		});
	}
	return sections;
}

/**
 * Slices a section's lines out of the file and joins them back into text.
 * A callout's `> ` (or bare `>`) marker is stripped from every line; a code
 * block's fence lines are already excluded by `buildSections`' start/end,
 * so nothing more to strip there. An empty range (a heading immediately
 * followed by another heading, an empty code block) yields ''.
 */
export function extractSectionText(rawLines: string[], section: ContentSection): string {
	if (section.endLine < section.startLine) return '';
	const lines = rawLines.slice(section.startLine, section.endLine + 1);
	const content = section.kind === 'callout'
		? lines.map((line) => line.replace(CALLOUT_LINE_RE, ''))
		: lines;
	return content.join('\n').trim();
}

/** Whitespace, including embedded newlines, collapsed to single spaces: the
 * plain-text, one-line form a frozen pixel-track column can hold. Never used
 * for the `title` attribute, which keeps the real line breaks.
 *
 * Superseded by `formatContentDisplay` below for the content cell itself
 * (a cell now shows several lines, not one), but kept and still exported:
 * nothing about a single-line, whitespace-collapsed string stops being
 * useful just because the cell that used to need it no longer does. */
export function collapseToSingleLine(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

/** Whitespace tidied for the multi-line display cell, real line breaks kept:
 * trailing space and tabs trimmed off every line, runs of two or more blank
 * lines collapsed to one so a long gap in the source does not spend the
 * cell's line budget on nothing, and leading/trailing blank lines dropped
 * entirely. A single newline is left exactly where it was, unlike
 * `collapseToSingleLine`, since folding it into a space would throw away
 * the structure `contentLines` exists to show. Never used for `full`, which
 * keeps the source exactly as extracted for the tooltip. */
export function formatContentDisplay(text: string): string {
	const lines = text.split('\n').map((line) => line.replace(/[ \t]+$/, ''));
	const collapsed: string[] = [];
	for (const line of lines) {
		if (line === '' && collapsed[collapsed.length - 1] === '') continue;
		collapsed.push(line);
	}
	while (collapsed.length && collapsed[0] === '') collapsed.shift();
	while (collapsed.length && collapsed[collapsed.length - 1] === '') collapsed.pop();
	return collapsed.join('\n');
}

/**
 * A `contentColumns` entry, parsed. `null` in place of a specific name/type/
 * language means the entry's wildcard form (`# *`, `[!*]`, ` ``` `):
 * anything of that kind matches. An entry that does not parse at all becomes
 * `invalid`, carrying the raw text so the column can still show it as its
 * label rather than silently doing nothing.
 */
export type ContentSelector =
	| { kind: 'heading'; level: number; text: string | null }
	| { kind: 'callout'; type: string | null }
	| { kind: 'code'; lang: string | null }
	| { kind: 'tasks'; mode: 'all' | 'open' | 'done' }
	| { kind: 'invalid'; raw: string };

const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const CALLOUT_SELECTOR_RE = /^\[!([^\]]+)\]$/;
const CODE_SELECTOR_RE = /^```([^\s`]*)$/;
const TASK_ALL_RE = /^-\s*\[\?\]$/;
const TASK_DONE_RE = /^-\s*\[[xX]\]$/;
const TASK_OPEN_RE = /^-\s*\[ \]$/;

export function parseContentSelector(raw: string): ContentSelector {
	const trimmed = raw.trim();
	const heading = HEADING_RE.exec(trimmed);
	if (heading) {
		const text = heading[2].trim();
		return { kind: 'heading', level: heading[1].length, text: text === '*' ? null : text };
	}
	const callout = CALLOUT_SELECTOR_RE.exec(trimmed);
	if (callout) {
		const type = callout[1].trim().toLowerCase();
		return { kind: 'callout', type: type === '*' ? null : type };
	}
	const code = CODE_SELECTOR_RE.exec(trimmed);
	if (code) {
		const lang = code[1].trim().toLowerCase();
		return { kind: 'code', lang: lang === '' ? null : lang };
	}
	if (TASK_ALL_RE.test(trimmed)) return { kind: 'tasks', mode: 'all' };
	if (TASK_DONE_RE.test(trimmed)) return { kind: 'tasks', mode: 'done' };
	if (TASK_OPEN_RE.test(trimmed)) return { kind: 'tasks', mode: 'open' };
	return { kind: 'invalid', raw };
}

/** Derives a column's label straight from its selector, the way Bases derives
 * a property column's label from the property itself: no separate label
 * option to keep in sync. */
export function contentSelectorLabel(selector: ContentSelector): string {
	switch (selector.kind) {
		case 'heading':
			return selector.text ?? `Level ${selector.level} heading`;
		case 'callout':
			return selector.type ? `${selector.type} callouts` : 'Callouts';
		case 'code':
			return selector.lang ?? 'Code';
		case 'tasks':
			if (selector.mode === 'open') return 'Open tasks';
			if (selector.mode === 'done') return 'Completed tasks';
			return 'Tasks';
		case 'invalid':
			return selector.raw;
		default:
			return '';
	}
}

/**
 * Resolves one selector against one file's sections. A heading selector
 * picks a single section (the first one matching, mirroring "the body under
 * the heading" as a singular place in the file); callout, code and tasks
 * selectors gather every matching section and join them. `display` is the
 * single-line, whitespace-collapsed form for the column cell; `full` keeps
 * real line breaks for the `title` attribute. Both are '' when nothing
 * matches, never the string "undefined".
 */
export function extractContentValue(
	sections: ContentSection[],
	rawLines: string[],
	selector: ContentSelector,
): { display: string; full: string } {
	if (selector.kind === 'invalid') return { display: '', full: '' };
	const matches: ContentSection[] = [];
	for (const section of sections) {
		if (selector.kind === 'heading') {
			if (section.kind !== 'heading' || section.level !== selector.level) continue;
			if (selector.text !== null && section.key.toLowerCase() !== selector.text.toLowerCase()) continue;
			matches.push(section);
			break;
		} else if (selector.kind === 'callout') {
			if (section.kind !== 'callout') continue;
			if (selector.type !== null && section.key !== selector.type) continue;
			matches.push(section);
		} else if (selector.kind === 'code') {
			if (section.kind !== 'code') continue;
			if (selector.lang !== null && section.key !== selector.lang) continue;
			matches.push(section);
		} else if (selector.kind === 'tasks') {
			if (section.kind !== 'tasks') continue;
			if (selector.mode === 'open' && section.checked) continue;
			if (selector.mode === 'done' && !section.checked) continue;
			matches.push(section);
		}
	}
	const pieces = matches
		.map((section) => extractSectionText(rawLines, section))
		.filter((text) => text.length > 0);
	const full = pieces.join('\n\n');
	return { display: formatContentDisplay(full), full };
}

/** A file's body, indexed once into sections a selector can be resolved
 * against on demand. `rawLines` is kept (not just the sections) because
 * extraction slices text lazily, per column, rather than precomputing every
 * possible selector's output up front. */
export interface ContentFacts {
	mtime: number;
	rawLines: string[];
	sections: ContentSection[];
}

/**
 * Lazy, bounded, per-file index of note body content. Built only for the
 * files a view is about to show, never swept across the vault. Cached by
 * path keyed on mtime, and invalidated eagerly when the metadata cache
 * reports a file changed so a stale entry is never served after an edit.
 */
export class ContentIndex {
	private readonly cache = new Map<string, ContentFacts>();

	constructor(private readonly app: App) {}

	/** Called from the metadata cache's `changed` event by the owning view. */
	invalidate(path: string): void {
		this.cache.delete(path);
	}

	/**
	 * Whether a fresh (mtime-matching) entry already sits in the cache for
	 * this path, with no work done to produce one. Lets a caller that reacts
	 * to "these paths are now on screen" decide whether there is anything to
	 * resolve at all before kicking off `resolve`, which is what stops that
	 * reaction from re-triggering itself: once every visible path is already
	 * fresh, asking again finds nothing left to do.
	 */
	hasFresh(path: string, mtime: number): boolean {
		const existing = this.cache.get(path);
		return existing !== undefined && existing.mtime === mtime;
	}

	/**
	 * Resolves facts for exactly the given files, reusing any entry still
	 * valid for the file's current mtime. Returns a map keyed by path; a file
	 * that could not be read is omitted rather than given fabricated facts.
	 * Bounding which files are passed in is the caller's job (only the rows
	 * about to render, not the whole base): this method itself has no cap of
	 * its own, so an unbounded input still produces an unbounded `Promise.all`.
	 */
	async resolve(files: TFile[]): Promise<Map<string, ContentFacts>> {
		const result = new Map<string, ContentFacts>();
		await Promise.all(files.map(async (file) => {
			const existing = this.cache.get(file.path);
			if (existing && existing.mtime === file.stat.mtime) {
				result.set(file.path, existing);
				return;
			}
			try {
				const facts = await this.computeFacts(file);
				this.cache.set(file.path, facts);
				result.set(file.path, facts);
			} catch {
				// A read failure (file deleted mid-resolve, a permissions error)
				// caches empty facts at the current mtime rather than nothing.
				// Caching nothing would leave `hasFresh` false forever, and the
				// visible-rows callback would resolve, repaint, report the same
				// page, and resolve again without end. An empty entry renders as
				// an empty cell and is retried once the file changes.
				const empty: ContentFacts = { mtime: file.stat.mtime, rawLines: [], sections: [] };
				this.cache.set(file.path, empty);
				result.set(file.path, empty);
			}
		}));
		return result;
	}

	private async computeFacts(file: TFile): Promise<ContentFacts> {
		const mtime = file.stat.mtime;
		const raw = await this.app.vault.cachedRead(file);
		const cache = this.app.metadataCache.getFileCache(file);
		const rawLines = raw.split('\n');
		return {
			mtime,
			rawLines,
			sections: buildSections(rawLines, cache),
		};
	}
}
