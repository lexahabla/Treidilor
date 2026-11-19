// Agente 04 · pendiente C4 («redes no identificadas», `claveRed` = `~`) — el feed `automation-catalog/1` entregaba SOLO la red explícita, mientras la web (`detectNetworkId`) la
// deduce de crossMerchant, dominio del enlace, ASIN y alias del comercio. Ahora el feed rellena `network` con la red deducida SOLO cuando falta la explícita (sin campos nuevos).
// Pruebas locales y puras: sin red, sin disco real, sin datos de producción.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CAMPOS_CONTRATO } from '../../automation/lib/calidadCatalogo.mjs';

const C = await import('../../src/lib/automationCatalog.ts');
const base = (over = {}) => ({ id: 'p1', title: 'Producto', price: 10, merchant: 'Tienda', category: 'Hogar', ...over });

test('RED EXPLÍCITA · se entrega tal cual (sin pasar a minúsculas ni sustituirla), como antes', () => {
  assert.equal(C.projectProduct(base({ network: 'Amazon' })).network, 'Amazon');
  assert.equal(C.projectProduct(base({ network: 'awin', affiliateUrl: 'https://www.amazon.es/dp/B000000000' })).network, 'awin', 'la explícita manda sobre el dominio');
});

test('RED DEDUCIBLE · sin red explícita se entrega la que la web ya deduce (dominio del enlace, ASIN, alias del comercio, crossMerchant)', () => {
  assert.equal(C.projectProduct(base({ affiliateUrl: 'https://www.amazon.es/dp/B000000000?tag=x-21' })).network, 'amazon');
  assert.equal(C.projectProduct(base({ buyNowUrl: 'https://es.aliexpress.com/item/1005.html' })).network, 'aliexpress');
  assert.equal(C.projectProduct(base({ affiliateUrl: 'https://www.ebay.es/itm/123' })).network, 'ebay');
  assert.equal(C.projectProduct(base({ asin: 'B000000000' })).network, 'amazon');
  assert.equal(C.projectProduct(base({ merchant: 'AliExpress Official' })).network, 'aliexpress');
  assert.equal(C.projectProduct(base({ extra: { crossMerchant: { networks: ['Etsy', 'amazon'] } } })).network, 'etsy');
});

test('SIN SEÑALES · no se inventa ninguna red (sigue null y el Agente 04 la trata como no identificada)', () => {
  for (const p of [base(), base({ affiliateUrl: 'https://tienda-desconocida.example/p?id=1' }), base({ merchant: '[object Object]' }), base({ network: '   ' })]) assert.equal(C.projectProduct(p).network, null);
});

test('FILTRO ?network= · incluye las fichas con red deducida y no mezcla otras', () => {
  const lista = [base({ id: 'a', network: 'amazon' }), base({ id: 'b', affiliateUrl: 'https://www.amazon.es/dp/B1' }), base({ id: 'c', affiliateUrl: 'https://www.ebay.es/itm/1' }), base({ id: 'd' })];
  const r = C.buildCatalogPage(lista, { limit: 10, page: 1, category: null, network: 'amazon' });
  assert.deepEqual(r.products.map((p) => p.id), ['a', 'b']); assert.equal(r.total, 2);
  const sinFiltro = C.buildCatalogPage(lista, { limit: 10, page: 1, category: null, network: null });
  assert.equal(sinFiltro.products.filter((p) => p.network === null).length, 1, 'solo la ficha sin ninguna señal queda sin red');
});

test('CONTRATO · los campos del feed siguen siendo exactamente los de `automation-catalog/1` (no se añade ni se quita ninguno)', () => {
  const claves = Object.keys(C.projectProduct(base({ affiliateUrl: 'https://www.amazon.es/dp/B1' })));
  for (const c of CAMPOS_CONTRATO) assert.ok(claves.includes(c), `falta ${c}`);
  assert.ok(claves.every((c) => CAMPOS_CONTRATO.includes(c) || ['capturedAt', 'verifiedAt', 'addedAt', 'hasAffiliateLink', 'descriptionLength'].includes(c)), `campo no previsto: ${claves.filter((c) => !CAMPOS_CONTRATO.includes(c)).join(',')}`);
  assert.equal(C.networkOf(base()), null);
});
