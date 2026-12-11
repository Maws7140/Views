import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const { transformSync } = require('esbuild');
const source = readFileSync('src/cms/NativeMetadataEditor.ts', 'utf8').replace(/^import type .*;\r?\n/gm, '');

function mount(): (options: any) => any {
	const module = { exports: {} as any };
	runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code,
		{ module, exports: module.exports, console });
	return module.exports.mountNativeMetadataEditor;
}

test('CMS mounts Obsidian complete MetadataEditor with an intercepted owner', () => {
	let saved: unknown;
	let loaded = 0;
	let unloaded = 0;
	class MetadataEditor {
		containerEl = { id: 'native-properties' };
		owner: any;
		constructor(_app: any, owner: any) { this.owner = owner; }
		load() { loaded++; }
		unload() { unloaded++; }
		synchronize(frontmatter: any) {
			assert.deepEqual(frontmatter, { status: 'Draft', unread: true });
			this.owner.saveFrontmatter({ status: 'Published', unread: true });
		}
	}
	const existing = new MetadataEditor({}, { saveFrontmatter() {} });
	const app = { workspace: { iterateAllLeaves(callback: any) { callback({ view: { metadataEditor: existing } }); } } };
	const handle = mount()({
		app, initialFrontmatter: { status: 'Draft', unread: true }, file: null,
		onSave: (snapshot: unknown) => { saved = snapshot; },
	});
	assert.equal(handle.containerEl.id, 'native-properties');
	assert.equal(loaded, 1);
	assert.deepEqual(saved, { status: 'Published', unread: true });
	handle.dispose();
	assert.equal(unloaded, 1);
});

test('CMS does not substitute a custom imitation when MetadataEditor is unavailable', () => {
	const app = { workspace: { iterateAllLeaves() {}, getLeavesOfType() { return []; } } };
	assert.equal(mount()({ app, initialFrontmatter: {}, file: null, onSave() {} }), null);
});

test('CMS harvests from Obsidian registered file-properties view when no native leaf is open', () => {
	class MetadataEditor {
		containerEl = {};
		constructor(_app: any, _owner: any) {}
		synchronize() {}
	}
	const leaf = { view: {} };
	const app = {
		workspace: { iterateAllLeaves(callback: any) { callback(leaf); }, getLeavesOfType() { return []; } },
		viewRegistry: { getViewCreatorByType(type: string) {
			assert.equal(type, 'file-properties');
			return () => ({ metadataEditor: new MetadataEditor({}, {}) });
		} },
	};
	assert.ok(mount()({ app, initialFrontmatter: {}, file: null, onSave() {} }));
});
