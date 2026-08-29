import { App, Modal } from 'obsidian';
import { MISSING, summarizePlan, type ChangePlan, type PlanSummary } from '../logic/cmsChangePlan';

/**
 * Preview before apply, the CMS View note's other big promise: "200 notes
 * selected, 142 properties will change, 37 will be created, 18 already have
 * the requested value, 3 conflicts, 0 errors" before a single file is
 * touched. Modelled on `PropertyValueColorModal`: callbacks passed into the
 * constructor, `setTitle`, `onClose` empties `contentEl`.
 *
 * `Apply` is the only path in the whole CMS view that is allowed to mutate
 * anything; everything upstream of this modal (`CmsPropertyPanel`,
 * `cmsChangePlan.ts`) only ever describes what would happen. `conflicts` in
 * the summary shown here is always the plan-time value (0, per
 * `summarizePlan`'s own contract): a conflict is something `CmsApplier`
 * finds by re-reading a file at apply time, which cannot be known before
 * Apply is actually clicked.
 */

export interface CmsPreviewCallbacks {
	onApply(): void;
	onCancel(): void;
}

export class CmsPreviewModal extends Modal {
	private readonly summary: PlanSummary;

	constructor(app: App, private readonly plan: ChangePlan, private readonly callbacks: CmsPreviewCallbacks) {
		super(app);
		this.summary = summarizePlan(plan);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('views-cms-preview-modal');
		this.setTitle(this.plan.label);

		const summaryEl = contentEl.createDiv({ cls: 'views-cms-preview-summary' });
		this.renderCounter(summaryEl, this.summary.notes, 'note', 'notes');
		if (this.summary.willChange) this.renderCounter(summaryEl, this.summary.willChange, 'property will change', 'properties will change');
		if (this.summary.willCreate) this.renderCounter(summaryEl, this.summary.willCreate, 'property will be created', 'properties will be created');
		if (this.summary.alreadyCorrect) this.renderCounter(summaryEl, this.summary.alreadyCorrect, 'note already has the requested value', 'notes already have the requested value');
		if (this.summary.errors) this.renderCounter(summaryEl, this.summary.errors, 'note skipped', 'notes skipped');

		if (this.plan.changes.length) {
			contentEl.createEl('h4', { text: 'Changes' });
			const listEl = contentEl.createDiv({ cls: 'views-cms-preview-list' });
			for (const change of this.plan.changes) {
				const rowEl = listEl.createDiv({ cls: 'views-cms-preview-row' });
				rowEl.createSpan({ cls: 'views-cms-preview-path', text: change.path });
				rowEl.createSpan({ cls: 'views-cms-preview-property', text: change.property });
				rowEl.createSpan({ cls: 'views-cms-preview-before', text: formatValue(change.before) });
				rowEl.createSpan({ cls: 'views-cms-preview-arrow', text: '→' });
				rowEl.createSpan({ cls: 'views-cms-preview-after', text: formatValue(change.after) });
			}
		}

		if (this.plan.skipped.length) {
			contentEl.createEl('h4', { text: 'Skipped' });
			const listEl = contentEl.createDiv({ cls: 'views-cms-preview-list' });
			for (const skip of this.plan.skipped) {
				const rowEl = listEl.createDiv({ cls: 'views-cms-preview-row is-skipped' });
				rowEl.createSpan({ cls: 'views-cms-preview-path', text: skip.path });
				rowEl.createSpan({ cls: 'views-cms-preview-reason', text: skip.reason });
			}
		}

		if (!this.plan.changes.length) {
			contentEl.createEl('p', { cls: 'views-cms-preview-empty', text: 'Nothing would change.' });
		}

		const buttonsEl = contentEl.createDiv({ cls: 'views-cms-preview-buttons' });
		const cancelBtn = buttonsEl.createEl('button', { text: 'Cancel', attr: { type: 'button' } });
		cancelBtn.addEventListener('click', () => {
			this.callbacks.onCancel();
			this.close();
		});
		const applyBtn = buttonsEl.createEl('button', {
			text: 'Apply',
			cls: 'mod-cta',
			attr: { type: 'button' },
		});
		applyBtn.disabled = this.plan.changes.length === 0;
		applyBtn.addEventListener('click', () => {
			this.callbacks.onApply();
			this.close();
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private renderCounter(parentEl: HTMLElement, count: number, singular: string, plural: string): void {
		parentEl.createDiv({ cls: 'views-cms-preview-counter', text: `${count} ${count === 1 ? singular : plural}` });
	}
}

/** `MISSING` reads as "not set" rather than a raw symbol string, and an
 * array or object (a list property) is shown as its serialized form rather
 * than `[object Object]`, since the diff is meant to be legible, not a
 * literal preview of what gets written. */
function formatValue(value: unknown): string {
	if (value === MISSING) return '(not set)';
	if (value === null) return '(empty)';
	if (value === undefined) return '(empty)';
	if (Array.isArray(value)) return value.map((item) => String(item)).join(', ') || '(empty list)';
	return String(value);
}
