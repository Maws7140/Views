import { App, Modal } from 'obsidian';
import { describeBatch, type HistoryBatch } from '../logic/cmsHistory';

/**
 * The "More → History" list the CMS View note asks for: "Set status to
 * Published · 38 notes · 12 minutes ago," each with Undo. This panel only
 * ever reads `HistoryBatch` records and reports which one was picked; it
 * never inverts or applies anything itself. `CmsView.openHistory` builds the
 * inverse plan through `invertBatch` and sends it back through the same
 * `CmsPreviewModal` → `CmsApplier` path any other action takes, so an undo
 * gets the same conflict detection as the edit it reverses, and is itself
 * undoable.
 */

export interface CmsHistoryPanelDeps {
	/** Newest first, the order `pushBatch` already keeps them in. */
	batches: HistoryBatch[];
	/** Injected rather than read from the clock directly, so this panel's
	 * own render is exercised the same deterministic way `describeBatch`
	 * itself is tested. */
	now(): number;
	onUndo(batch: HistoryBatch): void;
}

export class CmsHistoryPanel extends Modal {
	constructor(app: App, private readonly deps: CmsHistoryPanelDeps) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('views-cms-history-panel');
		this.setTitle('History');

		if (!this.deps.batches.length) {
			contentEl.createEl('p', { text: 'No changes have been applied from this view yet.' });
			return;
		}

		const listEl = contentEl.createDiv({ cls: 'views-cms-history-list' });
		const now = this.deps.now();
		for (const batch of this.deps.batches) {
			const rowEl = listEl.createDiv({ cls: 'views-cms-history-row' });
			rowEl.createSpan({ cls: 'views-cms-history-desc', text: describeBatch(batch, now) });
			const undoBtn = rowEl.createEl('button', {
				cls: 'views-cms-history-undo',
				text: 'Undo',
				attr: { type: 'button' },
			});
			undoBtn.addEventListener('click', () => {
				this.deps.onUndo(batch);
				this.close();
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
