import { App, BasesEntry, BasesPropertyId, TFile } from 'obsidian';
import { writeProperty } from './writeProperty';

/**
 * A thin wrapper over the shared `writeProperty`, kept as its own export so
 * `PropertyValueRenderer`'s call sites (which only ever have a boolean and an
 * entry, not a live file) do not each have to re-resolve one and re-derive
 * the "only note properties" check themselves.
 */
export async function writeBooleanProperty(
	app: App,
	entry: BasesEntry,
	property: BasesPropertyId,
	checked: boolean,
): Promise<void> {
	if (!property.startsWith('note.')) throw new Error('Only note properties can be edited.');
	const file = app.vault.getAbstractFileByPath(entry.file.path);
	if (!(file instanceof TFile)) throw new Error('The note is no longer available.');
	const propertyName = property.slice('note.'.length);
	if (!propertyName) throw new Error('The property name is empty.');
	await writeProperty(app, file, property, checked);
}
