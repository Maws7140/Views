import { App, Notice } from 'obsidian';
import { renderCollectionIcon } from '../collection/appearance';
import { BASE_VIEW_ICON_KEY, findViewConfig, normalizeViewIcon } from '../logic/baseViewIcons';
import { IconPickerModal } from '../ui/IconPickerModal';
import { viewTypeIcon, type BaseViewTabModel } from './BaseViewModelReader';
import type { BaseViewTabsHost } from './BaseViewTabsHost';

/** Unicode, Lucide and installed icon-font support, with the view-type fallback. */
export function paintBaseViewIcon(target: HTMLElement, view: BaseViewTabModel, app: App): void {
	const signature = JSON.stringify([view.icon, view.type]);
	const current = target.querySelector<HTMLElement>(':scope > .views-base-icon-glyph');
	if (current?.dataset.signature === signature) return;
	target.replaceChildren();
	const glyph = target.createSpan({ cls: 'views-base-icon-glyph', attr: { 'aria-hidden': 'true' } });
	glyph.dataset.signature = signature;
	renderCollectionIcon(glyph, [view.icon, viewTypeIcon(view.type)], app);
}

export class BaseViewIconEditor {
	private picker: IconPickerModal | null = null;
	private readonly nativeOriginals = new Map<HTMLElement, Node[]>();

	constructor(private readonly app: App, private readonly host: BaseViewTabsHost, private readonly changed: () => void) {}

	destroy(): void {
		this.picker?.close(); this.picker = null;
		for (const [element, nodes] of this.nativeOriginals) {
			if (element.querySelector(':scope > .views-base-icon-glyph')) element.replaceChildren(...nodes);
		}
		this.nativeOriginals.clear();
	}

	paintNativeButton(button: HTMLElement | null, model: BaseViewTabModel[]): void {
		for (const element of this.nativeOriginals.keys()) if (!element.isConnected) this.nativeOriginals.delete(element);
		const icon = button?.querySelector<HTMLElement>('.text-button-icon:not(.mod-aux)');
		if (!icon) return;
		const view = model.find(view => view.active) ?? model[0];
		if (!view) return;
		if (!view.customIcon) {
			const original = this.nativeOriginals.get(icon);
			if (original && icon.querySelector(':scope > .views-base-icon-glyph')) icon.replaceChildren(...original);
			this.nativeOriginals.delete(icon); return;
		}
		if (!icon.querySelector(':scope > .views-base-icon-glyph')) this.nativeOriginals.set(icon, Array.from(icon.childNodes));
		paintBaseViewIcon(icon, view, this.app);
	}

	enhanceMenu(items: HTMLElement, model: BaseViewTabModel[]): void {
		for (const row of Array.from(items.querySelectorAll<HTMLElement>('.suggestion-group[data-group="views"] > .bases-toolbar-menu-item'))) {
			const name = row.querySelector('.bases-toolbar-menu-item-name')?.textContent?.trim();
			const view = model.find(view => view.name === name);
			const icon = row.querySelector<HTMLElement>('.bases-toolbar-menu-item-info-icon');
			if (!view || !icon) continue;
			if (view.customIcon) paintBaseViewIcon(icon, view, this.app);
			if (icon.classList.contains('views-base-view-icon-edit')) continue;
			icon.classList.add('views-base-view-icon-edit');
			icon.setAttribute('role', 'button'); icon.tabIndex = 0;
			icon.setAttribute('aria-label', `Change icon for ${view.name}`);
			icon.title = `Change icon for ${view.name}`;
			const open = (event: Event) => {
				event.preventDefault(); event.stopPropagation();
				// Let the native menu dismiss itself, including its event handlers.
				items.ownerDocument.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
				this.open(view);
			};
			icon.addEventListener('click', open, true);
			icon.addEventListener('keydown', event => {
				if (event.key === 'Enter' || event.key === ' ') open(event);
			});
		}
	}

	open(view: BaseViewTabModel): void {
		const file = this.host.getFile();
		const config = findViewConfig(this.host.getViewConfigs(), view);
		if (!file || !config) { new Notice('This view is no longer available. Reopen the Base and try again.'); return; }
		this.picker?.close();
		this.picker = new IconPickerModal(this.app, {
			title: `Icon for ${config.name}`,
			current: normalizeViewIcon(config.get(BASE_VIEW_ICON_KEY)) ?? undefined,
			fallbackIcon: viewTypeIcon(view.type),
			description: 'Applies only to this named view. Saved in the Base file and shared across devices. The view layout stays the same.',
			removeLabel: 'Reset to view default',
			onChoose: async value => {
				// Capture the config object, not its index/name. Renaming and reordering
				// during a picker session cannot redirect a write to another view.
				if (this.host.getFile()?.path !== file.path || !this.host.getViewConfigs().includes(config)) {
					throw new Error('The Base or view changed while the picker was open. Reopen the picker.');
				}
				config.set(BASE_VIEW_ICON_KEY, value);
				this.changed();
			},
		});
		this.picker.open();
	}
}
