import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const searchView = readFileSync('src/SearchView.ts', 'utf8');
const searchRenderer = readFileSync('src/search/SearchRenderer.ts', 'utf8');
const cmsView = readFileSync('src/CmsView.ts', 'utf8');
const cmsRenderer = readFileSync('src/cms/CmsRenderer.ts', 'utf8');

test('Search and CMS pagination require an explicit enabled toggle', () => {
	assert.match(searchView, /const paginate = this\.config\.get\('paginate'\) === true;/);
	assert.match(cmsView, /const paginate = this\.config\.get\('paginate'\) === true;/);
	assert.doesNotMatch(searchView, /autoPaginated|LARGE_RESULT_THRESHOLD/);
	assert.doesNotMatch(cmsView, /autoPaginated|LARGE_RESULT_THRESHOLD/);
	assert.doesNotMatch(searchRenderer, /Paginated automatically|autoPaginated/);
	assert.doesNotMatch(cmsRenderer, /Paginated automatically|autoPaginated/);
});
