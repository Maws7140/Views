import type { BasesPropertyId } from 'obsidian';

/**
 * The combined property inspector the CMS View note asks for: select 30
 * notes and see "Status: Draft 14, Published 10, Review 6" before touching
 * anything. Pure over already-read values, so `CmsView` is the only thing
 * that ever has to call `entry.getValue` or read frontmatter; this module
 * just counts what it is handed.
 */

export interface CmsInspectorRow {
	path: string;
	/** Complete raw YAML frontmatter for the native bulk Properties editor. */
	frontmatter: Map<string, unknown>;
	/** False when the selected path could not be safely read or edited. */
	available?: boolean;
	/** Raw values, one per inspected property, however `CmsView` chose to
	 * read them (a Bases `entry.getValue`, a raw frontmatter read). Absent
	 * from the map and present-but-blank are treated the same way here: both
	 * count toward `missing`, since neither has a value to bucket. */
	values: Map<BasesPropertyId, unknown>;
}

export interface CmsInspectedValue {
	/** Stable identity for this value, one bucket per distinct value rather
	 * than per distinct display string. */
	seed: string;
	/** What the bucket shows: the seed itself, except a boolean, which reads
	 * as Yes/No rather than true/false. */
	display: string;
	/** The original raw value. The property panel returns this to a set action
	 * instead of attempting to reconstruct it from `display`, which preserves
	 * a boolean, number, null, or list item exactly as frontmatter stored it. */
	value: unknown;
	count: number;
}

export interface CmsPropertyInspection {
	property: BasesPropertyId;
	/** Distinct values, most common first; ties keep the order they were
	 * first seen in, so the result is stable given the same input order. */
	values: CmsInspectedValue[];
	/** Notes where this property has nothing to bucket: absent, blank, or an
	 * empty list. Kept apart from the value buckets because a missing value
	 * is not "the empty string," it is the absence of one. */
	missing: number;
	/** More than one distinct value across the inspected notes: the "Mixed"
	 * state a bulk editor has to show rather than silently picking one. */
	mixed: boolean;
	/** Only `note.*` properties can be planned (see `cmsChangePlan.ts`).
	 * `file.*` and `formula.*` still get counted here so the inspector's
	 * numbers describe the whole selection, but render with no controls. */
	writable: boolean;
}

export function inspectProperties(
	rows: CmsInspectorRow[],
	properties: BasesPropertyId[],
): CmsPropertyInspection[] {
	return properties.map((property) => inspectProperty(rows, property));
}

function inspectProperty(rows: CmsInspectorRow[], property: BasesPropertyId): CmsPropertyInspection {
	const buckets = new Map<string, CmsInspectedValue>();
	let missing = 0;
	for (const row of rows) {
		const items = bucketableValues(row.values.get(property));
		if (!items.length) {
			missing += 1;
			continue;
		}
		for (const item of items) {
			const seed = cmsValueSeed(item);
			const existing = buckets.get(seed);
			if (existing) existing.count += 1;
			else buckets.set(seed, { seed, display: cmsValueDisplay(item, seed), value: item, count: 1 });
		}
	}
	const values = [...buckets.values()].sort((a, b) => b.count - a.count);
	return {
		property,
		values,
		missing,
		mixed: values.length > 1,
		writable: property.startsWith('note.'),
	};
}

/** Every distinct, non-blank value a row contributes to this property's
 * buckets: a scalar contributes itself, a list contributes each of its own
 * distinct items (deduplicated within the row, so a repeated tag on one note
 * does not inflate that note's own contribution to the count), and a blank
 * or absent value contributes nothing (see `missing` above). */
function bucketableValues(value: unknown): unknown[] {
	if (Array.isArray(value)) {
		const seen = new Set<string>();
		const items: unknown[] = [];
		for (const item of value) {
			if (isBlank(item)) continue;
			const seed = cmsValueSeed(item);
			if (seen.has(seed)) continue;
			seen.add(seed);
			items.push(item);
		}
		return items;
	}
	return isBlank(value) ? [] : [value];
}

function isBlank(value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (typeof value === 'string') return value.trim() === '';
	return false;
}

/**
 * Mirrors `propertyValueColorSeed` in `src/ui/PropertyValueRenderer.ts` for
 * plain JS values, deliberately not imported from there: this module
 * inspects raw reads (a frontmatter value, a Bases scalar), never a Bases
 * `Value` wrapper object, so that function's `instanceof Value` branch does
 * not apply here, and importing it would drag `PropertyValueRenderer.ts`'s
 * runtime `obsidian` value-imports (`BooleanValue`, `DateValue`, ...) into a
 * module this plugin has to load headless in `node:test`. Kept in lockstep
 * by hand: a new plain-JS identity rule added to that function belongs here
 * too.
 */
export function cmsValueSeed(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return value ? 'true' : 'false';
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
	if (typeof value === 'string') return value.trim();
	if (value instanceof Date) return value.toISOString();
	return String(value).trim();
}

function cmsValueDisplay(value: unknown, seed: string): string {
	if (typeof value === 'boolean') return value ? 'Yes' : 'No';
	return seed;
}
