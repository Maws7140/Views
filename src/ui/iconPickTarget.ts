/**
 * One way into the icon and color picker for every DOM view.
 *
 * Renderers only know the note behind an icon, so they tag the icon with its
 * path. Views know which properties they read, so they stamp those on their
 * own root. A single capture-phase listener (see main.ts) joins the two at
 * click time, ahead of the card, row or bar handler that would otherwise open
 * the note. Canvas views draw pixels, not elements, and use the file menu.
 */

const PICKABLE_CLASS = 'views-icon-pickable';
export const ICON_PICKABLE_SELECTOR = `.${PICKABLE_CLASS}`;

export interface IconPickProperties {
	iconProperty: string | null;
	iconColorProperty: string | null;
}

export interface IconPickTarget {
	path: string;
	icon: string | null;
	color: string | null;
}

/** Makes an icon a focusable button that opens the picker for `path`. */
export function markIconPickable(el: HTMLElement, path: string): void {
	el.classList.add(PICKABLE_CLASS);
	el.dataset.viewsIconFile = path;
	el.setAttribute('role', 'button');
	el.setAttribute('tabindex', '0');
	el.setAttribute('aria-label', 'Change icon and color');
}

/** Records on a view's root which properties its icons read and write. */
export function stampIconPickProperties(rootEl: HTMLElement, properties: IconPickProperties): void {
	setOrClear(rootEl, 'viewsIconProperty', properties.iconProperty);
	setOrClear(rootEl, 'viewsIconColorProperty', properties.iconColorProperty);
	rootEl.dataset.viewsIconScope = '';
}

/** What the picker should edit for a tagged icon, or null if `el` is not one. */
export function readIconPickTarget(el: HTMLElement): IconPickTarget | null {
	const path = el.dataset.viewsIconFile;
	if (!path) return null;
	const scope = el.closest<HTMLElement>('[data-views-icon-scope]');
	return {
		path,
		icon: scope?.dataset.viewsIconProperty ?? null,
		color: scope?.dataset.viewsIconColorProperty ?? null,
	};
}

function setOrClear(el: HTMLElement, key: 'viewsIconProperty' | 'viewsIconColorProperty', value: string | null): void {
	if (value) el.dataset[key] = value;
	else delete el.dataset[key];
}
