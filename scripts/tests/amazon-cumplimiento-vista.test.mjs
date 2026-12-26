/**
 * Fichas de Amazon en la web pública (26/12/2026): sin importes, disponibilidad, valoraciones ni descuentos; enlaces, imágenes y contenido
 * propio conservados; las demás redes sin ningún cambio y los procesos internos con los datos de siempre. Catálogo temporal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, writeCatalog } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-amz-vista-');

const C = await import('../../src/lib/amazonCumplimiento.ts');
const { vistaPublica, recortarClausulas } = await import('../../src/lib/amazonVistaPublica.ts');
const { getCatalogProducts, getCatalogProductsInterno, findCatalogProduct, findCatalogProductInterno, invalidateCatalogCache } = await import('../../src/lib/catalog.ts');
const { sortCatalogProducts } = await import('../../src/lib/catalogSort.ts');
const { stockOf } = await import('../../src/lib/stock.ts');
const { buildModelComparison } = await import('../../src/lib/modelComparison.ts');
const { buildOffersView } = await import('../../src/lib/offersView.ts');
const { evaluarElegibilidad } = await import('../../src/lib/comercial/elegibilidad.ts');
const { buildCatalogExcerpt } = await import('../../src/lib/aiPersonas.ts');
const { priceStatusOf } = await import('../../src/lib/priceAlertCenter.ts');
const { matchesBuyerProfileCard } = await import('../../src/types/buyerProfile.ts');
const search = await import('../../src/pages/api/search.ts');
const v1 = await import('../../src/pages/api/v1/products/index.ts');

const HOY = new Date().toISOString();
const amazon = (n, over = {}) => ({
  id: `amazon-b0prueba0${n}`, slug: `amazon-b0prueba0${n}`, title: `Portátil Marca M${n} 16GB RAM 512GB SSD`, price: 777.77, originalPrice: 999.99, currency: 'EUR',
  description: 'Portátil ligero con 16 GB de RAM. En el momento de revisarlo, lo encuentras por 777,77 € y cuenta con una valoración de 4.4/5 basada en 14 reseñas. Incluye Windows 11.',
  category: 'Informática', category_id: 'informatica', network: 'amazon', merchant: 'Amazon', image: 'https://m.media-amazon.com/images/I/x.jpg', gallery: ['https://m.media-amazon.com/images/I/y.jpg'],
  affiliateUrl: `https://www.amazon.es/dp/B0PRUEBA0${n}?tag=tradylor-21`, inStock: true, rating: 4.4, reviewsCount: 14, conversion_score: 91, sales30d: 300, popularity: 5, badge: 'Oferta 22%',
  pros: ['Precio de oferta de 777,77 € con Windows 11 incluido', 'Valoración media de 4,4 estrellas en 14 reseñas', 'Autonomía de 12 h'], cons: ['Pesa 1,9 kg'],
  verdict: 'Si buscas informática con buenas valoraciones de usuarios, encaja bien. Con el descuento que tiene, es un buen momento.',
  specs: { Procesador: 'Ryzen 5', 'Valoración media de los clientes': '4,4 de 5 estrellas', Garantía: '2 años' },
  priceHistory: [{ date: '2026-11-01', price: 777.77 }], lastPriceSync: HOY, freeShipping: true, shippingDays: 1,
  extra: { refresh: { lastVerifiedAt: HOY }, observations: [{ price: 777.77 }] }, ...over,
});
const otra = (n, over = {}) => ({
  id: `ali-${n}`, slug: `ali-${n}`, title: `Portátil Otra ${n} 16GB RAM`, price: 100 * n, originalPrice: 1000, currency: 'EUR', description: 'Portátil por 100 € de oferta.', category: 'Informática', category_id: 'informatica',
  network: 'aliexpress', merchant: 'AliExpress', image: '/i.jpg', affiliateUrl: `https://s.click.aliexpress.com/e/_x${n}`, inStock: true, rating: 4.8, reviewsCount: 900, conversion_score: 40 + n, pros: ['Precio de oferta'], cons: [], specs: {}, ...over,
});
const poner = (lista) => { writeCatalog(dir, lista); invalidateCatalogCache(); };
const PROHIBIDO = /777|999[.,]99|4[.,]4|estrellas|reseñas|\boferta|descuento|valoraciones de/i;
const sha = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'products.json'))).digest('hex');

test('reconoce Amazon por red o por enlace, y nunca a las demás redes ni a dominios parecidos', () => {
  for (const p of [{ network: 'amazon' }, { network: 'Amazon.es' }, { affiliateUrl: 'https://amzn.to/x' }, { buyNowUrl: 'https://www.amazon.es/gp/aws/cart/add.html' }]) assert.equal(C.esAmazonRestringido(p), true, JSON.stringify(p));
  for (const p of [{ network: 'aliexpress' }, { network: 'awin', affiliateUrl: 'https://www.awin1.com/x?ued=https://www.amazon.es' }, { affiliateUrl: 'https://amazon.es.malo.com/x' }, { network: 'amazonia' }, {}, null]) assert.equal(C.esAmazonRestringido(p), false, JSON.stringify(p));
});

test('proyección: retira importes, valoraciones, disponibilidad y afirmaciones; conserva lo demás; no muta la ficha', () => {
  const p = amazon(1); const antes = JSON.stringify(p); const v = vistaPublica(p);
  assert.equal(JSON.stringify(p), antes, 'no muta');
  assert.equal(v.price, 0); assert.equal(v.precioOculto, true); assert.deepEqual(v.priceHistory, []);
  for (const k of ['originalPrice', 'rating', 'reviewsCount', 'conversion_score', 'sales30d', 'popularity', 'inStock', 'badge', 'freeShipping', 'shippingDays', 'lastPriceSync']) assert.equal(v[k], undefined, k);
  for (const k of ['id', 'slug', 'title', 'image', 'affiliateUrl', 'category_id', 'merchant']) assert.equal(v[k], p[k], k);
  assert.deepEqual(v.gallery, p.gallery); assert.deepEqual(v.cons, p.cons);
  assert.deepEqual(v.pros, ['Windows 11 incluido', 'Autonomía de 12 h']);
  assert.deepEqual(v.specs, { Procesador: 'Ryzen 5', Garantía: '2 años' });
  assert.equal(v.description, 'Portátil ligero con 16 GB de RAM. Incluye Windows 11.');
  assert.equal(v.verdict, 'Si buscas informática, encaja bien.');
  assert.doesNotMatch(JSON.stringify(v), PROHIBIDO);
});

test('proyección: las demás redes salen con la MISMA referencia, aunque sus textos hablen de precio', () => {
  const p = otra(1); assert.equal(vistaPublica(p), p);
});

test('textos: no toca datos técnicos y no deja frases a medias', () => {
  for (const t of ['Pantalla con cobertura del 45 % NTSC', 'Batería: 50 % en 45 minutos', 'Wi-Fi 2,4/5 GHz', '5 años de garantía', 'Chasis de aluminio y teclado retroiluminado']) assert.equal(recortarClausulas(t), t);
  assert.equal(recortarClausulas('Su equilibrio entre pantalla, memoria y precio de oferta lo hace adecuado.', true), '');
  assert.equal(recortarClausulas('Precio competitivo 589,99 € con 2 años de garantía'), '2 años de garantía');
});

test('catálogo: lectura pública sin importe e interna intacta; el archivo no cambia', () => {
  poner([amazon(1), otra(1), otra(2)]); const h = sha();
  assert.equal(getCatalogProducts().length, 3, 'ninguna ficha desaparece');
  assert.equal(getCatalogProducts().find((p) => p.network === 'amazon').price, 0);
  assert.equal(findCatalogProduct('amazon-b0prueba01').price, 0);
  assert.equal(findCatalogProductInterno('amazon-b0prueba01').price, 777.77);
  assert.equal(getCatalogProductsInterno().find((p) => p.network === 'amazon').rating, 4.4);
  assert.equal(getCatalogProducts().find((p) => p.id === 'ali-1'), getCatalogProductsInterno().find((p) => p.id === 'ali-1'));
  assert.equal(sha(), h);
});

test('catálogo: tampoco quedan datos en las copias internas de la ficha (esquema de precios e investigación)', () => {
  poner([amazon(1)]);
  const p = findCatalogProduct('amazon-b0prueba01');
  assert.ok(p.pricing && p.investigation, 'la ficha normalizada lleva ambas copias');
  assert.doesNotMatch(JSON.stringify(p), PROHIBIDO);
  assert.deepEqual(p.investigation.pros, p.pros);
});

test('alternativas: «más económica» y «mejor valorada» no se sostienen con Amazon por medio; el vínculo se conserva', () => {
  poner([amazon(1, { alternatives: { cheaperOptionIds: ['ali-1'], cheaperOptionId: 'ali-1', premiumOptionId: 'ali-2' } }), otra(1, { alternatives: { cheaperOptionId: 'ali-2', premiumOptionId: 'amazon-b0prueba01' } }), otra(2, { alternatives: { cheaperOptionId: 'ali-1' } })]);
  const de = (id) => getCatalogProducts().find((p) => p.id === id);
  assert.deepEqual(de('amazon-b0prueba01').alternatives.cheaperOptionIds, []); assert.equal(de('amazon-b0prueba01').alternatives.premiumOptionId, undefined);
  assert.deepEqual(de('amazon-b0prueba01').alternative_product_ids.sort(), ['ali-1', 'ali-2']);
  assert.equal(de('ali-1').alternatives.cheaperOptionId, 'ali-2'); assert.equal(de('ali-1').alternatives.premiumOptionId, undefined); assert.deepEqual(de('ali-1').alternative_product_ids, ['amazon-b0prueba01']);
  assert.equal(de('ali-2'), getCatalogProductsInterno().find((p) => p.id === 'ali-2'));
});

test('ordenaciones: el importe guardado no influye; por precio va al final y por defecto en una posición neutra', () => {
  poner([amazon(1), otra(1), otra(2), otra(3), otra(4)]); const l = getCatalogProducts(); const pos = (k) => sortCatalogProducts(l, k).findIndex((p) => p.network === 'amazon');
  assert.equal(pos('precio_asc'), 4); assert.equal(pos('precio_desc'), 4); assert.equal(pos('valoracion'), 4); assert.equal(pos('descuento'), 4);
  assert.ok(pos('score') > 0 && pos('score') < 4, `neutra: ${pos('score')}`);
  const barata = l.map((p) => p); poner([amazon(1, { price: 1, rating: 1, conversion_score: 1 }), otra(1), otra(2), otra(3), otra(4)]);
  assert.deepEqual(sortCatalogProducts(getCatalogProducts(), 'score').map((p) => p.id), sortCatalogProducts(barata, 'score').map((p) => p.id), 'mismo orden sea cual sea el dato guardado');
});

test('disponibilidad, ofertas, elegibilidad y perfil de comprador no usan el dato guardado', () => {
  poner([amazon(1), otra(1)]); const a = findCatalogProduct('amazon-b0prueba01');
  assert.deepEqual([stockOf(a).label, stockOf(a).state, stockOf(a).canNotify], [C.TEXTO_STOCK_AMAZON, 'unknown', false]);
  assert.equal(stockOf(vistaPublica(amazon(1, { inStock: false }))).canNotify, false);
  assert.equal(stockOf(otra(1)).label, 'En stock');
  const v = buildOffersView(a, getCatalogProducts()); assert.equal(v.rows.length, 0); assert.match(v.message, /se consultan en Amazon/);
  assert.equal(evaluarElegibilidad(a).elegible, false);
  assert.equal(matchesBuyerProfileCard({ price: Number('sin-precio') }, { budget: 'low', priority: 'balance' }), false);
});

test('comparador de modelos: «Ver precio en Amazon», sin indicador ni valoración, como referencia y como rival', () => {
  poner([amazon(1), amazon(2, { title: 'Portátil Marca M2 8GB RAM' }), otra(1), otra(2)]);
  for (const id of ['amazon-b0prueba01', 'ali-1']) {
    const c = buildModelComparison(findCatalogProduct(id), getCatalogProducts()); assert.equal(c.hasRivals, true);
    for (const col of c.columns.filter((x) => x.id.startsWith('amazon'))) { assert.equal(col.priceText, C.TEXTO_PRECIO_AMAZON); assert.equal(col.ratingText, null); assert.equal(col.satisfaction, null); assert.equal(col.discountPct, null); }
    for (const col of c.columns.filter((x) => x.id.startsWith('ali'))) { assert.match(col.priceText, /€/); assert.equal(typeof col.satisfaction, 'number'); }
    assert.doesNotMatch(JSON.stringify(c), /777|4,4/);
  }
});

test('API de búsqueda, feed v1 y asistente: sin cifras de Amazon', async () => {
  poner([amazon(1), otra(1)]);
  const r = await (await search.GET({ request: new Request('http://x/api/search?q=portatil') })).json(); const h = r.products.find((p) => p.id.startsWith('amazon'));
  assert.deepEqual([h.price, h.priceValue, h.originalPrice, h.discountPct, h.rating, h.reviewsCount], [C.TEXTO_PRECIO_AMAZON, null, null, null, null, null]);
  assert.ok((await (await search.GET({ request: new Request('http://x/api/search?deals=1') })).json()).products.every((p) => !p.id.startsWith('amazon')));
  const feed = async (q) => { const u = `http://x/api/v1/products?${q}`; return (await (await v1.GET({ url: new URL(u), request: new Request(u, { headers: { authorization: `Bearer ${process.env.TRADYLOR_API_TOKEN}` } }) })).json()).products; };
  const f = (await feed('')).find((p) => p.id.startsWith('amazon')); assert.deepEqual([f.price, f.originalPrice, f.rating, f.reviewsCount, f.badge], [null, null, null, null, null]); assert.doesNotMatch(f.description, PROHIBIDO);
  assert.ok((await feed('maxPrice=5000')).every((p) => !p.id.startsWith('amazon')), 'un filtro de precio no la incluye');
  const linea = buildCatalogExcerpt().split('\n').find((l) => l.includes('amazon-')); assert.match(linea, /Ver precio en Amazon · valoración no publicada/); assert.doesNotMatch(linea, PROHIBIDO);
});

test('alertas: nunca se lee el precio guardado de una ficha de Amazon (Compliance 02); el resto, igual', () => {
  poner([amazon(1), otra(1)]);
  assert.deepEqual(priceStatusOf('amazon-b0prueba01'), { cur: null, reason: 'alertas_no_disponibles_amazon' });
  assert.equal(priceStatusOf('ali-1').cur?.price, 100);
});

test('Mi Radar: reconoce lo guardado de Amazon por id, ASIN o enlace', () => {
  for (const g of [{ id: 'amazon-b0x' }, { id: 'B0PRUEBA01' }, { id: 'x', buyUrl: 'https://www.amazon.es/dp/B0' }, { id: 'x', buyUrl: '/checkout/amazon-b0x' }]) assert.equal(C.esGuardadoDeAmazon(g), true);
  for (const g of [{ id: 'ali-1', buyUrl: '/checkout/ali-1', store: 'amazon' }, {}, null]) assert.equal(C.esGuardadoDeAmazon(g), false);
});

test('ninguna página pinta `product.price` de una ficha sin pasar por la política', () => {
  const raiz = path.resolve(import.meta.dirname, '../../src');
  for (const f of ['components/ProductCard.astro', 'components/home/HomeProductCard.astro', 'components/ComparisonTable.astro', 'pages/herramientas/comparador.astro', 'pages/checkout/[id].astro', 'pages/producto/[slug].astro']) {
    const s = fs.readFileSync(path.join(raiz, f), 'utf8'); assert.match(s, /textoPrecio\(/, f);
    for (const l of s.split('\n').filter((x) => /formatCurrency\((?:product|p|baseProduct|alternativeVerdict\.product)\.price\)/.test(x))) assert.match(l, /oculto|class="price-main"/, `${f}: ${l.trim().slice(0, 120)}`);
  }
  // Los módulos que leen datos completos son internos y están contados: si aparece otro, revisar que no publique.
  const usan = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const x = path.join(d, e.name); if (e.isDirectory()) walk(x); else if (/\.(ts|astro)$/.test(e.name) && /(?:getCatalogProducts|findCatalogProduct)Interno/.test(fs.readFileSync(x, 'utf8'))) usan.push(path.relative(raiz, x).replace(/\\/g, '/')); } }; walk(raiz);
  assert.deepEqual(usan.sort(), ['lib/automationApply.ts', 'lib/catalog.ts', 'lib/comercio/mantenimiento.ts', 'lib/marketingAudience.ts', 'lib/marketingEmail.ts', 'lib/marketingInsights.ts', 'lib/priceAlertCenter.ts', 'lib/priceAlerts.ts', 'lib/radarStore.ts', 'lib/reminders.ts', 'lib/salesLedger.ts', 'lib/ventasAfiliados/store.ts', 'middleware.ts', 'pages/api/automation/v1/catalog.ts', 'pages/api/automation/v2/catalog.ts', 'pages/api/redirect.ts', 'pages/sitemap.xml.ts']);
});

test('historias publicadas: el texto fijo sobre una ficha de Amazon sale sin importe ni descuento; el de otra tienda no cambia', async () => {
  const { publicStories } = await import('../../src/lib/homeLayout/public.ts');
  const src = { products: new Map([['amazon-1', { id: 'amazon-1', title: 'Portátil', price: null, hasImage: true, inStock: null, network: 'amazon', category: '', linkStatus: '' }], ['ali-9', { id: 'ali-9', title: 'Cable', price: 3, hasImage: true, inStock: true, network: 'aliexpress', category: '', linkStatus: '' }]]), categories: new Map(), retired: new Set(), sections: new Map(), networks: new Map(), campaigns: new Map(), status: {} };
  const pantalla = (id, title, text, target) => ({ id, image: 'https://img.example.com/a.jpg', title, text, buttonLabel: 'Ver producto', link: { type: 'product', target }, duration: 7 });
  const historia = { id: 'h', name: 'H', status: 'publicada', screens: [
    pantalla('a', 'Portátil de 14 pulgadas', '389,99 € en Amazon · Portátiles · precio del 07/11/2026', 'amazon-1'),
    pantalla('b', 'Portátil de 14 pulgadas', '−20 % verificado: 389,99 € (antes 489,99 €)', 'amazon-1'),
    pantalla('c', 'Cable USB', '3,00 € en AliExpress · precio del 26/12/2026', 'ali-9'),
  ] };
  const antes = JSON.stringify(historia);
  const [s] = publicStories([historia], src, () => true);
  assert.deepEqual(s.screens.map((x) => x.text), [undefined, undefined, '3,00 € en AliExpress · precio del 26/12/2026']);
  assert.ok(s.screens.every((x) => x.title && x.href), 'conservan título y enlace');
  assert.equal(JSON.stringify(historia), antes, 'lo guardado no cambia');
});
