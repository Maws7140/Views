import { Notice, Plugin } from 'obsidian';
import { BaseViewTabsEnhancer } from './base-tabs/BaseViewTabsEnhancer';
import { runViewTypeMigration } from './migrations/runViewTypeMigration';
import { TimelinePluginSettingTab } from './settings/PluginSettingsTab';
import {
	DEFAULT_SETTINGS,
	horizontalViewTabsEnabledForBase,
	migrateSettings,
	setHorizontalViewTabsForBase,
	updateHorizontalViewTabsBasePath,
	ViewsPluginSettings,
} from './settings/settings';
import { TableColorEnhancer } from './table-colors/TableColorEnhancer';
import { registerViews } from './views/definitions';
import { CmsWorkflowService } from './cms/workflows/service';
import { TableIconEnhancer } from './table-icons/TableIconEnhancer';
import { NoteIconActions } from './ui/NoteIconActions';
import { IconColorPropertyEnhancer } from './ui/IconColorPropertyEnhancer';
import { ColorListFieldEnhancer } from './ui/ColorListFieldEnhancer';
import { SemanticIconService } from './icons/SemanticIconService';
import { SemanticIconEnhancer } from './icons/SemanticIconEnhancer';

export type { ViewsPluginSettings } from './settings/settings';

export default class ViewsPlugin extends Plugin {
	settings: ViewsPluginSettings = DEFAULT_SETTINGS;
	/** Installed plugins may register explicit, user-invoked CMS planners. */
	cmsWorkflows!: CmsWorkflowService;
	private tableColors: TableColorEnhancer | null = null;
	private viewTabs: BaseViewTabsEnhancer | null = null;
	private tableIcons: TableIconEnhancer | null = null;
	/** Shared icon and icon color picker, for views that open it on their own icons. */
	iconActions: NoteIconActions | null = null;
	semanticIcons!: SemanticIconService;
	private readonly propertyColorSettingsListeners = new Set<() => void>();

	async onload(): Promise<void> {
		await this.loadSettings();
		this.cmsWorkflows = new CmsWorkflowService(this.app, `${this.manifest.dir}/cms-action-history.json`);
		this.register(() => this.cmsWorkflows.cancelActive());

		try {
			if (!registerViews(this)) console.warn('[Views] Bases is not enabled in this vault.');
		} catch (error) {
			console.error('[Views] Registering the Bases views failed.', error);
		}
		this.viewTabs = new BaseViewTabsEnhancer(
			this.app,
			(file, enabled) => {
				setHorizontalViewTabsForBase(this.settings, file.path, enabled);
				return this.saveSettings();
			},
			(file) => horizontalViewTabsEnabledForBase(this.settings, file.path),
			(oldPath, newPath) => {
				return updateHorizontalViewTabsBasePath(this.settings, oldPath, newPath)
					? this.saveSettings()
					: Promise.resolve();
			},
		);
		this.addChild(this.viewTabs);

		this.tableColors = new TableColorEnhancer(
			this.app,
			() => this.settings,
			() => this.saveSettings(),
		);
		this.addChild(this.tableColors);
		const iconActions = new NoteIconActions(this.app, () => this.settings.tableIcons.property, () => this.settings.tableIcons.colorProperty);
		this.addChild(iconActions);
		this.iconActions = iconActions;
		this.tableIcons = new TableIconEnhancer(this.app, () => this.settings.tableIcons, file => iconActions.open(file));
		this.addChild(this.tableIcons);
		this.addChild(new IconColorPropertyEnhancer(this.app, () => this.settings.tableIcons.colorProperty, file => iconActions.open(file, true)));
		this.addChild(new ColorListFieldEnhancer(this.app));
		this.semanticIcons = new SemanticIconService(this.app);
		await this.semanticIcons.initialize();
		this.addChild(this.semanticIcons);
		this.addChild(new SemanticIconEnhancer(this.app, this.semanticIcons));
		this.addCommand({
			id: 'change-note-icon', name: 'Change note icon and color',
			checkCallback: checking => {
				const file = this.app.workspace.getActiveFile();
				if (file?.extension !== 'md') return false;
				if (!checking) iconActions.open(file);
				return true;
			},
		});
		this.addSettingTab(new TimelinePluginSettingTab(this.app, this));

		if (!this.settings.viewTypeMigrationDone) await this.migrateBaseFileViewTypes();
	}

	/**
	 * One-time sweep that rewrites `.base` files still carrying a pre-rename
	 * view type id (`more-bases-*`, or the older `bases-timeline-view`) to the
	 * current `views-*` id, so a base saved before this plugin's internal
	 * rename keeps showing its view instead of silently losing it. Guarded by
	 * `settings.viewTypeMigrationDone` so it only ever scans the vault once; a
	 * failure here must not stop the rest of onload.
	 */
	private async migrateBaseFileViewTypes(): Promise<void> {
		try {
			await runViewTypeMigration(this.app.vault, (message) => new Notice(message));
		} catch (error) {
			console.error('[Views] View-type migration failed.', error);
			return;
		}
		this.settings.viewTypeMigrationDone = true;
		await this.persistSettings();
	}

	async loadSettings(): Promise<void> {
		const migrated = migrateSettings(await this.loadData());
		this.settings = migrated.settings;
		if (migrated.changed) await this.saveData(this.settings);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.tableColors?.refresh();
		this.viewTabs?.refresh();
		this.tableIcons?.refresh();
		// One view that cannot repaint (for example, a Base embed that has not
		// received data yet) must not stop the others, or the settings tab
		// waiting on this save, from updating.
		for (const listener of this.propertyColorSettingsListeners) {
			try { listener(); } catch (error) { console.error('Views: a view failed to repaint after a settings change', error); }
		}
	}

	/**
	 * Writes settings without the refresh fan-out. Remembered scroll positions
	 * save while the user is scrolling, and must not repaint every open view.
	 */
	async persistSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	onPropertyColorSettingsChanged(listener: () => void): () => void {
		this.propertyColorSettingsListeners.add(listener);
		return () => this.propertyColorSettingsListeners.delete(listener);
	}
}
