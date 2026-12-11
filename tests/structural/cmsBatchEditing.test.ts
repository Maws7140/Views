import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(repoRoot, path), 'utf8');

test('CMS has no collection row-color option or row painting plumbing', () => {
	const view = read('src/CmsView.ts');
	const renderer = read('src/cms/CmsRenderer.ts');
	const styles = read('styles.css');
	assert.doesNotMatch(view, /colorViewOptions\('Row colors'\)|resolveCardColor/);
	assert.doesNotMatch(renderer, /row\.color|views-property-color|has-value-color/);
	assert.doesNotMatch(styles, /\.views-cms-row\.has-value-color/);
});

test('CMS row-color removal keeps the shared property pill color system', () => {
	const styles = read('styles.css');
	assert.match(styles, /\.views-property-pill\.has-value-color/);
	assert.match(read('src/CmsView.ts'), /renderPropertyValue\(/);
});

test('the property panel stages until its one native-snapshot preview exit', () => {
	const panel = read('src/cms/CmsPropertyPanel.ts');
	assert.match(panel, /text: 'Preview changes'/);
	assert.match(panel, /preview\.disabled = count === 0/);
	assert.match(panel, /acceptSnapshot\(snapshot\)/);
	assert.equal((panel.match(/this\.deps\.onPlan\(/g) ?? []).length, 1);
	assert.doesNotMatch(panel, /fileManager|applyChangePlan|writeProperties|processFrontMatter/);
});

test('the property panel mounts Obsidian full MetadataEditor without surrendering the preview boundary', () => {
	const panel = read('src/cms/CmsPropertyPanel.ts');
	const adapter = read('src/cms/NativeMetadataEditor.ts');
	assert.match(panel, /mountNativeMetadataEditor/);
	assert.match(adapter, /metadataEditor/);
	assert.match(adapter, /new Constructor\(options\.app, owner\)/);
	assert.match(adapter, /saveFrontmatter: \(frontmatter\) => options\.onSave\(frontmatter\)/);
	assert.doesNotMatch(adapter, /processFrontMatter|\.vault\./);
	assert.equal((panel.match(/this\.deps\.onPlan\(/g) ?? []).length, 1);
});
