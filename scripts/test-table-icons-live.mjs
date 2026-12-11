// Explicit opt-in live Obsidian smoke test. Only the disposable fixture note is edited.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

if (!process.argv.includes('--live')) throw new Error('Pass --live with the disposable _Views icon verification/Table.base open in Vault on SL.');
const cli = 'C:/Users/Lilly/AppData/Local/Programs/Obsidian/Obsidian.com';
const sample = 'C:/Users/Lilly/Vault/_Views icon verification/Sample.md';
const initial = readFileSync(sample, 'utf8');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function evaluate(source) {
	const code = `JSON.stringify((()=>{${source}})())`.replace(/[^\x00-\x7f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
	const arg = `code=eval(atob("${Buffer.from(code).toString('base64')}"))`;
	const result = spawnSync(cli, ['vault=Vault', 'eval', arg], { encoding: 'utf8', timeout: 20000 });
	const match = result.stdout?.match(/=> ([\s\S]*)/);
	// Some Obsidian modal/focus transitions complete the action but close the
	// CLI response before printing a value. Verify the next postcondition.
	if (!match && result.status === 0 && !result.stdout?.trim() && !result.stderr?.trim()) return null;
	if (!match) throw new Error(`CLI eval failed (${result.status}): ${result.stdout} ${result.stderr}`);
	return JSON.parse(match[1].trim());
}
async function until(source) {
	for (let i = 0; i < 30; i++) { if (evaluate(`return !!(${source});`)) return; await sleep(150); }
	throw new Error(`Timed out: ${source}`);
}
const fileExpr = 'app.vault.getAbstractFileByPath("_Views icon verification/Sample.md")';
const pluginExpr = 'app.plugins.plugins["more-bases-views"]';
const iconSelector = '.views-table-note-icon[data-file="_Views icon verification/Sample.md"]';
const open = async () => {
	evaluate(`document.querySelector(${JSON.stringify(iconSelector)}).click();return true;`);
	await until(`!!document.querySelector('.views-icon-picker')`);
};
const chooseButton = name => evaluate(`Array.from(document.querySelectorAll('.views-icon-picker button')).find(b=>b.textContent===${JSON.stringify(name)}).click();return true;`);
const search = value => evaluate(`const s=document.querySelector('.views-icon-picker input[type=search]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('input',{bubbles:true}));return true;`);
const results = [];
const originalSettings = evaluate(`return ${pluginExpr}.settings.tableIcons;`);
try {
	assert.ok(evaluate(`return app.workspace.getActiveFile()?.path==='_Views icon verification/Table.base';`));
	assert.ok(evaluate(`return !!document.querySelector(${JSON.stringify(iconSelector)}+' svg.lucide-calendar');`));
	const originalLinks = evaluate(`return Array.from(document.querySelectorAll('.bases-tbody .internal-link')).map(l=>[l.dataset.href,l.textContent]);`);
	await open();
	assert.equal(evaluate(`return document.querySelectorAll('.views-icon-picker-choice').length;`), 120);
	assert.ok(evaluate(`const g=document.querySelector('.views-icon-picker-grid');return g.scrollHeight>g.clientHeight;`));
	chooseButton('Show more');
	assert.equal(evaluate(`return document.querySelectorAll('.views-icon-picker-choice').length;`), 240);
	search('education');
	assert.equal(evaluate(`return document.querySelectorAll('.views-icon-picker-choice').length;`), 1);
	assert.equal(evaluate(`return document.querySelector('.views-icon-picker-choice span').textContent;`), '🎓');
	chooseButton('Cancel');
	assert.equal(readFileSync(sample, 'utf8'), initial);
	results.push('picker opens from real table icon; bounded scrolling grid, show more, synonym search, cancel without writes');

	await open(); search('education');
	evaluate(`document.querySelector('.views-icon-picker-choice').click();return true;`);
	await until(`!document.querySelector('.views-icon-picker')&&document.querySelector(${JSON.stringify(iconSelector)})?.textContent==='🎓'`);
	assert.match(readFileSync(sample, 'utf8'), /icon:.*🎓/u);
	results.push('emoji choice persisted in YAML and repainted every visible native table copy');
	assert.ok(evaluate(`return Array.from(document.querySelectorAll(${JSON.stringify(iconSelector)})).every(e=>e.textContent==='🎓');`));

	await open(); chooseButton('Icons'); search('book open');
	assert.ok(evaluate(`return document.querySelectorAll('.views-icon-picker-choice').length>0;`));
	evaluate(`document.querySelector('.views-icon-picker-choice').click();return true;`);
	await until(`!document.querySelector('.views-icon-picker')&&!!document.querySelector(${JSON.stringify(iconSelector)}+' svg')`);
	assert.match(readFileSync(sample, 'utf8'), /icon:.*lucide-book-open/);
	results.push('searchable installed Lucide icons save and render');

	await open();
	evaluate(`const input=document.querySelector('.views-icon-picker-custom input');input.value='definitely-not-an-icon';return true;`);
	chooseButton('Use custom');
	assert.ok(evaluate(`return !!document.querySelector('.views-icon-picker-error').textContent;`));
	assert.ok(evaluate(`return !!document.querySelector('.views-icon-picker');`));
	chooseButton('Remove icon');
	await until(`!document.querySelector('.views-icon-picker')&&!!document.querySelector(${JSON.stringify(iconSelector)}+' svg.lucide-file-text')`);
	assert.doesNotMatch(readFileSync(sample, 'utf8'), /icon:/);
	results.push('invalid custom value rejected; remove deletes YAML override and restores fallback');

	// Installed folder rules use the same nearest-ancestor chain as Collection.
	evaluate(`Object.assign(${pluginExpr}.settings.tableIcons,{folderSource:'rules',folderRules:['/=lucide-star'],inheritFolders:true});${pluginExpr}.tableIcons.refresh();return true;`);
	await until(`!!document.querySelector(${JSON.stringify(iconSelector)}+' svg.lucide-star')`);
	evaluate(`${pluginExpr}.settings.tableIcons.inheritFolders=false;${pluginExpr}.tableIcons.refresh();return true;`);
	await until(`!!document.querySelector(${JSON.stringify(iconSelector)}+' svg.lucide-file-text')`);
	evaluate(`Object.assign(${pluginExpr}.settings.tableIcons,{folderSource:'none',folderRules:[],inheritFolders:true});${pluginExpr}.tableIcons.refresh();return true;`);
	results.push('shared folder rule inheritance and non-inherited fallback work in native tables');

	await open();
	evaluate(`window.__iconSmokeWriter=app.fileManager.processFrontMatter;app.fileManager.processFrontMatter=function(file,...args){if(file.path==='_Views icon verification/Sample.md')return Promise.reject(new Error('Simulated icon save failure'));return window.__iconSmokeWriter.call(this,file,...args)};return true;`);
	search('education'); evaluate(`document.querySelector('.views-icon-picker-choice').click();return true;`);
	await until(`document.querySelector('.views-icon-picker-error')?.textContent.includes('Simulated icon save failure')`);
	assert.ok(evaluate(`return !document.querySelector('.views-icon-picker input').disabled;`));
	assert.ok(evaluate(`return Array.from(document.querySelectorAll('.views-icon-picker button')).find(b=>b.textContent==='Remove icon').disabled;`));
	evaluate(`app.fileManager.processFrontMatter=window.__iconSmokeWriter;delete window.__iconSmokeWriter;return true;`);
	chooseButton('Cancel');
	results.push('save failures keep the picker open, show the error and restore prior control states');

	evaluate(`${pluginExpr}.settings.tableIcons.enabled=false;${pluginExpr}.tableIcons.refresh();return true;`);
	await until(`!document.querySelector('.views-table-note-icon')`);
	assert.deepEqual(evaluate(`return Array.from(document.querySelectorAll('.bases-tbody .internal-link')).map(l=>[l.dataset.href,l.textContent]);`), originalLinks);
	evaluate(`${pluginExpr}.settings.tableIcons.enabled=true;${pluginExpr}.tableIcons.refresh();return true;`);
	await until(`!!document.querySelector(${JSON.stringify(iconSelector)})`);
	results.push('disable/re-enable removes decorations while preserving original links and text');

	// Recycle a real row link, as virtualized tables do, without changing the note.
	evaluate(`const b=document.querySelector(${JSON.stringify(iconSelector)});window.__iconSmokeLink=b.nextElementSibling;window.__iconSmokeHref=window.__iconSmokeLink.dataset.href;window.__iconSmokeLink.dataset.href='_Views icon verification/Table.base';return true;`);
	await until(`!window.__iconSmokeLink.previousElementSibling?.matches('.views-table-note-icon')`);
	evaluate(`window.__iconSmokeLink.dataset.href=window.__iconSmokeHref;return true;`);
	await until(`window.__iconSmokeLink.previousElementSibling?.matches('.views-table-note-icon')`);
	results.push('recycled table links lose stale icons and redecorate when reassigned');

	const stable = evaluate(`return document.querySelectorAll('.views-table-note-icon').length;`);
	await sleep(1000);
	assert.equal(evaluate(`return document.querySelectorAll('.views-table-note-icon').length;`), stable);
	results.push('idle DOM remains stable without duplicate icon insertion');
	// A custom property writes only that property, not the default icon field.
	evaluate(`${pluginExpr}.settings.tableIcons.property='Symbol';${pluginExpr}.tableIcons.refresh();return true;`);
	await open(); search('rocket');
	evaluate(`document.querySelector('.views-icon-picker-choice').click();return true;`);
	await until(`!document.querySelector('.views-icon-picker')&&document.querySelector(${JSON.stringify(iconSelector)})?.textContent==='🚀'`);
	assert.match(readFileSync(sample, 'utf8'), /Symbol:.*🚀/u);
	assert.doesNotMatch(readFileSync(sample, 'utf8'), /icon:/);
	results.push('custom note icon property saves and repaints without writing default icon field');
	console.log(results.map(result => `PASS ${result}`).join('\n'));
} finally {
	writeFileSync(sample, initial);
	evaluate(`if(window.__iconSmokeWriter){app.fileManager.processFrontMatter=window.__iconSmokeWriter;delete window.__iconSmokeWriter;}document.querySelector('.views-icon-picker-footer button:last-child')?.click();${pluginExpr}.settings.tableIcons=${JSON.stringify(originalSettings)};${pluginExpr}.tableIcons.refresh();delete window.__iconSmokeLink;delete window.__iconSmokeHref;return true;`);
}
