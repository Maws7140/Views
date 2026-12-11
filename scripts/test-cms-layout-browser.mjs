import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const bundle = await build({ entryPoints: ['tests/browser/cmsLayoutFixture.ts'], bundle: true, write: false, format: 'iife', alias: { obsidian: resolve('tests/browser/obsidianMock.ts') } });
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
try {
	const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
	await page.setContent(`<style>:root{--size-4-4:16px;--size-4-2:8px;--size-2-3:6px;--size-2-1:2px;--font-ui-smaller:13px;--background-primary:#202126;--text-muted:#aaa;--text-normal:#eee}body{margin:0;font:15px system-ui;background:#202126;color:#eee}#app{display:flex;width:100%;height:600px;min-width:0} ${readFileSync('styles.css', 'utf8')}</style><main id="app"></main>`);
	await page.addScriptTag({ content: bundle.outputFiles[0].text });
	// Native Obsidian checkbox styling is more specific than a lone row class.
	await page.addStyleTag({ content: 'input[type="checkbox"] { margin-inline-end: 6px; }' });
	assert.equal(await page.locator('.views-cms-row-checkbox').first().evaluate(el => getComputedStyle(el).marginRight), '0px');
	const toggle = page.locator('.views-cms-prop.is-boolean .views-property-toggle').first();
	assert.deepEqual(await toggle.evaluate(el => ({ width: getComputedStyle(el).width, height: getComputedStyle(el).height, hidden: el.getAttribute('aria-hidden') })), { width: '30px', height: '16px', hidden: 'true' });
	assert.equal(await page.locator('.views-cms-prop.is-boolean input').first().isChecked(), true);
	const geometry = () => page.evaluate(() => {
		const results = document.querySelector('.views-cms-results');
		const header = document.querySelector('.views-cms-header');
		const row = document.querySelector('.views-cms-row');
		return { header: [...header.children].map(e => e.getBoundingClientRect().x), row: [...row.children].map(e => e.getBoundingClientRect().x), contain: getComputedStyle(row).contain, minWidth: getComputedStyle(row).minWidth, overflow: getComputedStyle(row).overflow, scrollWidth: results.scrollWidth, clientWidth: results.clientWidth, pageWidth: document.documentElement.scrollWidth, viewport: innerWidth };
	});
	for (const viewport of [900, 390]) {
		await page.setViewportSize({ width: viewport, height: 700 });
		for (const width of [60, 420, 160]) {
			await page.evaluate(width => cmsLayout.width(width), width);
			await page.waitForTimeout(60);
			const g = await geometry();
			g.header.forEach((x, i) => assert.ok(Math.abs(x - g.row[i]) < 1, `Header/row column ${i} alignment: ${JSON.stringify(g)}`));
			assert.equal(g.minWidth, '0px');
			assert.equal(g.contain, 'none', 'Subgrid must not introduce layout/paint containment');
			assert.equal(g.overflow, 'visible', 'Clip cells, not shared rows');
			assert.ok(g.pageWidth <= g.viewport, 'Horizontal overflow belongs to results, not page');
		}
	}
	await page.locator('.views-cms-results').evaluate(el => { el.scrollLeft = el.scrollWidth; el.scrollTop = 180; });
	await page.waitForTimeout(60);
	const scrolled = await geometry();
	scrolled.header.forEach((x, i) => assert.ok(Math.abs(x - scrolled.row[i]) < 1));
	assert.ok(await page.locator('.views-cms-results').evaluate(el => el.scrollLeft > 0));
	mkdirSync('_scratch', { recursive: true });
	await page.screenshot({ path: '_scratch/cms-layout-mobile.png' });
	console.log('CMS production renderer: column alignment, resizing, cell clipping, mobile overflow and horizontal scrolling passed.');
} finally { await browser.close(); }
