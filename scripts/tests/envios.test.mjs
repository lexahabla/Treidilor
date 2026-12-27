// Gastos de envío: sólo es «gratis» lo que la fuente declara. El plazo de entrega no dice nada del precio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('envios');
const E = await import('../../src/lib/envio.ts');
const F = await import('../../src/utils/aliCatalogFilters.ts');
const { EbayProductAdapter } = await import('../../src/lib/networks/connectors/adapters/ebayProductAdapter.ts');
const { canonicalToUnified } = await import('../../src/lib/networks/connectors/base.ts');
const { normalizeRecord } = await import('../../src/lib/jsonImport/normalize.ts');
const { getComparableOffers } = await import('../../src/lib/comparableOffers.ts');
const { getOffers } = await import('../../src/lib/catalogOffers.ts');
const implicitOffer = (p) => getOffers(p).find((o) => o.implicit);
const { buildOffersView } = await import('../../src/lib/offersView.ts');
const { resolveProductShipping } = await import('../../src/lib/shipping.ts');
const { computeBadge } = await import('../../src/lib/curation.ts');
const { publicText } = await import('../../src/lib/publicClaims.ts');

const gasto = (d) => E.gastosDeEnvio(d).gasto;

test('regla: gratis declarado, con coste, condicionado y desconocido son cuatro cosas distintas', () => {
  for (const d of [{ free: true }, { cost: 0 }, { campos: ['Gratis'] }, { textos: ['Envío gratis'] }, { textos: ['Free shipping'] }, { textos: ['Envío gratis en todos los pedidos'] }])
    assert.equal(gasto(d), 'gratis', JSON.stringify(d));
  for (const d of [{ textos: ['Envío gratis desde 29 €'] }, { textos: ['Free shipping on orders over $35'] }, { free: true, textos: ['Envío gratis a partir de 50 €'] }, { textos: ['Envío gratis con Prime'] }])
    assert.equal(gasto(d), 'condicionado', JSON.stringify(d));
  assert.deepEqual(E.gastosDeEnvio({ campos: ['4.49 EUR'] }), { gasto: 'coste', importe: 4.49, moneda: 'EUR' });
  for (const d of [{}, { free: false }, { free: undefined, cost: null }, { cost: NaN }, { campos: ['0.00'] }, { textos: ['Entrega en 2 días'] }, { textos: ['Envío rápido 24 h'] }, { textos: ['El envío no es gratis'] }, { free: true, campos: ['4.49 EUR'] }])
    assert.equal(gasto(d), 'desconocido', JSON.stringify(d));
});

test('plazo, entrega urgente y gastos son independientes', () => {
  assert.equal(E.entregaUrgente('Envío urgente 24 h'), true);
  assert.equal(E.entregaUrgente('Entrega en 2 días'), null);
  assert.equal(gasto({ textos: ['Envío urgente 24 h'] }), 'desconocido');
  assert.equal(E.plazoEnDias(''), null);
  assert.equal(E.plazoEnDias(null), null);
  assert.equal(E.plazoEnDias('2'), 2);
});

const uni = (id, extra, mas = {}) => ({ title: `P ${id}`, network: 'aliexpress', externalId: id, price: 10, currency: 'EUR', inStock: true, image: 'https://img.invalid/a.jpg', extra, ...mas });

test('buscador y filtros: 2 días no es gratis; el filtro de gratis y el de plazo son dos filtros', () => {
  const lista = [uni('rapido', { 'Días de envío': '2' }), uni('gratis', { 'Días de envío': '20', 'Coste de envío': 'Gratis' }), uni('coste', { 'Días de envío': '3', 'Coste de envío': '4.49 EUR' }), uni('nada', {})];
  const ids = (p) => F.filterAliCatalog(lista, { ...F.defaultAliFilters(), ...p }).map((x) => x.externalId);
  assert.deepEqual(ids({ freeShippingOnly: true }), ['gratis']);
  assert.deepEqual(ids({ fastDeliveryOnly: true }), ['rapido', 'coste']);
  assert.deepEqual(ids({}), ['rapido', 'gratis', 'coste', 'nada']);
  const expres = F.ALI_PRESETS.find((p) => p.id === 'envio-express').params;
  assert.deepEqual(expres, { fastDeliveryOnly: true });
  assert.equal(F.computeAvailability(lista.slice(0, 1)).freeShipping, false, 'sin dato de gastos, el filtro no se ofrece');
});

test('eBay: un coste ausente (calculado según destino) no se convierte en «Gratis»; 0.00 declarado sí', () => {
  const item = (id, shippingOptions) => ({ itemId: `v1|${id}|0`, legacyItemId: id, title: 'Altavoz', price: { value: '20.00', currency: 'EUR' }, itemWebUrl: `https://www.ebay.es/itm/${id}`, image: { imageUrl: 'https://i.ebayimg.com/a.jpg' }, shippingOptions });
  const ambas = (o) => [canonicalToUnified(new EbayProductAdapter().adaptSingleCanonical(item('123456789012', [o]))), new EbayProductAdapter().adaptSingle(item('123456789012', [o]))];
  for (const p of ambas({ shippingCostType: 'CALCULATED' })) {
    assert.equal(F.shippingCharge(p).gasto, 'desconocido');
    assert.doesNotMatch(JSON.stringify(p), /gratis/i);
  }
  for (const p of ambas({ shippingCost: { value: '0.00', currency: 'EUR' } })) assert.equal(F.shippingCharge(p).gasto, 'gratis');
  for (const p of ambas({ shippingCost: { value: '4.49', currency: 'EUR' } })) assert.deepEqual(F.shippingCharge(p), { gasto: 'coste', importe: 4.49, moneda: 'EUR' });
});

test('eBay, refresco de ofertas: coste nulo o vacío es desconocido, no 0', () => {
  const src = fs.readFileSync(new URL('../../src/lib/networks/connectors/ebay.ts', import.meta.url), 'utf8');
  const trozo = src.match(/const envio = String[\s\S]*?Number\(envio\);/)[0];
  const lee = (value) => vm.runInNewContext(`${trozo} Number.isFinite(ship) && ship >= 0 ? ship : null;`, { data: { shippingOptions: [{ shippingCost: { value } }] }, String, Number, NaN });
  assert.deepEqual([undefined, null, '', '0.0', '3.5', 'x'].map(lee), [null, null, null, 0, 3.5, null]);
});

test('importación JSON: la marca «gratis» con condiciones en su texto no se guarda como gratis', () => {
  const leer = (shipping) => normalizeRecord({ title: 'Altavoz X', url: 'https://tienda.invalid/p/1', price: 20, currency: 'EUR', image: 'https://img.invalid/a.jpg', ...shipping }, 0);
  const envio = (r) => r.record?.offer?.shipping;
  const libre = envio(leer({ freeShipping: true, shippingInfo: 'Envío gratis' }));
  assert.ok(libre, 'el normalizador devuelve el envío');
  assert.equal(libre.free, true);
  assert.equal(envio(leer({ freeShipping: true, shippingInfo: 'Envío gratis desde 29 €' })).free, null);
  assert.equal(envio(leer({ shippingDays: 1 })).free, null);
});

const ficha = (mas) => ({ id: 'x', slug: 'x', title: 'Altavoz X', network: 'awin', source: 'awin', merchant: 'Tienda', affiliateUrl: 'https://tienda.invalid/p/1', price: 20, currency: 'EUR', stockStatus: 'En stock', image: 'https://img.invalid/a.jpg', lastUpdated: '2026-12-27T10:00:00.000Z', specs: {}, pros: [], cons: [], ...mas });

test('ficha, comparador, alertas e insignia: sólo cuenta como gratis el declarado sin condiciones', () => {
  const primera = (p) => getComparableOffers(p).offers.find((o) => o.origin === 'implicit');
  const cond = ficha({ freeShipping: true, shippingInfo: 'Envío gratis desde 29 €', shippingDays: 2 });
  assert.equal(primera(cond).shipping.free, null);
  assert.equal(primera(cond).totalPrice, null, 'sin gastos conocidos no hay total (Mi Radar y las alertas con envío usan ese total)');
  assert.notEqual(resolveProductShipping(cond).freeShipping, true);
  assert.match(JSON.stringify(buildOffersView(cond, [cond])), /Envío gratis con condiciones: Envío gratis desde 29 €/);

  const rapido = ficha({ shippingDays: 1 });
  assert.equal(primera(rapido).shipping.free, null);
  assert.notEqual(resolveProductShipping(rapido).freeShipping, true);
  assert.notEqual(computeBadge(rapido), 'Envío Gratis');

  // La misma regla en la lectura interna de la oferta principal y en una oferta adicional guardada en la ficha.
  assert.equal(implicitOffer(cond).shipping.free, null);
  const extraOferta = { offerId: 'b', offerKey: 'fnac:url:fnac.invalid/p/2', platform: 'fnac', url: 'https://fnac.invalid/p/2', canonicalUrl: 'fnac.invalid/p/2', price: 19, currency: 'EUR', availability: 'in_stock', shipping: { cost: null, free: true, days: null, text: 'Envío gratis desde 29 €' }, condition: 'unknown', capturedAt: '2026-12-27T09:00:00.000Z', receivedAt: '2026-12-27T09:00:00.000Z', verifiedAt: '', source: { channel: 'json', batchId: 'b', adapter: 'x' }, status: 'active' };
  const otra = getComparableOffers(ficha({ extra: { offers: [extraOferta] } })).offers.find((o) => o.platform === 'fnac');
  assert.equal(otra.shipping.free, null);
  assert.equal(otra.totalPrice, null);
  assert.notEqual(computeBadge(cond), 'Envío Gratis', 'con condiciones no hay insignia');

  const libre = ficha({ freeShipping: true, shippingDays: 2 });
  assert.equal(computeBadge(libre), 'Envío Gratis');
  assert.equal(primera(libre).shipping.free, true);
  assert.equal(primera(libre).totalPrice, 20);
  assert.equal(resolveProductShipping(libre).freeShipping, true);
});

test('textos editoriales: «envío gratis» se retira si la ficha no lo declara; la edición manual se respeta', () => {
  const textos = { verdict: 'Buen sonido. Incluye envío gratis.', pros: ['Envío gratuito', 'Ligero'] };
  const sin = publicText(ficha({ ...textos, shippingDays: 2 }));
  assert.deepEqual(sin.pros, ['Ligero']);
  assert.equal(sin.verdict, 'Buen sonido.');
  assert.ok(sin.removed.every((r) => r.reason === 'envio_gratis_no_declarado'));
  assert.deepEqual(publicText(ficha({ ...textos, freeShipping: true })).pros, textos.pros);
  assert.deepEqual(publicText(ficha({ ...textos, extra: { fieldSources: { pros: 'manual' } } })).pros, textos.pros);
});

test('panel: importar un producto de entrega rápida no guarda «envío gratis»', () => {
  const src = fs.readFileSync(new URL('../../src/pages/upayp1b4.astro', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const a = src.indexOf('    function buildImportPayload(product, categoryOverride) {');
  const ctx = vm.createContext({ window: { tradylorAliFilters: { shippingCharge: F.shippingCharge } }, getImportCategory: () => '', Number, String, Math, Object, Array, Boolean, Date, JSON });
  vm.runInContext(src.slice(a, src.indexOf('    async function importSingleProduct(')), ctx);
  const pide = (extra) => JSON.stringify(ctx.buildImportPayload(uni('1', extra), 'audio'));
  assert.doesNotMatch(pide({ 'Días de envío': '2' }), /"freeShipping"/);
  assert.match(pide({ 'Días de envío': '2', 'Coste de envío': 'Gratis' }), /"freeShipping":true/);
});

test('datos estructurados: la ficha no publica gastos de envío que no conoce', () => {
  const src = fs.readFileSync(new URL('../../src/pages/producto/[slug].astro', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /shippingDetails|OfferShippingDetails|shippingRate/);
});
