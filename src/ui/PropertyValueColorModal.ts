import { App } from 'obsidian';
import { ColorPickerModal, cssColorToHex } from './ColorPickerModal';

export interface PropertyValueColorCallbacks {
	onChoose: (hex: string) => void;
	onReset: () => void;
}

/**
 * "Set color..." on a property value pill. Obsidian's own `Menu` cannot hold a
 * swatch grid, so this is the shared color picker: the active pack's swatches,
 * recent colors, the system color wheel and a hex field, staged until Save,
 * plus Reset for clearing back to automatic.
 */
export class PropertyValueColorModal extends ColorPickerModal {
	constructor(
		app: App,
		displayName: string,
		valueLabel: string,
		swatches: string[],
		currentColor: string | undefined,
		callbacks: PropertyValueColorCallbacks,
	) {
		super(app, {
			title: `Color for "${valueLabel}"`,
			description: `Applies everywhere ${displayName} shows a colored pill.`,
			current: currentColor,
			swatches,
			clearLabel: 'Reset to automatic',
			// Overrides are stored and compared as hex everywhere, so a typed name is converted.
			onSave: value => {
				const hex = cssColorToHex(value);
				return hex ? callbacks.onChoose(hex) : callbacks.onReset();
			},
		});
	}
}
