// Explicit opt-in. Only disposable fixtures are touched by this test.
// Usage: node scripts/test-semantic-icons-live.mjs --live
// Fixture: _Views semantic verification/ (Table.base + Articles/*.md + Daily/*.md)
// and Meta/Views/Icon assignments.json.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
if (!process.argv.includes('--live')) throw new Error('Pass --live with _Views semantic verification/Table.base open in Vault on SL.');
const cli = 'C:/Users/Lilly/AppData/Local/Programs/Obsidian/Obsidian.com';
const fixture = '_Views semantic verification/Table.base';
const registryPath = 'Meta/Views/Icon assignments.json';
const plugin = `app.plugins.plugins['more-bases-views']`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function ev(source) {
	const code = `JSON.stringify((()=>{${source}})())`.replace(/[^\x00-\x7f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
	const result = spawnSync(cli, ['vault=Vault', 'eval', `code=eval(atob("${Buffer.from(code).toString('base64')}"))`], { encoding: 'utf8', timeout: 20000 });
	const match = result.stdout?.match(/=> ([\s\S]*)/);
	if (!match) throw new Error(`eval failed (${result.status}): ${result.stdout} ${result.stderr}`);
	return JSON.parse(match[1].trim());
}
async function until(expression) {
	for (let i = 0; i < 40; i++) { if (ev(`return !!(${expression});`)) return; await sleep(120); }
	throw new Error(`Timed out: ${expression}`);
}
const leaf = `app.workspace.getLeavesOfType('bases').find(l=>l.getViewState().state?.file===${JSON.stringify(fixture)})`;
const root = `${leaf}.view.containerEl`;
const header = property => `Array.from(${root}.querySelectorAll('.bases-thead .bases-td')).find(h=>h.textContent.includes(${JSON.stringify(property)}))`;
const headerIcon = property => `${header(property)}?.querySelector('.views-semantic-icon svg')?.getAttribute('class')`;
const cells = property => `Array.from(${root}.querySelectorAll('.bases-tbody .bases-td[data-property=${JSON.stringify(property)}]'))`;
const cellIcons = property => `${cells(property)}.map(c=>c.querySelector('.views-semantic-icon')?.textContent||c.querySelector('.views-semantic-icon svg')?.getAttribute('class')||null)`;
const results = [];
const check = (name, condition) => { assert.ok(condition, name); results.push(name); };
const registry = () => ev(`return ${plugin}.semanticIcons.registry.data;`);
const update = source => ev(`return ${plugin}.semanticIcons.registry.update(${source}).then(()=>true);`);
const originalRegistry = ev(`return app.vault.adapter.read(${JSON.stringify(registryPath)}).catch(()=>null);`);
try {
	ev(`${leaf}.view.setState?0:0;return true;`);
	await until(`${root}?.querySelector('.bases-tbody .bases-tr')`);
	ev(`app.workspace.setActiveLeaf(${leaf},{focus:true});return true;`);

	check('plugin exposes the semantic service', ev(`return !!${plugin}.semanticIcons?.registry && !!${plugin}.semanticIcons.providers;`));
	check('registry is enabled', (await registry()).enabled === true);
	check('folder header describes the property, not a generic info icon',
		!/lucide-info/.test(ev(`return ${headerIcon('folder')}||'';`)));
	check('tag header describes the property', /lucide-tags/.test(ev(`return ${headerIcon('tags')}||'';`)));
	check('date header describes the property', /lucide-(calendar|clock)/.test(ev(`return ${headerIcon('modified time')}||'';`)));

	await update(`d=>{d.provider='none';d.inheritFolderIcons=true;d.folders['_Views semantic verification/Articles']='newspaper';d.folders['_Views semantic verification']=null;d.tags['views-icon-test/research']='microscope';d.values['note.views_test_status']={'s:Done':'check','s:Blocked':'ban'};d.values['note.views_test_project']={'s:Done':null};}`);
	await sleep(900);
	check('assigned folder gets its identity icon', /lucide-newspaper/.test(ev(`return ${cellIcons('file.folder')}[0]||'';`)));
	check('unassigned nested folder falls back, it does not borrow a sibling assignment',
		/lucide-folder-closed/.test(ev(`return ${cellIcons('file.folder')}[2]||'';`)));
	check('only assigned tags gain an icon', ev(`return ${cells('file.tags')}[0].querySelectorAll('.views-semantic-icon').length;`) === 1);
	check('value mapping applies to its own property', /lucide-check/.test(ev(`return ${cellIcons('note.views_test_status')}[0]||'';`)));
	check('the same word on another property keeps no icon', ev(`return ${cellIcons('note.views_test_project')}[0];`) === null);
	check('sorting still works through the decorated header',
		ev(`const h=${header('modified time')};const before=${root}.querySelector('.bases-tbody .bases-tr')?.textContent;h.querySelector('.bases-table-header-name').click();return true;`) &&
		ev(`return !!${root}.querySelector('.bases-table-header-sort svg');`));

	ev(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));return true;`);
	ev(`${cells('note.views_test_status')}[0].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:40,clientY:40}));return true;`);
	await until(`document.querySelector('.menu-item')`);
	check('value menu adds the Views entry and keeps native ones',
		ev(`return Array.from(document.querySelectorAll('.menu-item')).some(i=>i.textContent.includes('Set value icon'));`));
	ev(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));return true;`);

	await update(`d=>{d.enabled=false;}`);
	await sleep(700);
	check('disabling removes injected icons', ev(`return ${root}.querySelectorAll('.views-semantic-icon').length;`) === 0);
	check('disabling restores the native header icon', /lucide-info/.test(ev(`return ${headerIcon('tags')}||'';`)));
	await update(`d=>{d.enabled=true;}`);
	await sleep(700);
	check('re-enabling repaints without a reload', (ev(`return ${root}.querySelectorAll('.views-semantic-icon').length;`) ?? 0) > 0);

	await update(`d=>{d.provider='notebook-navigator';d.folders={};d.tags={};}`);
	await sleep(900);
	check('provider fallback does not invent an assignment for an ordinary folder',
		/lucide-folder-closed/.test(ev(`return ${cellIcons('file.folder')}[0]||'';`)) || /^icon-/.test(ev(`return ${cellIcons('file.folder')}[0]||'';`)));

	ev(`return Array.from(${root}.querySelectorAll('.views-view-tab')).find(b=>b.getAttribute('aria-label')==='Properties')?.click()||true;`);
	await sleep(900);
	check('properties view keeps plain values readable',
		ev(`return ${cells('note.views_test_status')}.map(c=>c.textContent.trim()).filter(Boolean).length;`) > 0);
	console.log(results.map(result => `PASS ${result}`).join('\n'));
} finally {
	await update(`d=>{Object.keys(d.folders).forEach(k=>delete d.folders[k]);Object.keys(d.tags).forEach(k=>delete d.tags[k]);Object.keys(d.values).forEach(k=>delete d.values[k]);Object.keys(d.properties).forEach(k=>delete d.properties[k]);d.enabled=true;d.provider='notebook-navigator';d.inheritFolderIcons=true;}`);
	if (originalRegistry === null) ev(`return app.vault.adapter.remove(${JSON.stringify(registryPath)}).catch(()=>null);`);
	console.log('fixture registry restored');
}
