// Catálogo unificado, común a todas las redes: filtros, tienda de cada producto, reputación del vendedor y gasto en servicios de pago.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-catalogo-filtros-');
const F = await import('../../src/utils/aliCatalogFilters.ts');
const { detectNetworkId, tiendaGuardada } = await import('../../src/lib/productNetwork.ts');
const { faltaConfirmarGasto, faltaConfirmarGastoEnFichas } = await import('../../src/lib/gastoAmazon.ts');
const { canonicalToUnified } = await import('../../src/lib/networks/connectors/base.ts');

const p = (network, externalId, title, extra = {}) => ({ network, externalId, title, description: '', price: 20, rating: 0, reviewCount: 0, category: '', imageUrl: '', affiliateUrl: 'https://x.test/', extra: {}, ...extra });
const ids = (l) => l.map(F.claveProducto);

test('el mismo id externo en dos redes son dos productos', () => {
  const l = [p('ebay', '1', 'a'), p('aliexpress', '1', 'b')];
  assert.deepEqual(ids(F.filterAliCatalog(l, {}, { estadoIndex: new Map([['ebay:1', 'DISCARDED']]) })), ['aliexpress:1']);
});

test('texto: por palabras, sin acentos y en cualquier orden', () => {
  const l = [p('ebay', '1', 'Cafetera eléctrica de cápsulas'), p('ebay', '2', 'Hervidor')];
  assert.deepEqual(ids(F.filterAliCatalog(l, { q: 'capsulas CAFETERA' })), ['ebay:1']);
});

test('lo que devuelve la API sale primero y no se vuelve a filtrar por el texto; al cambiar el texto, sí', () => {
  const l = [p('aliexpress', '1', 'auriculares viejos'), p('amazon', 'B0SIM00001', 'Cascos inalámbricos')];
  const busqueda = { claves: new Set(['amazon:B0SIM00001']), q: 'auriculares' };
  assert.deepEqual(ids(F.filterAliCatalog(l, { q: 'auriculares' }, { busqueda })), ['amazon:B0SIM00001', 'aliexpress:1']);
  assert.deepEqual(ids(F.filterAliCatalog(l, { q: 'viejos' }, { busqueda })), ['aliexpress:1']);
  assert.deepEqual(ids(F.filterAliCatalog(l, { q: 'auriculares', priceMax: 10 }, { busqueda })), [], 'los demás filtros se siguen aplicando');
});

test('precio desconocido no es precio 0', () => {
  const l = [p('amazon', 'A', 'x', { price: 0 }), p('amazon', 'B', 'y', { price: 15 })];
  assert.equal(F.knownPrice(l[0]), null);
  assert.deepEqual(ids(F.filterAliCatalog(l, { priceMax: 20 })), ['amazon:B']);
});

test('avisa cuando un filtro deja fuera a una red entera porque no da ese dato', () => {
  const l = [p('amazon', 'A', 'x'), p('aliexpress', '1', 'y', { rating: 4.8 })];
  assert.deepEqual(F.datosAusentes(l, { ratingMin: 4 }), [{ filtro: 'valoración', red: 'amazon', total: 1 }]);
  assert.deepEqual(F.datosAusentes(l, {}), []);
});

test('tienda: cada producto lleva la suya y lo desconocido no se llama amazon', () => {
  assert.equal(tiendaGuardada(detectNetworkId({ merchant: 'eBay', affiliateUrl: 'https://www.ebay.es/itm/1' })), 'ebay');
  assert.equal(tiendaGuardada(detectNetworkId({ merchant: 'Amazon', affiliateUrl: 'https://www.amazon.es/dp/B01EXDG2MO' })), 'amazon');
  assert.equal(tiendaGuardada('AliExpress'), 'aliexpress');
  for (const v of [undefined, null, '', '<script>', 'a b', 'x'.repeat(40)]) assert.equal(tiendaGuardada(v), '');
});

test('la caché antigua de eBay guardaba la nota del vendedor como valoración del producto: se separa al leer', () => {
  const u = canonicalToUnified({ network: 'ebay', externalId: '1', title: 't', price: 1, currency: 'EUR', affiliateUrl: 'https://www.ebay.es/itm/1', extraImages: [], rating: 4.96, reviewCount: 1200, extra: { 'Valoración de': 'vendedor' } });
  assert.ok(!u.rating && !u.reviewCount);
  assert.equal(u.extra['Valoraciones del vendedor'], 1200);
});

test('gasto al actualizar precios: sólo pregunta si hay fichas de Amazon', () => {
  const r = new Request('http://localhost/x');
  assert.equal(faltaConfirmarGastoEnFichas(r, [{ merchant: 'eBay', affiliateUrl: 'https://www.ebay.es/itm/1' }]), null);
  assert.equal(faltaConfirmarGastoEnFichas(r, [{ merchant: 'Amazon', affiliateUrl: 'https://www.amazon.es/dp/B01EXDG2MO' }]).status, 409);
});

test('conectadas: Awin sin ningún dato no cuenta como conectada', async () => {
  for (const k of Object.keys(process.env)) if (/^AWIN_/.test(k)) delete process.env[k];
  const { getConnectedNetworkIds } = await import('../../src/lib/networks/credentials.ts');
  assert.equal(getConnectedNetworkIds().includes('awin'), false);
  process.env.AWIN_FEED_URL = 'https://feed.example.test/x';
  assert.equal(getConnectedNetworkIds().includes('awin'), true);
  delete process.env.AWIN_FEED_URL;
});

test('gasto: sin confirmar, 409; confirmado, sigue', async () => {
  const r = faltaConfirmarGasto(new Request('http://localhost/x'), 'ScraperAPI');
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'gasto_sin_confirmar');
  assert.equal(faltaConfirmarGasto(new Request('http://localhost/x', { headers: { 'x-confirmar-gasto': 'si' } }), 'ScraperAPI'), null);
});
