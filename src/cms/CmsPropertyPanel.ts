import { App, BasesPropertyId, Modal, TFile } from 'obsidian';
import type { ChangePlan } from '../logic/cmsChangePlan';
import { CmsSnapshotPlanner, buildCombinedFrontmatter, type CmsFrontmatterRow } from '../logic/cmsSnapshotPlan';
import { mountNativeMetadataEditor, type NativeMetadataEditorHandle } from './NativeMetadataEditor';

export interface CmsPropertyPanelDeps {
	properties: BasesPropertyId[];
	rows: CmsFrontmatterRow[];
	unavailable: { path: string; reason: string }[];
	selectedCount: number;
	onPlan(plan: ChangePlan): void;
}

/** Obsidian owns the complete editing surface. CMS supplies a synthetic
 * combined frontmatter document and intercepts native saves, preserving the
 * existing preview/apply/history safety boundary. */
export class CmsPropertyPanel extends Modal {
	private nativeEditor: NativeMetadataEditorHandle | null = null;
	private planner: CmsSnapshotPlanner | null = null;
	private currentPlan: ChangePlan | null = null;
	private footerEl: HTMLElement | null = null;

	constructor(app: App, private readonly deps: CmsPropertyPanelDeps) {
		super(app);
	}

	onOpen(): void {
		this.contentEl.addClass('views-cms-property-panel');
		this.setTitle('Properties');
		const initial = buildCombinedFrontmatter(this.deps.rows, this.deps.properties);
		this.planner = new CmsSnapshotPlanner(this.deps.rows, initial, this.deps.unavailable);
		this.currentPlan = this.planner.plan();

		this.contentEl.createEl('p', {
			cls: 'views-cms-panel-hint',
			text: `${this.deps.selectedCount} selected note${this.deps.selectedCount === 1 ? '' : 's'}. `
				+ 'Shared values are shown normally; mixed values appear empty until you change them.',
		});
		if (this.deps.unavailable.length) {
			this.contentEl.createEl('p', {
				cls: 'views-cms-panel-hint mod-warning',
				text: `${this.deps.unavailable.length} selected note${this.deps.unavailable.length === 1 ? ' is' : 's are'} unavailable and will be skipped.`,
			});
		}

		const host = this.contentEl.createDiv({ cls: 'views-cms-native-metadata-host' });
		const firstPath = this.deps.rows.find((row) => row.available !== false)?.path;
		const abstractFile = firstPath ? this.app.vault.getAbstractFileByPath(firstPath) : null;
		const file = abstractFile instanceof TFile ? abstractFile : null;
		this.nativeEditor = mountNativeMetadataEditor({
			app: this.app,
			initialFrontmatter: initial,
			file,
			onSave: (snapshot) => {
				this.currentPlan = this.planner!.acceptSnapshot(snapshot);
				this.renderFooter();
			},
		});
		if (this.nativeEditor) host.appendChild(this.nativeEditor.containerEl);
		else host.createEl('p', {
			cls: 'views-cms-native-unavailable',
			text: 'Obsidian’s native Properties editor is unavailable. Open a Markdown note, then reopen this panel.',
		});

		this.footerEl = this.contentEl.createDiv({ cls: 'views-cms-panel-drafts' });
		this.renderFooter();
	}

	onClose(): void {
		this.nativeEditor?.dispose();
		this.nativeEditor = null;
		this.contentEl.empty();
	}

	private renderFooter(): void {
		if (!this.footerEl) return;
		this.footerEl.empty();
		const count = this.currentPlan?.changes.length ?? 0;
		this.footerEl.createEl('span', {
			cls: 'views-cms-panel-change-count',
			text: count ? `${count} property change${count === 1 ? '' : 's'} staged` : 'No changes staged',
		});
		const actions = this.footerEl.createDiv({ cls: 'views-cms-panel-draft-actions' });
		const cancel = actions.createEl('button', { cls: 'views-cms-panel-btn', text: 'Cancel', attr: { type: 'button' } });
		cancel.addEventListener('click', () => this.close());
		const preview = actions.createEl('button', { cls: 'views-cms-panel-btn mod-cta', text: 'Preview changes', attr: { type: 'button' } });
		preview.disabled = count === 0 || !this.nativeEditor;
		preview.addEventListener('click', () => {
			if (!this.currentPlan?.changes.length) return;
			this.deps.onPlan(this.currentPlan);
			this.close();
		});
	}
}
