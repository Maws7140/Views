export type ActionKind = 'toggle' | 'set' | 'comment' | 'open';
export interface ExploreAction { label: string; icon: string; kind: ActionKind; property: string; value: string }
export const DEFAULT_ACTIONS: ExploreAction[] = [
	{ label: 'Like', icon: 'heart', kind: 'toggle', property: 'favorite', value: '' },
	{ label: 'Comment', icon: 'message-circle', kind: 'comment', property: '', value: '' },
	{ label: 'Save', icon: 'bookmark', kind: 'toggle', property: 'saved', value: '' },
];

/** Only note properties are writable. Never let config address object prototypes. */
export function writableProperty(raw: string): string | null {
	if (/^(file|formula)\./.test(raw)) return null;
	const name = raw.replace(/^note\./, '').trim();
	return name && !/[\r\n]/.test(name) && !['__proto__', 'prototype', 'constructor'].includes(name) ? name : null;
}
export function actionValue(raw: string): string | number | boolean {
	if (raw === 'true') return true;
	if (raw === 'false') return false;
	if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw) && Number.isFinite(Number(raw))) return Number(raw);
	return raw;
}
export function readActions(raw: unknown): ExploreAction[] {
	if (!Array.isArray(raw)) return DEFAULT_ACTIONS.map(a => ({ ...a }));
	return raw.slice(0, 12).filter((a): a is ExploreAction => !!a && typeof a === 'object'
		&& typeof a.label === 'string' && typeof a.icon === 'string' && typeof a.property === 'string'
		&& typeof a.value === 'string' && ['toggle', 'set', 'comment', 'open'].includes(a.kind))
		.filter(a => !!a.label.trim() && (!['toggle', 'set'].includes(a.kind) || !!writableProperty(a.property)))
		.map(a => ({ ...a }));
}
export function applyAction(frontmatter: Record<string, unknown>, action: ExploreAction): void {
	const name = writableProperty(action.property);
	if (!name || !['toggle', 'set'].includes(action.kind)) throw new Error('Choose a writable note property.');
	if (action.kind === 'toggle') {
		const previous = frontmatter[name];
		if (previous != null && typeof previous !== 'boolean') throw new Error(`${name} is not a checkbox. Use Set property instead.`);
		frontmatter[name] = previous !== true;
	} else {
		const next = actionValue(action.value);
		const previous = frontmatter[name];
		if (previous != null && (typeof previous === 'object' || typeof previous !== typeof next)) {
			throw new Error(`${name} has a different value type. This action would overwrite it.`);
		}
		frontmatter[name] = next;
	}
}
export function appendComment(source: string, comment: string): string {
	const text = comment.trim();
	if (!text) return source;
	const eol = source.includes('\r\n') ? '\r\n' : '\n';
	return source + (source.endsWith(eol + eol) ? '' : source.endsWith(eol) ? eol : eol + eol)
		+ '## Explore comment' + eol + eol + text.replace(/\r?\n/g, eol) + eol;
}
