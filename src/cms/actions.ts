import type { BasesPropertyId } from 'obsidian';
import {
	planClear,
	planCreate,
	planListAdd,
	planListRemove,
	planRemove,
	planRename,
	planSet,
	type ChangePlan,
	type PlannableRenameRow,
	type PlannableRow,
} from '../logic/cmsChangePlan';

/**
 * A registry is deliberately the boundary between the CMS controls and the
 * work they describe. The property actions below are the first entries; an
 * exporter, file operation, portable script, or desktop-only shell action
 * can register the same contract without teaching `CmsView` a second action
 * pipeline. An action only returns a `ChangePlan`: preview and apply remain
 * owned by `CmsView`.
 */
export interface CmsActionContext {
	property: BasesPropertyId;
	value?: unknown;
	targetProperty?: BasesPropertyId;
	rows: PlannableRow[];
	renameRows?: PlannableRenameRow[];
	skipped: { path: string; reason: string }[];
}

export interface CmsAction {
	id: string;
	label: string;
	icon: string;
	section: string;
	isAvailable(context: CmsActionContext): boolean;
	plan(context: CmsActionContext): ChangePlan;
}

export const CMS_ACTION_IDS = {
	set: 'property.set',
	create: 'property.create',
	remove: 'property.remove',
	clear: 'property.clear',
	rename: 'property.rename',
	listAdd: 'property.list-add',
	listRemove: 'property.list-remove',
} as const;

export type BuiltInCmsActionId = typeof CMS_ACTION_IDS[keyof typeof CMS_ACTION_IDS];
/** Allows a later plugin-provided action ID while retaining autocomplete for
 * the built-in IDs above. */
export type CmsActionId = BuiltInCmsActionId | (string & {});

function propertyAction(
	id: CmsActionId,
	label: string,
	icon: string,
	planner: (context: CmsActionContext) => ChangePlan,
): CmsAction {
	return {
		id,
		label,
		icon,
		section: 'Properties',
		isAvailable: (context) => context.property.startsWith('note.'),
		plan: (context) => {
			const plan = planner(context);
			return { ...plan, skipped: [...plan.skipped, ...context.skipped] };
		},
	};
}

const propertyActions: CmsAction[] = [
	propertyAction(CMS_ACTION_IDS.set, 'Set property', 'pencil', (context) => planSet(context.rows, context.property, context.value)),
	propertyAction(CMS_ACTION_IDS.create, 'Create property', 'plus', (context) => planCreate(context.rows, context.property, context.value)),
	propertyAction(CMS_ACTION_IDS.remove, 'Remove property', 'trash-2', (context) => planRemove(context.rows, context.property)),
	propertyAction(CMS_ACTION_IDS.clear, 'Clear property', 'eraser', (context) => planClear(context.rows, context.property)),
	propertyAction(CMS_ACTION_IDS.rename, 'Rename property', 'text-cursor-input', (context) => {
		if (!context.targetProperty || !context.renameRows) {
			return {
				label: `Rename ${context.property}`,
				changes: [],
				unchanged: [],
				skipped: [{ path: '', reason: 'A new property name is required.' }],
			};
		}
		return planRename(context.renameRows, context.property, context.targetProperty);
	}),
	propertyAction(CMS_ACTION_IDS.listAdd, 'Add list value', 'list-plus', (context) => planListAdd(context.rows, context.property, context.value)),
	propertyAction(CMS_ACTION_IDS.listRemove, 'Remove list value', 'list-minus', (context) => planListRemove(context.rows, context.property, context.value)),
];

/**
 * Ordered registry with duplicate-ID protection. Future action providers can
 * call `register` during plugin startup, while consumers keep using one
 * lookup surface rather than adding a new switch to `CmsView`.
 */
export class CmsActionRegistry {
	private readonly byId = new Map<string, CmsAction>();

	constructor(actions: readonly CmsAction[] = []) {
		for (const action of actions) this.register(action);
	}

	register(action: CmsAction): void {
		if (this.byId.has(action.id)) throw new Error(`CMS action is already registered: ${action.id}`);
		this.byId.set(action.id, action);
	}

	list(): readonly CmsAction[] {
		return [...this.byId.values()];
	}

	get(id: string): CmsAction | undefined {
		return this.byId.get(id);
	}
}

/** The built-in property registry. IDs are stable because they may be
 * persisted by saved workflows in a later pass. */
export const cmsActionRegistry = new CmsActionRegistry(propertyActions);

export function listCmsActions(): readonly CmsAction[] {
	return cmsActionRegistry.list();
}

export function getCmsAction(id: CmsActionId): CmsAction {
	const action = cmsActionRegistry.get(id);
	if (!action) throw new Error(`Unknown CMS action: ${id}`);
	return action;
}
