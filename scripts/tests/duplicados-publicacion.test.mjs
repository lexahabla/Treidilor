// Duplicados históricos (clase 1) en la web pública: una ficha marcada con `extra.duplicadoDe=<canónica>` se oculta de los
// listados y su URL resuelve a la canónica (301 en /producto y /checkout); /api/redirect la sigue encontrando. Marcas rotas o
// encadenadas se ignoran (la ficha sigue visible). Sin red ni datos reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-dup-pub-');
const { getCatalogProducts, findCatalogProduct, canonicaDeDuplicado, invalidateCatalogCache } = await import('../../src/lib/catalog.ts');

const ficha = (id, extra) => ({
  id, slug: id, title: `Cable de prueba ${id}`, description: 'Cable de prueba con una descripción suficientemente larga.', price: 9.99, currency: 'EUR',
  image: 'https://example.com/i.jpg', category: 'Electrónica', merchant: 'AliExpress', network: 'aliexpress', sourceId: '100500', inStock: true,
  affiliateUrl: 'https://s.click.aliexpress.com/e/_prueba', ...(extra ? { extra } : {}),
});
const escribir = (lista) => { fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(lista)); invalidateCatalogCache(); };
const ids = () => getCatalogProducts().map((p) => p.id).sort();

test('sin marcas, nada cambia', () => {
  escribir([ficha('a'), ficha('b')]);
  assert.deepEqual(ids(), ['a', 'b']); assert.equal(canonicaDeDuplicado('a'), null);
});

test('la secundaria se oculta de los listados y resuelve a su canónica; /api/redirect la sigue encontrando', () => {
  escribir([ficha('canon'), ficha('sec-1', { duplicadoDe: 'canon' }), ficha('sec-2', { duplicadoDe: 'canon' }), ficha('otra')]);
  assert.deepEqual(ids(), ['canon', 'otra']);
  assert.equal(canonicaDeDuplicado('sec-1'), 'canon'); assert.equal(canonicaDeDuplicado('SEC-2'), 'canon');
  assert.equal(canonicaDeDuplicado('canon'), null); assert.equal(canonicaDeDuplicado('otra'), null); assert.equal(canonicaDeDuplicado(''), null);
  assert.equal(findCatalogProduct('sec-1')?.id, 'sec-1', 'el puente de clics (fallback de products.json) no se rompe');
});

test('marcas inválidas se ignoran: canónica inexistente, cadenas y auto-referencia dejan la ficha visible', () => {
  escribir([ficha('x', { duplicadoDe: 'no-existe' }), ficha('y', { duplicadoDe: 'z' }), ficha('z', { duplicadoDe: 'w' }), ficha('w'), ficha('v', { duplicadoDe: 'v' })]);
  assert.deepEqual(ids(), ['v', 'w', 'x', 'y']);
  assert.equal(canonicaDeDuplicado('x'), null); assert.equal(canonicaDeDuplicado('y'), null, 'sin cadenas: y→z→w no redirige');
  assert.equal(canonicaDeDuplicado('z'), 'w'); assert.equal(canonicaDeDuplicado('v'), null);
});

test('quitar la marca restaura la ficha (no destructivo)', () => {
  escribir([ficha('canon'), ficha('sec', { duplicadoDe: 'canon' })]); assert.deepEqual(ids(), ['canon']);
  escribir([ficha('canon'), ficha('sec')]); assert.deepEqual(ids(), ['canon', 'sec']); assert.equal(canonicaDeDuplicado('sec'), null);
});
