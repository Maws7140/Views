import { migrateBaseFileContent } from '../logic/viewTypeMigration';

/**
 * The minimum shape this migration needs from a vault file. Deliberately
 * structural rather than importing Obsidian's `TFile`: Obsidian's real
 * `TFile` satisfies this, and a fake satisfies it too without either side
 * needing a value import of 'obsidian', which keeps this module runnable
 * under `node --test`.
 */
export interface MigratableFile {
	path: string;
	extension: string;
}

/** The minimum shape this migration needs from a vault. */
export interface MigrationVault {
	getFiles(): MigratableFile[];
	read(file: MigratableFile): Promise<string>;
	modify(file: MigratableFile, content: string): Promise<void>;
}

export interface ViewTypeMigrationSummary {
	migrated: number;
	skipped: number;
	unchanged: number;
}

/**
 * The one-time sweep that rewrites legacy `more-bases-*` (and
 * `bases-timeline-view`) view type ids in every .base file to their `views-*`
 * replacement. Callers are expected to run this once, guarded by a settings
 * flag, since it re-scans every .base file in the vault.
 *
 * Never writes a file it could not read, and never writes anything that is
 * not a real string it just read: an unreadable, empty, or otherwise
 * unexpected file is counted as skipped and left exactly as it was, on the
 * theory that a write following a bad read is how data gets lost.
 */
export async function runViewTypeMigration(
	vault: MigrationVault,
	notify: (message: string) => void,
	log: (message: string, ...rest: unknown[]) => void = console.log,
): Promise<ViewTypeMigrationSummary> {
	const summary: ViewTypeMigrationSummary = { migrated: 0, skipped: 0, unchanged: 0 };
	const baseFiles = vault.getFiles().filter((file) => file.extension === 'base');

	for (const file of baseFiles) {
		let original: string;
		try {
			original = await vault.read(file);
		} catch (error) {
			summary.skipped += 1;
			log(`[Views] Could not read ${file.path} during the view-type migration, skipping.`, error);
			continue;
		}
		if (typeof original !== 'string' || original.length === 0) {
			summary.skipped += 1;
			continue;
		}

		const { content, changed } = migrateBaseFileContent(original);
		if (!changed) {
			summary.unchanged += 1;
			continue;
		}

		try {
			await vault.modify(file, content);
			summary.migrated += 1;
		} catch (error) {
			summary.skipped += 1;
			log(`[Views] Could not write ${file.path} during the view-type migration, skipping.`, error);
		}
	}

	log(
		`[Views] View-type migration finished. Migrated ${summary.migrated}, `
		+ `skipped ${summary.skipped}, unchanged ${summary.unchanged}.`,
	);

	if (summary.migrated > 0 || summary.skipped > 0) {
		const parts = [`Views: updated ${summary.migrated} base file${summary.migrated === 1 ? '' : 's'} to the new view ids.`];
		if (summary.skipped > 0) {
			parts.push(`${summary.skipped} base file${summary.skipped === 1 ? '' : 's'} could not be checked and were left as is.`);
		}
		notify(parts.join(' '));
	}

	return summary;
}
