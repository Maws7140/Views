/**
 * Icon images and icon backdrop colors, as pure data.
 *
 * Two additions to the icon chain live here so they can be tested without
 * Obsidian:
 *
 *   1. Image icons. A note can name a vault image (`[[Avatars/pi.png]]`,
 *      `![[pi.png]]`, `Avatars/pi.png`) or a web image as its icon.
 *   2. A backdrop color. It fills only the box the icon occupies, never the
 *      card, row or bar around it, so a white glyph on a transparent PNG gets a
 *      colored tile while the rest of the view keeps its own colors.
 *
 * The backdrop travels inside the existing `string[]` icon chain as one
 * directive entry. Every view already passes that array from resolver to
 * renderer and already folds it into its cache signatures, so a color change
 * invalidates the right rows without any new plumbing. Renderers that predate
 * the directive skip it, because `classifyIconSpec` returns null for it.
 */

export const ICON_COLOR_DIRECTIVE = 'views-icon-color:';
export const DEFAULT_ICON_COLOR_PROPERTY = 'iconColor';

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'];
const IMAGE_PATH = new RegExp(`\\.(${IMAGE_EXTENSIONS.join('|')})$`, 'i');

/** Where an image icon comes from. `linkpath` is resolved against the vault. */
export type ImageIconTarget =
	| { source: 'vault'; linkpath: string }
	| { source: 'url'; url: string };

/** Strict hex only: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, with or without `#`. Lowercased, short forms expanded. */
export function normalizeIconColor(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const raw = value.trim().replace(/^#/, '').toLowerCase();
	if (!/^([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(raw)) return null;
	const full = raw.length <= 4 ? raw.split('').map(ch => ch + ch).join('') : raw;
	// A fully opaque alpha says nothing; keep the six-digit spelling.
	return `#${full.length === 8 && full.endsWith('ff') ? full.slice(0, 6) : full}`;
}

export function iconColorDirective(color: unknown): string | null {
	const normalized = normalizeIconColor(color);
	return normalized ? `${ICON_COLOR_DIRECTIVE}${normalized}` : null;
}

export function isIconColorDirective(value: string | null | undefined): boolean {
	return typeof value === 'string' && value.startsWith(ICON_COLOR_DIRECTIVE);
}

/**
 * Appends a backdrop directive to a chain. An empty chain stays empty: a
 * color with nothing to paint is not an icon, and some views treat any
 * non-empty chain as "reserve an icon slot".
 */
export function withIconColor(chain: string[], color: unknown): string[] {
	const icons = chain.filter(entry => !isIconColorDirective(entry));
	const directive = iconColorDirective(color);
	if (!directive || icons.length === 0) return icons;
	return [...icons, directive];
}

/** The paintable candidates and the backdrop color, pulled apart. Last directive wins. */
export function splitIconChain(chain: readonly string[]): { icons: string[]; color: string | null } {
	const icons: string[] = [];
	let color: string | null = null;
	for (const entry of chain) {
		if (isIconColorDirective(entry)) color = normalizeIconColor(entry.slice(ICON_COLOR_DIRECTIVE.length)) ?? color;
		else icons.push(entry);
	}
	return { icons, color };
}

/** Black or white, whichever reads better on `hex`. Uses WCAG relative luminance. */
export function readableOn(hex: string): '#000000' | '#ffffff' {
	const color = normalizeIconColor(hex);
	if (!color) return '#ffffff';
	const channel = (offset: number) => {
		const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
	// Contrast against white vs. against black; ties go to white.
	return (1.05) / (luminance + 0.05) >= (luminance + 0.05) / 0.05 ? '#ffffff' : '#000000';
}

/**
 * Whether a raw icon value names an image, and where it lives. Runs before
 * emoji detection on purpose: a vault path with an accented character would
 * otherwise read as an emoji.
 */
export function parseImageIcon(rawIcon: string | null | undefined): ImageIconTarget | null {
	const icon = rawIcon?.trim();
	if (!icon) return null;

	const wiki = icon.match(/^!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/);
	if (wiki) {
		const linkpath = wiki[1].trim();
		return IMAGE_PATH.test(linkpath) ? { source: 'vault', linkpath } : null;
	}

	const markdown = icon.match(/^!?\[[^\]]*\]\(\s*<?([^)>]+?)>?\s*\)$/);
	const target = (markdown?.[1] ?? icon).trim();

	if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(target)) return { source: 'url', url: target };
	if (/^(https?|app):\/\//i.test(target)) {
		const path = target.replace(/[?#].*$/, '');
		return IMAGE_PATH.test(path) ? { source: 'url', url: target } : null;
	}
	if (/^[a-z][a-z0-9+.-]*:/i.test(target) || /[\r\n]/.test(target)) return null;
	let linkpath = target;
	try { linkpath = decodeURI(target); } catch { /* keep the raw spelling */ }
	linkpath = linkpath.replace(/^\/+/, '');
	return linkpath && IMAGE_PATH.test(linkpath) ? { source: 'vault', linkpath } : null;
}

/** Same rules as the icon property: a note property, never file metadata or a formula. */
export function normalizeIconColorProperty(value: unknown): string {
	if (typeof value !== 'string') return DEFAULT_ICON_COLOR_PROPERTY;
	const key = value.trim().replace(/^note\./, '');
	return !key || /[\r\n]/.test(key) || /^(file|formula)\./.test(key)
		|| ['__proto__', 'prototype', 'constructor', 'position'].includes(key.toLowerCase())
		? DEFAULT_ICON_COLOR_PROPERTY
		: key;
}
