import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';

/**
 * Collection builds its own appearance config instead of calling
 * readAppearanceConfig, and once shipped without reading the icon color
 * option at all: every card painted a bare icon even though the view offered
 * the setting. The field is required on the type, but a default of `null`
 * would still type-check, so this pins the actual read and the re-render key.
 */
const here = dirname(fileURLToPath(import.meta.url));
const source = (path: string) => readFileSync(join(here, '..', '..', path), 'utf8');

test('Collection reads the icon color property from the view options', () => {
	assert.match(source('src/CollectionView.ts'), /iconColorProperty:\s*this\.config\.getAsPropertyId\('iconColorProperty'\)/);
});

test('Collection re-renders when the icon color value changes', () => {
	assert.match(source('src/CollectionView.ts'), /config\.iconProperty,\s*config\.iconColorProperty\]/);
});

test('Search row cache invalidates when the icon color property changes', () => {
	assert.match(source('src/SearchView.ts'), /this\.config\.get\('iconColorProperty'\)/);
});
