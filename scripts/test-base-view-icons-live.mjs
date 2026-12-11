// Explicit opt-in. Only a disposable .base fixture is changed by this test.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
if (!process.argv.includes('--live')) throw new Error('Pass --live with _Views view-icon verification/Views.base open in Vault on SL.');
const cli = 'C:/Users/Lilly/AppData/Local/Programs/Obsidian/Obsidian.com';
const fixture = '_Views view-icon verification/Views.base';
const diskPath = `C:/Users/Lilly/Vault/${fixture}`;
const original = readFileSync(diskPath, 'utf8');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const leaf = `app.workspace.getLeavesOfType('bases').find(l=>l.getViewState().state?.file===${JSON.stringify(fixture)})`;
const controller = `${leaf}.view.controller`;
const plugin = `app.plugins.plugins['more-bases-views']`;
const root = `${leaf}.view.containerEl`;
function ev(source) {
	const code = `JSON.stringify((()=>{${source}})())`.replace(/[^\x00-\x7f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
	const result = spawnSync(cli, ['vault=Vault', 'eval', `code=eval(atob("${Buffer.from(code).toString('base64')}"))`], { encoding: 'utf8', timeout: 20000 });
	const match = result.stdout?.match(/=> ([\s\S]*)/);
	if (!match && result.status === 0 && !result.stdout?.trim() && !result.stderr?.trim()) return null;
	if (!match) throw new Error(`eval failed (${result.status}): ${result.stdout} ${result.stderr}`);
	return JSON.parse(match[1].trim());
}
async function until(expression) {
	for (let i = 0; i < 35; i++) { if (ev(`return !!(${expression});`)) return; await sleep(120); }
	throw new Error(`Timed out: ${expression}`);
}
function tab(name) { return `Array.from(${root}.querySelectorAll('.views-view-tab')).find(b=>b.getAttribute('aria-label')===${JSON.stringify(name)})`; }
async function openTabPicker(name) {
	ev(`${tab(name)}.querySelector('.views-view-tab-icon').click();return true;`);
	await until(`document.querySelector('.views-icon-picker')`);
}
async function openNativeMenu() {
	ev(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));return true;`);
	ev(`${root}.querySelector('.bases-toolbar-views-menu .text-icon-button').click();return true;`);
	await until(`document.querySelector('.views-base-view-icon-edit')`);
}
function search(value) { ev(`const s=document.querySelector('.views-icon-picker input[type=search]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('input',{bubbles:true}));return true;`); }
function clickText(text) { ev(`Array.from(document.querySelectorAll('.views-icon-picker button')).find(b=>b.textContent===${JSON.stringify(text)}).click();return true;`); }
const originalPrefs = ev(`return ${plugin}.settings.horizontalViewTabsByBase;`);
const results = [];
try {
	ev(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));const l=${leaf};app.workspace.setActiveLeaf(l,{focus:true});l.setViewState({...l.getViewState(),state:{...l.getViewState().state,viewName:'All items'}});return true;`);
	await until(`${controller}.viewName==='All items'`);
	await until(`${tab('Reading queue')}`);
	await openTabPicker('Reading queue'); search('books library');
	clickText('Cancel'); assert.equal(readFileSync(diskPath, 'utf8'), original);
	results.push('tab icon opens shared picker and cancel leaves Base unchanged');

	await openTabPicker('Reading queue'); search('books library');
	ev(`document.querySelector('.views-icon-picker-choice').click();return true;`);
	await until(`!document.querySelector('.views-icon-picker')&&${tab('Reading queue')}?.querySelector('.is-emoji')?.textContent==='📚'`);
	await until(`${controller}.query.views.find(v=>v.name==='Reading queue').get('viewsIcon')==='📚'`);
	assert.equal(ev(`return ${controller}.viewName;`), 'All items');
	assert.equal(ev(`return ${controller}.query.views.find(v=>v.name==='All items').get('viewsIcon')??null;`), null);
	await sleep(1200);
	assert.match(readFileSync(diskPath, 'utf8'), /viewsIcon:.*📚/u);
	assert.match(readFileSync(diskPath, 'utf8'), /name: Reading queue/);
	results.push('emoji saved on the selected named view only, without switching layout or active view');

	ev(`${tab('Reading queue')}.querySelector('.views-view-tab-label').click();return true;`);
	await until(`${controller}.viewName==='Reading queue'`);
	await until(`${root}.querySelector('.bases-toolbar-views-menu .text-button-icon .is-emoji')?.textContent==='📚'`);
	results.push('native selector current-view icon matches the customized tab');

	await openNativeMenu();
	await until(`document.querySelector('.views-base-view-icon-edit[aria-label="Change icon for Reading queue"]')`);
	assert.equal(ev(`return document.querySelector('.views-base-view-icon-edit[aria-label="Change icon for Reading queue"] .is-emoji')?.textContent;`), '📚');
	ev(`document.querySelector('.views-base-view-icon-edit[aria-label="Change icon for Gallery"]').click();return true;`);
	await until(`document.querySelector('.views-icon-picker')`);
	assert.match(ev(`return document.querySelector('.views-icon-picker-current').textContent;`), /Base file/);
	clickText('Icons'); search('camera');
	ev(`document.querySelector('.views-icon-picker-choice').click();return true;`);
	await until(`!document.querySelector('.views-icon-picker')&&!!${tab('Gallery')}?.querySelector('svg')`);
	assert.match(ev(`return ${controller}.query.views.find(v=>v.name==='Gallery').get('viewsIcon');`), /lucide-camera/);
	results.push('native selector edits an inactive view and supports searchable Lucide icons');

	ev(`const tabs=${root}.querySelector('.views-view-tabs');tabs.style.maxWidth='115px';${plugin}.viewTabs.refresh();return true;`);
	await until(`!${root}.querySelector('.views-view-tabs-more').hidden`);
	ev(`${root}.querySelector('.views-view-tabs-more').click();return true;`);
	await until(`document.querySelector('.menu .views-base-overflow-icon svg')`);
	assert.ok(ev(`return Array.from(document.querySelectorAll('.menu-item')).some(e=>e.textContent.includes('Gallery')&&e.querySelector('.views-base-overflow-icon svg'));`));
	ev(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));${root}.querySelector('.views-view-tabs').style.removeProperty('max-width');return true;`);
	results.push('narrow-width overflow menu displays the custom icon, not the type default');

	// Rename/reorder through native configs, exactly as the view menu does.
	ev(`const q=${controller}.query;const v=q.views.find(v=>v.name==='Reading queue');v.name='My reading';q.views=[v,...q.views.filter(x=>x!==v)];q.save();return true;`);
	await until(`${tab('My reading')}?.querySelector('.is-emoji')?.textContent==='📚'`);
	assert.equal(ev(`return ${controller}.query.views[0].get('viewsIcon');`), '📚');
	results.push('view icon stays on its native config after rename and reorder');

	// Keep the native view picker useful when horizontal tabs are disabled.
	ev(`${plugin}.settings.horizontalViewTabsByBase[${JSON.stringify(fixture)}]=false;${plugin}.viewTabs.refresh();return true;`);
	await until(`${root}.querySelector('.views-view-tabs')?.hidden`);
	await openNativeMenu();
	await until(`document.querySelector('.views-base-view-icon-edit[aria-label="Change icon for My reading"]')`);
	ev(`document.querySelector('.views-base-view-icon-edit[aria-label="Change icon for My reading"]').click();return true;`);
	await until(`document.querySelector('.views-icon-picker')`);
	clickText('Reset to view default');
	await until(`!document.querySelector('.views-icon-picker')&&${controller}.query.views.find(v=>v.name==='My reading').get('viewsIcon')==null`);
	results.push('picker works with tabs disabled; reset removes override and restores default');

	// Deleted view cannot redirect a pending icon write to another view.
	await openNativeMenu();
	await until(`document.querySelector('.views-base-view-icon-edit[aria-label="Change icon for Gallery"]')`);
	ev(`document.querySelector('.views-base-view-icon-edit[aria-label="Change icon for Gallery"]').click();return true;`);
	await until(`document.querySelector('.views-icon-picker')`);
	ev(`const q=${controller}.query;q.views=q.views.filter(v=>v.name!=='Gallery');q.save();return true;`);
	search('education'); ev(`document.querySelector('.views-icon-picker-choice').click();return true;`);
	await until(`document.querySelector('.views-icon-picker-error')?.textContent.includes('changed while the picker')`);
	assert.ok(ev(`return !!document.querySelector('.views-icon-picker');`));
	clickText('Cancel');
	results.push('deleted-view stale picker is rejected instead of assigning another view');
	console.log(results.map(result => `PASS ${result}`).join('\n'));
} finally {
	ev(`document.querySelector('.views-icon-picker-footer button:last-child')?.click();${plugin}.settings.horizontalViewTabsByBase=${JSON.stringify(originalPrefs)};${plugin}.viewTabs.refresh();return true;`);
	// Wait for native debounce before restoring this disposable fixture.
	await sleep(1500); writeFileSync(diskPath, original);
}
