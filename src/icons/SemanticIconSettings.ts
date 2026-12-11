import { Notice, Setting } from 'obsidian';
import type { SemanticIconService } from './SemanticIconService';
import { ICON_REGISTRY_PATH } from './IconRegistry';

export function renderSemanticIconSettings(container: HTMLElement, service: SemanticIconService): void {
	const registry = service.registry;
	const save = (change: Parameters<typeof registry.update>[0]) => registry.update(change)
		.catch(error => { new Notice(`Could not save icon settings: ${error instanceof Error ? error.message : error}`); });
	container.createEl('h3', { text: 'Property and identity icons' });
	container.createEl('p', { text: 'Headers describe the property type. Folder values match the selected provider; tags and ordinary values gain icons only when assigned. Note inheritance and view-tab icons remain separate.' });
	new Setting(container).setName('Enable property and identity icons')
		.setDesc('Adds the type icon to the column header. Repeat it in every filled cell from the column menu; that choice is per column and off by default.')
		.addToggle(toggle => toggle.setValue(registry.data.enabled).onChange(value => save(data => { data.enabled = value; })));
	new Setting(container).setName('Identity icon provider')
		.setDesc('Views overrides win. Use only one provider as a fallback; this never changes Notebook Navigator or Iconic settings.')
		.addDropdown(dropdown => dropdown.addOptions({ 'notebook-navigator': 'Notebook Navigator', iconic: 'Iconic', none: 'Views overrides only' })
			.setValue(registry.data.provider).onChange(value => save(data => { data.provider = value as typeof data.provider; })));
	new Setting(container).setName('Inherit folder identity icons')
		.setDesc('Use ancestor folder assignments when a folder has no override. This does not control whether notes borrow folder icons.')
		.addToggle(toggle => toggle.setValue(registry.data.inheritFolderIcons).onChange(value => save(data => { data.inheritFolderIcons = value; })));
	container.createEl('p', { cls: 'setting-item-description', text: `Change a header icon from its column menu. Right-click a column header to repeat its icon in every cell, or a folder, tag or plain note-property value to give that identity its own icon. Assignments and these settings sync as vault content in ${ICON_REGISTRY_PATH}.` });
}
