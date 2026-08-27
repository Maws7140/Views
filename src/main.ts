import { Notice, Plugin } from 'obsidian';
import { BaseViewTabsEnhancer } from './base-tabs/BaseViewTabsEnhancer';
import { runViewTypeMigration } from './migrations/runViewTypeMigration';
import { TimelinePluginSettingTab } from './settings/PluginSettingsTab';
import { DEFAULT_SETTINGS, migrateSettings, ViewsPluginSettings } from './settings/settings';
import { TableColorEnhancer } from './table-colors/TableColorEnhancer';
import { VIEW_DEFINITIONS } from './views/definitions';

export type { ViewsPluginSettings } from './settings/settings';

export default class ViewsPlugin extends Plugin {
	settings: ViewsPluginSettings = DEFAULT_SETTINGS;
	private tableColors: TableColorEnhancer | null = null;
	private viewTabs: BaseViewTabsEnhancer | null = null;
	private readonly propertyColorSettingsListeners = new Set<() => void>();

	async onload(): Promise<void> {
		await this.loadSettings();

		const registrations = VIEW_DEFINITIONS.map((definition) => {
			try {
				return definition.register(this) ? 'ok' : 'refused';
			} catch (error) {
				return `threw: ${error instanceof Error ? error.message : String(error)}`;
			}
		});
		if (registrations.some((result) => result !== 'ok')) {
			console.warn('[Views] Bases is not enabled in this vault.');
		}
		this.viewTabs = new BaseViewTabsEnhancer(this.app, () => this.settings);
		this.addChild(this.viewTabs);

		this.tableColors = new TableColorEnhancer(
			this.app,
			() => this.settings,
			() => this.saveSettings(),
		);
		this.addChild(this.tableColors);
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
		for (const listener of this.propertyColorSettingsListeners) listener();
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
