import { App, BasesPropertyId, Modal } from 'obsidian';
import { inspectProperties, type CmsInspectorRow, type CmsPropertyInspection } from '../logic/cmsInspector';
import type { ChangePlan } from '../logic/cmsChangePlan';

/**
 * The combined property inspector the CMS View note asks for: select 30
 * notes and see "Status: Draft 14, Published 10, Review 6" before touching
 * anything, then act on it directly from the same panel. A `Modal` rather
 * than Obsidian's own `Menu`, the same reasoning `PropertyValueColorModal`
 * already documents for a swatch grid: a menu cannot host a value list with
 * its own buttons, a text field and a count per row.
 *
 * This panel only ever produces a `ChangePlan` and hands it to
 * `onPlan`; it never touches the vault itself. `CmsView` is the one thing
 * that opens `CmsPreviewModal` with the result and, once the preview is
 * approved, calls `CmsApplier`.
 */

export interface CmsPropertyPanelDeps {
	properties: BasesPropertyId[];
	displayName(property: BasesPropertyId): string;
	/** Rows for the notes the panel can currently read a value for: the
	 * selection minus whatever has dropped out of the Base's own results
	 * (see `cmsSelection.partition`). A selected note the panel cannot read
	 * still gets planned when an action runs, through `resolveSelection`,
	 * which is why `selectedCount` (below) can be larger than `rows.length`. */
	rows: CmsInspectorRow[];
	/** The full selection size, which can exceed `rows.length` when some
	 * selected notes are not in the current results; shown so the counts on
	 * screen do not look silently wrong next to it. */
	selectedCount: number;
	/**
	 * Builds the plan for one property action, over every selected note
	 * (not just the ones this panel could read), and the reason any of them
	 * had to be skipped before the planner ever saw them (file gone, not
	 * markdown): those two things require vault access this pure-logic
	 * panel does not have, so `CmsView` supplies them as one function per
	 * action kind.
	 */
	planSet(property: BasesPropertyId, value: string): ChangePlan;
	planCreate(property: BasesPropertyId, value: string): ChangePlan;
	planRemove(property: BasesPropertyId): ChangePlan;
	planClear(property: BasesPropertyId): ChangePlan;
	planRename(property: BasesPropertyId, toProperty: string): ChangePlan;
	planListAdd(property: BasesPropertyId, value: string): ChangePlan;
	planListRemove(property: BasesPropertyId, value: string): ChangePlan;
	onPlan(plan: ChangePlan): void;
}

export class CmsPropertyPanel extends Modal {
	constructor(app: App, private readonly deps: CmsPropertyPanelDeps) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('views-cms-property-panel');
		this.setTitle('Properties');

		if (this.deps.selectedCount > this.deps.rows.length) {
			const hiddenCount = this.deps.selectedCount - this.deps.rows.length;
			contentEl.createEl('p', {
				cls: 'views-cms-panel-hint',
				text: `${hiddenCount} selected note${hiddenCount === 1 ? ' is' : 's are'} not in the current results, so `
					+ `${hiddenCount === 1 ? 'it is' : 'they are'} not counted below, but any action here still applies to `
					+ `${hiddenCount === 1 ? 'it' : 'them'}.`,
			});
		}

		const inspections = inspectProperties(this.deps.rows, this.deps.properties);
		for (const inspection of inspections) {
			this.renderProperty(contentEl, inspection);
		}
		if (!inspections.length) {
			contentEl.createEl('p', { text: 'This view has no properties configured to inspect.' });
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private renderProperty(parentEl: HTMLElement, inspection: CmsPropertyInspection): void {
		const property = inspection.property;
		const sectionEl = parentEl.createDiv({ cls: 'views-cms-panel-section' });
		const headerEl = sectionEl.createDiv({ cls: 'views-cms-panel-property-header' });
		headerEl.createSpan({ cls: 'views-cms-panel-property-name', text: this.deps.displayName(property) });
		if (inspection.mixed) headerEl.createSpan({ cls: 'views-cms-panel-badge', text: 'Mixed' });
		if (inspection.missing > 0) {
			headerEl.createSpan({ cls: 'views-cms-panel-missing', text: `${inspection.missing} missing` });
		}

		const valuesEl = sectionEl.createDiv({ cls: 'views-cms-panel-values' });
		for (const value of inspection.values) {
			const btn = valuesEl.createEl('button', {
				cls: 'views-cms-panel-value-btn',
				attr: { type: 'button' },
			});
			btn.createSpan({ text: value.display });
			btn.createSpan({ cls: 'views-cms-panel-value-count', text: String(value.count) });
			if (!inspection.writable) {
				btn.disabled = true;
				btn.setAttr('title', 'Read-only property.');
				continue;
			}
			btn.addEventListener('click', () => {
				this.deps.onPlan(this.deps.planSet(property, value.display));
				this.close();
			});
		}

		if (!inspection.writable) {
			sectionEl.createEl('p', {
				cls: 'views-cms-panel-hint',
				text: `${property} cannot be edited: only frontmatter properties can be changed in bulk.`,
			});
			return;
		}

		this.renderActionRow(sectionEl, 'Set to', 'Set', (value) => this.deps.planSet(property, value));
		this.renderActionRow(sectionEl, 'Create with value', 'Create', (value) => this.deps.planCreate(property, value));
		this.renderActionRow(sectionEl, 'Rename to', 'Rename', (value) => this.deps.planRename(property, value));
		this.renderActionRow(sectionEl, 'Add list value', 'Add', (value) => this.deps.planListAdd(property, value));
		this.renderActionRow(sectionEl, 'Remove list value', 'Remove', (value) => this.deps.planListRemove(property, value));

		const buttonsEl = sectionEl.createDiv({ cls: 'views-cms-panel-buttons' });
		const clearBtn = buttonsEl.createEl('button', { cls: 'views-cms-panel-btn', text: 'Clear value', attr: { type: 'button' } });
		clearBtn.addEventListener('click', () => {
			this.deps.onPlan(this.deps.planClear(property));
			this.close();
		});
		const removeBtn = buttonsEl.createEl('button', { cls: 'views-cms-panel-btn mod-warning', text: 'Remove property', attr: { type: 'button' } });
		removeBtn.addEventListener('click', () => {
			this.deps.onPlan(this.deps.planRemove(property));
			this.close();
		});
	}

	/** One text input plus a button, the shared shape every free-text action
	 * (set, create, rename, list add/remove) needs. The input's own value is
	 * read at click time rather than tracked in a field, since nothing else
	 * in this panel needs to know it in between. */
	private renderActionRow(
		parentEl: HTMLElement,
		placeholder: string,
		buttonLabel: string,
		plan: (value: string) => ChangePlan,
	): void {
		const rowEl = parentEl.createDiv({ cls: 'views-cms-panel-action-row' });
		const inputEl = rowEl.createEl('input', {
			cls: 'views-cms-panel-input',
			attr: { type: 'text', placeholder },
		});
		const buttonEl = rowEl.createEl('button', { cls: 'views-cms-panel-btn', text: buttonLabel, attr: { type: 'button' } });
		const submit = (): void => {
			const value = inputEl.value.trim();
			if (!value) return;
			this.deps.onPlan(plan(value));
			this.close();
		};
		buttonEl.addEventListener('click', submit);
		inputEl.addEventListener('keydown', (event) => {
			if (event.key === 'Enter') submit();
		});
	}
}
