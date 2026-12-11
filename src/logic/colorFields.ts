import { isCssColor } from '../table-colors/palettes';

/**
 * Bases view options that hold a list of colors. Obsidian draws every
 * `multitext` option as plain text pills, so these are found by their label in
 * the native "Configure view" form and given swatches and a picker. Keys are
 * pinned by a test against each view's option definitions.
 */
export const COLOR_LIST_OPTIONS: Readonly<Record<string, { key: string; ramp: boolean }>> = {
	'Number colors, low to high': { key: 'rampColors', ramp: true },
	'Heat colors, low to high': { key: 'heatColors', ramp: true },
	'Custom palette colors': { key: 'customColors', ramp: false },
};

/**
 * A note property is treated as a color when its name says so (color, colour,
 * barColor…) and it is empty or holds a color, or when it already holds a hex
 * value. That covers card, bar and marker color properties without config.
 */
export function isColorPropertyRow(key: string, value: unknown): boolean {
	const name = key.trim();
	if (!name) return false;
	const text = typeof value === 'string' ? value.trim() : null;
	if (/colou?r/i.test(name)) return value === null || value === undefined || text === '' || (text !== null && isCssColor(text));
	return text !== null && /^#[0-9a-f]{3,8}$/i.test(text) && isCssColor(text);
}

/**
 * Where "Card color…" writes, and which color mode the view must switch to for
 * that write to show. Null when the color property is not a note property
 * (a formula or file field), since there is nowhere to write. Off becomes
 * frontmatter only, so other cards stay plain; automatic keeps its colors for
 * every other card by becoming frontmatter-then-automatic.
 */
export function cardColorTarget(appearance: { colorMode: string; colorProperty: string | null }): { property: string; enableMode: 'property' | 'property-auto' | null } | null {
	const property = appearance.colorProperty ?? 'note.color';
	if (!property.startsWith('note.') || property.length <= 'note.'.length) return null;
	const mode = appearance.colorMode;
	const enableMode = mode === 'property' || mode === 'property-auto' ? null : mode === 'automatic' ? 'property-auto' : 'property';
	return { property, enableMode };
}

/** `index` -1 appends; a null value removes the stop at `index`. */
export function editColorList(values: readonly string[], index: number, value: string | null): string[] {
	const next = [...values];
	if (index < 0 || index >= values.length) { if (value) next.push(value); }
	else if (value) next[index] = value;
	else next.splice(index, 1);
	return next;
}

/**
 * How to turn the native pill list `before` into `next` with only "remove the
 * last pill" and "type a new one at the end": keep the shared prefix, remove
 * the rest, append the new tail. Order is preserved because pills only append.
 */
export function colorListEditPlan(before: readonly string[], next: readonly string[]): { keep: number; append: string[] } {
	let keep = 0;
	while (keep < before.length && keep < next.length && before[keep] === next[keep]) keep++;
	return { keep, append: next.slice(keep) };
}
