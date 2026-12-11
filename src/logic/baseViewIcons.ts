export const BASE_VIEW_ICON_KEY = 'viewsIcon';

export interface ViewIdentity { index: number; name: string; type: string; }
export interface NamedViewConfig { name: string; type?: string; }

export function normalizeViewIcon(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Index is only a hint: never assign to a different view after reorder/delete. */
export function findViewConfig<T extends NamedViewConfig>(views: T[], identity: ViewIdentity): T | null {
	const matches = (view: T) => view.name === identity.name && view.type === identity.type;
	const indexed = views[identity.index];
	if (indexed && matches(indexed)) return indexed;
	const candidates = views.filter(matches);
	return candidates.length === 1 ? candidates[0] : null;
}
