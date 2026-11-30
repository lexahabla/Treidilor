// Regresión 30/11/2026: cinco portátiles de Amazon (importación del 07/11) desaparecían de la web porque su `specs` traía
// `best_sellers_rank` como LISTA y `customer_reviews` como OBJETO (JSON crudo de Amazon copiado tal cual por amazonImport.ts):
// el esquema exige texto y `getCatalogProducts` descarta la ficha entera. Se corrige en el ORIGEN (normalizarSpecs al importar) y
// con una reparación simulada + reversible de lo ya guardado. La validación NO se debilita. Sin red ni datos reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-specs-');
const { normalizarSpecs, specsNoTextuales } = await import('../../src/lib/specsNormalize.ts');
const { normalizeScrapedAmazonData } = await import('../../src/lib/amazonImport.ts');
const { planRepairs, applyPlan, applyRollback } = await import('../../src/lib/catalogRepair.ts');
const { validateSingleProduct } = await import('../../src/lib/validateProducts.ts');

// Forma REAL de los cinco registros afectados (valores sintéticos, misma estructura)
const RANK = ['#1,145 in Computers (See Top 100 in Computers)', '#40 in Traditional Laptops'];
const REVIEWS = { ratings_count: 24, stars: 4.5 };
const ficha = (n, over = {}) => ({
  id: `amazon-b0test000${n}`, title: `Portátil de prueba ${n}`, description: 'Portátil de prueba con descripción suficiente.', price: 700 + n, originalPrice: 799, currency: 'EUR',
  image: 'https://m.media-amazon.com/images/I/prueba.jpg', category: 'Informática', merchant: 'Amazon', network: 'amazon', asin: `B0TEST000${n}`, sourceId: `B0TEST000${n}`,
  affiliateUrl: `https://www.amazon.es/dp/B0TEST000${n}?tag=prueba-21`, inStock: true, rating: 4.5, reviewsCount: 24,
  specs: { Brand: 'ASUS', 'Screen Size': '16 Inches', Ram: '16 GB', best_sellers_rank: RANK, customer_reviews: REVIEWS }, ...over,
});

test('normalizarSpecs: conserva el texto tal cual, números como texto, retira el ruido de página, une listas de texto y NO inventa', () => {
  const r = normalizarSpecs({ Brand: 'ASUS', Peso: 1.8, best_sellers_rank: RANK, customer_reviews: REVIEWS, Colores: ['Gris', 'Azul'], Raro: { a: 1 }, Vacio: [], Nada: null, ' ': 'x' });
  assert.deepEqual(r.specs, { Brand: 'ASUS', Peso: '1.8', Colores: 'Gris; Azul' });
  assert.deepEqual(r.retiradas.map((x) => [x.clave, x.motivo]), [['best_sellers_rank', 'ruido_de_pagina'], ['customer_reviews', 'ruido_de_pagina'], ['Raro', 'valor_no_textual'], ['Vacio', 'vacio'], ['Nada', 'vacio']]);
  assert.deepEqual(r.convertidas, ['Colores']); assert.ok(Object.values(r.specs).every((v) => typeof v === 'string'));
  assert.deepEqual(normalizarSpecs({ 'Best Sellers Rank': RANK, 'Customer Reviews': 'x' }).specs, { 'Customer Reviews': 'x' }, 'un texto válido nunca se toca, aunque su clave sea de ruido');
  const muchas = Object.fromEntries(Array.from({ length: 180 }, (_, i) => [`Clave ${i}`, `valor ${i}`])); muchas.best_sellers_rank = RANK; muchas.customer_reviews = REVIEWS; Object.assign(muchas, { 'Clave final': 'después del ruido' });
  const rm = normalizarSpecs(muchas); assert.equal(Object.keys(rm.specs).length, 181, 'con 180+ especificaciones no se pierde ninguna textual'); assert.equal(rm.specs['Clave final'], 'después del ruido'); assert.equal(rm.retiradas.length, 2);
  assert.deepEqual(specsNoTextuales(ficha(1).specs), ['best_sellers_rank', 'customer_reviews']); assert.deepEqual(specsNoTextuales({ a: 'b' }), []); assert.deepEqual(specsNoTextuales(undefined), []);
});

test('ORIGEN: el importador de Amazon ya no guarda especificaciones no textuales (product_information real)', () => {
  const n = normalizeScrapedAmazonData({ asin: 'B0TEST0001', title: 'Portátil de prueba', product_information: { Brand: 'ASUS', 'Screen Size': '16 Inches', best_sellers_rank: RANK, customer_reviews: REVIEWS } }, 'B0TEST0001');
  assert.deepEqual(n.specs, { Brand: 'ASUS', 'Screen Size': '16 Inches' }); assert.deepEqual(specsNoTextuales(n.specs), []);
});

test('VALIDACIÓN intacta: la ficha con specs no textuales se sigue rechazando; tras repararla pasa sin perder ningún dato correcto, y la reversión la deja exacta', () => {
  const datos = [1, 2, 3, 4, 5].map((n) => ficha(n)).concat([ficha(6, { specs: { Brand: 'HP' } }), ficha(7, { extra: { lockedFields: ['specs'] } })]);
  const antes = JSON.stringify(datos);
  assert.equal(datos.filter((p) => validateSingleProduct(p)).length, 1, 'el esquema sigue exigiendo texto: solo pasa la ficha sana');
  const plan = planRepairs(datos); assert.equal(JSON.stringify(datos), antes, 'el plan no muta nada');
  assert.equal(plan.summary['non-text-specs'], 6); const conParche = plan.items.filter((i) => i.kind === 'non-text-specs' && Object.keys(i.patch).length);
  assert.equal(conParche.length, 5, 'la ficha con specs bloqueadas solo se informa'); assert.match(plan.items.find((i) => i.id === 'amazon-b0test0007' && i.kind === 'non-text-specs').detail, /solo informe/);
  const { products, rollback } = applyPlan(datos, { items: conParche, summary: plan.summary });
  for (const n of [1, 2, 3, 4, 5]) {
    const p = products.find((x) => x.id === `amazon-b0test000${n}`); const o = datos.find((x) => x.id === p.id);
    assert.ok(validateSingleProduct(p), `${p.id} vuelve a ser válida`);
    assert.deepEqual(p.specs, { Brand: 'ASUS', 'Screen Size': '16 Inches', Ram: '16 GB' }, 'se conservan las especificaciones textuales');
    for (const k of ['id', 'title', 'price', 'originalPrice', 'affiliateUrl', 'asin', 'sourceId', 'image', 'category', 'merchant', 'rating', 'reviewsCount', 'inStock']) assert.deepEqual(p[k], o[k], `${k} intacto`);
  }
  assert.equal(products.length, datos.length, 'ninguna ficha se pierde');
  assert.equal(JSON.stringify(applyRollback(products, rollback)), antes, 'la reversión restaura exactamente');
});
