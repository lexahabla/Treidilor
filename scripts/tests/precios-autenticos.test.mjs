// Precios y moneda AUTÉNTICOS: ningún precio anterior, descuento o ahorro se fabrica (antes `buildRealisticPricing` los inventaba con descuentos aleatorios del 15–35 %), la presentación solo usa descuentos
// verificados y una moneda SUPUESTA nunca cuenta como verificada. Todo sintético; sin red ni escritura.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-precios-');
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const AI = await import('../../src/lib/ai.ts');
const LE = await import('../../src/lib/localEnrich.ts');
const MP = await import('../../src/lib/services/aiMasterPrompt.ts');
const CT = await import('../../src/lib/currencyTrust.ts');
const CC = await import('../../src/lib/commercialClaims.ts');
const PH = await import('../../src/lib/priceHistoryView.ts');
const V2 = await import('../../src/lib/automationCatalogV2.ts');

test('SIN PRECIOS ANTERIORES INVENTADOS · buildRealisticPricing solo devuelve el precio conocido; sin precio no inventa uno; repetido da siempre lo mismo (nada aleatorio)', () => {
  for (const p of [0.99, 19.9, 129, 3089]) { const r = AI.buildRealisticPricing(p); assert.deepEqual(r, { price: p }); assert.equal(r.originalPrice, undefined); assert.equal(r.discountPercentage, undefined); }
  for (const malo of [undefined, 0, -5, NaN]) assert.deepEqual(AI.buildRealisticPricing(malo), { price: 0 }, 'sin precio conocido no se inventa un precio de referencia');
  const muestras = new Set(Array.from({ length: 30 }, () => JSON.stringify(AI.buildRealisticPricing(50)))); assert.equal(muestras.size, 1, 'determinista');
});

test('ENRIQUECIMIENTO LOCAL · conserva el precio y el anterior solo si la fuente lo trae y es mayor; nunca fabrica descuento', () => {
  const sin = LE.enrichProductLocally({ title: 'Cable USB-C 100W', price: 12.5 }); assert.deepEqual(sin.pricing, { price: 12.5 });
  const real = LE.enrichProductLocally({ title: 'Cable USB-C 100W', price: 12.5, originalPrice: 20 }); assert.deepEqual(real.pricing, { price: 12.5, originalPrice: 20, discountPercentage: 38 });
  const invalido = LE.enrichProductLocally({ title: 'Cable USB-C 100W', price: 12.5, originalPrice: 10 }); assert.deepEqual(invalido.pricing, { price: 12.5 }, 'un anterior menor o igual se descarta');
  assert.equal(LE.enrichProductLocally({ title: 'Cable USB-C 100W' }).pricing, undefined, 'sin precio no hay pricing');
});

test('IA · el precio anterior y el descuento que propone el modelo se descartan (no son verificables) y el aviso del prompt prohíbe inventarlos', () => {
  const crudo = JSON.stringify({ title: 'Producto', description: 'x', specs: {}, techSheet: '', pros: [], cons: [], verdict: '', category: 'Informática', brand: '', pricing: { price: 49.9, originalPrice: 99.9, discountPercentage: 50 } });
  const r = MP.parseMasterPromptResponse(crudo); assert.equal(r.pricing.price, 49.9); assert.equal(r.pricing.originalPrice, 0, 'el anterior del modelo no se conserva'); assert.equal(r.pricing.discountPercentage, 0);
  const sinAnterior = MP.parseMasterPromptResponse(JSON.stringify({ title: 'P', description: 'x', pricing: { price: 10 } })); assert.equal(sinAnterior.pricing.originalPrice, 0, 'tampoco se fabrica uno (antes: precio + 10 o descuento del 25 %)');
  const ai = src('src/lib/ai.ts'); assert.doesNotMatch(ai, /DISCOUNT_POOL\[Math\.floor|REFERENCE_PRICES\[Math\.floor|Math\.random\(\)[^;]{0,60}DISCOUNT/); assert.match(ai, /NUNCA inventes precios, precios anteriores ni descuentos/);
});

test('NINGÚN ALTA FABRICA PRECIOS · los puntos de alta y enriquecimiento ya no generan precio anterior, descuento ni «Oferta N %»', () => {
  for (const f of ['src/pages/api/admin/add-product.ts', 'src/lib/amazonImport.ts', 'src/lib/localEnrich.ts', 'src/pages/api/v1/admin/opencode-command.ts']) assert.doesNotMatch(src(f), /buildRealisticPricing/, f);
  const add = src('src/pages/api/admin/add-product.ts'); assert.doesNotMatch(add, /base\.price\s*=\s*enrichedOffer|enrichedOriginal/); assert.match(add, /base\.originalPrice = undefined/);
  const amz = src('src/lib/amazonImport.ts'); assert.doesNotMatch(amz, /enrichment\?\.pricing\?\.(price|originalPrice)/);
  const mass = src('src/lib/services/massCatalogPipeline.ts'); assert.doesNotMatch(mass, /Oferta \$\{enrichment\.pricing/); assert.doesNotMatch(mass, /finalPrice = enrichment\.pricing\.price|finalOriginalPrice = (aiE|e)nrichment\.pricing\.originalPrice/);
  const bulk = src('src/pages/api/admin/enrich-bulk.ts'); assert.doesNotMatch(bulk, /enrichment\?\.pricing\?\.(price|originalPrice)/); assert.match(bulk, /price: product\.price,/);
  assert.doesNotMatch(src('src/lib/services/aiMasterPrompt.ts'), /price \+ 10|discount \|\| 25/);
  assert.doesNotMatch(src('src/pages/api/v1/admin/opencode-command.ts'), /enrichment\.pricing\./);
});

test('PRESENTACIÓN · el comparador y el panel de transparencia solo usan descuentos verificados (no el precio anterior almacenado)', () => {
  for (const f of ['src/components/comparativa/ProductComparator.astro', 'src/components/TransparencyDashboard.astro']) { const t = fs.readFileSync(path.join(RAIZ, f), 'utf8'); assert.match(t, /shownDiscount/); assert.doesNotMatch(t, /originalPrice\s*>\s*(p|product)\.price/, f); }
  const sinVerificar = { id: 'a', price: 10, originalPrice: 25, extra: {} }; assert.equal(CC.shownDiscount(sinVerificar), null, 'un anterior declarado sin observación verificada no se muestra');
  const verificado = { id: 'b', price: 10, originalPrice: 25, extra: { observations: [{ capturedAt: '2026-11-18T10:00:00Z', verifiedAt: '2026-11-18T10:05:00Z', price: 10, originalPrice: 20, context: { currency: 'EUR', currencyBasis: 'fuente' } }] } };
  const d = CC.shownDiscount(verificado); assert.equal(d.previousPrice, 20, 'se muestra el anterior de la observación, no el almacenado'); assert.equal(d.pct, 50);
});

test('MONEDA · una moneda supuesta nunca cuenta como verificada; las observaciones antiguas conservan su comportamiento; el v1 sigue en EUR y el v2 declara su base', () => {
  assert.equal(CT.currencyBasisOf('eur', null), 'fuente'); assert.equal(CT.currencyBasisOf(undefined, 'EUR'), 'ficha'); assert.equal(CT.currencyBasisOf('', ''), 'supuesta'); assert.equal(CT.currencyBasisOf('euros', null), 'supuesta', 'un valor que no es ISO no confirma nada');
  const obs = (basis, extra = {}) => ({ capturedAt: '2026-11-18T10:00:00Z', verifiedAt: '2026-11-18T10:05:00Z', price: 10, originalPrice: 20, context: { currency: 'EUR', ...(basis ? { currencyBasis: basis } : {}) }, ...extra });
  const ficha = (basis, currency) => ({ id: 'x', price: 10, ...(currency ? { currency } : {}), extra: { observations: [obs(basis)] } });
  assert.equal(CC.verifiedDiscountOf(ficha('fuente')).verified, true); assert.equal(CC.verifiedDiscountOf(ficha('ficha', 'EUR')).verified, true);
  const supuesta = CC.verifiedDiscountOf(ficha('supuesta')); assert.deepEqual([supuesta.verified, supuesta.reason], [false, 'moneda_supuesta']);
  assert.equal(CC.verifiedDiscountOf(ficha(undefined)).verified, true, 'observaciones antiguas (sin base): sin cambio de comportamiento');
  const i1 = CT.currencyInfoOf(ficha('fuente', 'EUR')); assert.deepEqual(i1, { value: 'EUR', declared: true, verified: true, basis: 'fuente', assumedInV1: false });
  const i2 = CT.currencyInfoOf(ficha('supuesta')); assert.deepEqual([i2.value, i2.declared, i2.verified, i2.assumedInV1, i2.basis], [null, false, false, true, 'supuesta']);
  const i3 = CT.currencyInfoOf({ id: 'y', price: 5 }); assert.deepEqual([i3.verified, i3.basis, i3.assumedInV1], [false, 'sin_lectura', true]); assert.equal(CT.currencyInfoOf({ id: 'z', currency: 'USD', extra: { observations: [obs('fuente')] } }).verified, false, 'la lectura en EUR no confirma una ficha en USD');
  assert.equal(CT.currencyInfoOf(ficha(undefined, 'EUR')).basis, 'legada'); assert.equal(CT.currencyInfoOf(ficha(undefined, 'EUR')).verified, false, 'una lectura antigua sin base no se presenta como confirmada');
  const lecturas = (bases) => ({ priceHistory: [], extra: { observations: bases.map((b, i) => obs(b, { capturedAt: `2026-11-1${i}T10:00:00Z`, price: 10 - i, originalPrice: undefined })) } });
  assert.equal(PH.collectPoints(lecturas(['fuente', 'fuente', 'fuente'])).filter((p) => p.source === 'verificada').length, 3);
  assert.equal(PH.collectPoints(lecturas(['fuente', 'supuesta', 'fuente'])).filter((p) => p.source === 'verificada').length, 2, 'una lectura de moneda supuesta no suma a las tres exigidas por el Agente 05');
  const item = V2.buildCatalogPageV2([{ id: 'p1', title: 'T', price: 10, merchant: 'M', affiliateUrl: 'https://a.example/' }], { limit: 10, page: 1 }).products[0]; assert.equal(item.currency, 'EUR', 'v1 intacto'); assert.equal(item.currencyInfo.assumedInV1, true); assert.equal(item.currencyInfo.verified, false);
  assert.match(src('src/lib/offerRefresh.ts'), /currencyBasis: currencyBasisOf\(reading\.currency, product\.currency\)/);
});
