import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const bundle = await build({ entryPoints: ['tests/browser/cmsPropertyPanelFixture.ts'], bundle: true, write: false, format: 'iife', alias: { obsidian: resolve('tests/browser/obsidianMock.ts') } });
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
try {
	const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
	await page.setContent(`<style>:root{--size-4-4:16px;--size-4-3:12px;--size-4-2:8px;--size-2-3:6px;--size-2-2:4px;--size-2-1:2px;--radius-s:4px;--background-primary:#202126;--background-secondary:#292b31;--background-modifier-border:#444;--text-muted:#aaa;--text-normal:#eee}*{box-sizing:border-box}body{margin:0;font:15px system-ui;background:#202126;color:#eee}.mock-modal{width:min(520px,calc(100vw - 24px));margin:20px auto}.modal-content{position:relative}${readFileSync('styles.css', 'utf8')}</style>`);
	await page.addScriptTag({ content: bundle.outputFiles[0].text });
	for (const width of [900, 390]) {
		await page.setViewportSize({ width, height: 700 });
		const geometry = await page.evaluate(() => ({
			pageWidth: document.documentElement.scrollWidth, viewport: innerWidth,
			sections: document.querySelectorAll('.views-cms-panel-section').length,
			editors: document.querySelectorAll('.views-cms-panel-native-value input').length,
			legacyActionRows: document.querySelectorAll('.views-cms-panel-section > .views-cms-panel-action-row').length,
			footer: document.querySelector('.views-cms-panel-drafts')?.textContent,
		}));
		assert.equal(geometry.sections, 2);
		assert.equal(geometry.editors, 2);
		assert.equal(geometry.legacyActionRows, 0);
		assert.ok(geometry.footer?.includes('Staged changes (0)'));
		assert.ok(geometry.pageWidth <= geometry.viewport, JSON.stringify(geometry));
	}
	mkdirSync('_scratch', { recursive: true });
	await page.locator('.mock-modal').screenshot({ path: '_scratch/cms-property-panel-mobile.png' });
	console.log('CMS property panel: native editors, simplified actions, sticky staging footer and mobile width passed.');
} finally { await browser.close(); }
