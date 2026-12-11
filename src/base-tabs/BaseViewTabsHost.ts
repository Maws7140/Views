import { App, TFile, WorkspaceLeaf } from 'obsidian';
import type { BasesViewConfig } from 'obsidian';

export type EditableBaseViewConfig = BasesViewConfig & { type?: string };

/** Narrow adapter around native and embedded query controllers. */
function viewConfigs(controller: unknown): EditableBaseViewConfig[] {
	const views = (controller as { query?: { views?: unknown } } | null)?.query?.views;
	return Array.isArray(views) ? views.filter((view): view is EditableBaseViewConfig => !!view && typeof view.name === 'string'
		&& typeof view.get === 'function' && typeof view.set === 'function') : [];
}

export interface BaseViewTabsHost {
	getFile(): TFile | null;
	getCurrentViewName(): string;
	getViewConfigs(): EditableBaseViewConfig[];
	selectView(name: string): Promise<void>;
}

export class WorkspaceLeafBaseViewTabsHost implements BaseViewTabsHost {
	constructor(
		private readonly app: App,
		private readonly leaf: WorkspaceLeaf,
	) {}

	getFile(): TFile | null {
		const filePath = this.leaf.getViewState().state?.file;
		if (typeof filePath !== 'string') return null;
		const file = this.app.vault.getFileByPath(filePath);
		return file instanceof TFile && file.extension === 'base' ? file : null;
	}

	getCurrentViewName(): string {
		const viewName = this.leaf.getViewState().state?.viewName;
		return typeof viewName === 'string' ? viewName : '';
	}

	getViewConfigs(): EditableBaseViewConfig[] {
		return viewConfigs((this.leaf.view as unknown as { controller?: unknown }).controller);
	}

	async selectView(name: string): Promise<void> {
		const viewState = this.leaf.getViewState();
		await this.leaf.setViewState({
			...viewState,
			state: { ...viewState.state, viewName: name },
		});
	}
}

export interface EmbeddedBasesController {
	viewName?: unknown;
	selectView?: (name: string) => void;
}

export class EmbeddedBaseViewTabsHost implements BaseViewTabsHost {
	constructor(
		private readonly file: TFile,
		private readonly controller: EmbeddedBasesController,
	) {}

	getFile(): TFile {
		return this.file;
	}

	getCurrentViewName(): string {
		return typeof this.controller.viewName === 'string' ? this.controller.viewName : '';
	}

	getViewConfigs(): EditableBaseViewConfig[] { return viewConfigs(this.controller); }

	async selectView(name: string): Promise<void> {
		if (typeof this.controller.selectView !== 'function') {
			throw new Error('Embedded Base controller does not expose view selection.');
		}
		this.controller.selectView(name);
	}
}
