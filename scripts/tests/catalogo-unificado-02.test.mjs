// Catálogo unificado 02: ofertas múltiples, datos desconocidos, departamentos, caducidad en el navegador, cupo y fotos de paso. SIN RED.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, apiRequest, jsonOf, mockFetch, setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-catalogo-unificado-02-');
for (const k of Object.keys(process.env)) if (/^(PUBLIC_)?(AMAZON|EBAY|ALIEXPRESS|AWIN|CJ|ADMITAD)_/.test(k)) delete process.env[k];
Object.assign(process.env, { AMAZON_CREATORS_ORIGEN: 'entorno', AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.prueba', AMAZON_CREATORS_CREDENTIAL_SECRET: 'secreto-NO-REAL', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.2', AMAZON_ASSOCIATE_TAG: 'tradylor-21', AMAZON_IMAGENES_OCULTAS: 'true' });
const CASCOS = 'motor-movilidad--cascos-y-equipamiento-motorista';
fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify([
  { id: 'motor-movilidad', name: 'Motor y movilidad', slug: 'motor-movilidad', parentId: null },
  { id: CASCOS, name: 'Cascos y equipamiento motorista', slug: 'cascos-y-equipamiento-motorista', parentId: 'motor-movilidad' },
]));
fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, reservaProgramadaApi: 70 }));
const ficha = (n) => ({ id: `amazon-b0pub0000${n}`, title: `Ficha publicada ${n}`, slug: `ficha-${n}`, description: 'x', price: 10, image: `https://m.media-amazon.com/${n}.jpg`, category: 'Motor y movilidad', category_id: 'motor-movilidad', merchant: 'Amazon', network: 'amazon', asin: `B0PUB0000${n}`, affiliateUrl: `https://www.amazon.es/dp/B0PUB0000${n}?tag=tradylor-21`, pros: [], cons: [] });
fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify([ficha(1), ficha(2)]));

const { leerItem, masBarataRecibida } = await import('../../src/lib/networks/amazon/items.ts');
const { AmazonProductAdapter } = await import('../../src/lib/networks/connectors/adapters/amazonProductAdapter.ts');
const { canonicalToUnified } = await import('../../src/lib/networks/connectors/base.ts');
const F = await import('../../src/utils/aliCatalogFilters.ts');
const { DEPARTAMENTOS, departamentoAmazon } = await import('../../src/lib/networks/amazon/categorias.ts');
const { terminosPara } = await import('../../src/lib/taxonomia/busquedas.ts');
const { TAXONOMIA } = await import('../../src/lib/taxonomia/arbol.ts');
const { consumoApiDelDia, leerEstado, registrarConsumoApi } = await import('../../src/lib/abastecimiento/estado.ts');
const { cargarPolitica } = await import('../../src/lib/abastecimiento/politica.ts');
const { cupoAmazon } = await import('../../src/lib/networks/amazon/cupo.ts');
const { atributosImagenOficial } = await import('../../src/lib/imagenesAmazon.ts');
const ruta = await import('../../src/pages/api/admin/catalog/index.ts');
const rutaImagenes = await import('../../src/pages/api/amazon/imagenes.ts');
const cookie = await adminCookie();

const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const oferta = (o = {}) => ({ isBuyBoxWinner: false, condition: { value: 'New' }, price: { money: { amount: 30, currency: 'EUR' } }, availability: { type: 'IN_STOCK' }, merchantInfo: { name: 'Tienda', id: 'A1' }, ...o });
const crudo = (listings, a = 'B0SIM00001') => ({ asin: a, detailPageURL: `https://www.amazon.es/T/dp/${a}?tag=tradylor-21&linkCode=osi`, itemInfo: { title: { displayValue: `Producto ${a}` } }, images: { primary: { large: { url: `https://m.media-amazon.com/${a}.jpg` } } }, offersV2: { listings } });
const unificado = (listings) => canonicalToUnified(new AmazonProductAdapter('tradylor-21').adaptSingle(leerItem(crudo(listings))));
function amazon(responder = (c) => J(c.itemIds ? { itemsResult: { items: c.itemIds.map((a) => crudo([oferta({ isBuyBoxWinner: true })], a)) } } : { searchResult: { totalResultCount: 30, items: Array.from({ length: 10 }, (_, i) => crudo([oferta({ isBuyBoxWinner: true })], `B0${String(c.keywords.length).padStart(3, '0')}${String((c.itemPage ?? 1) * 100 + i).padStart(5, '0')}`)) } })) {
  const vistas = [];
  const restore = mockFetch(async (u, init) => {
    if (String(u).includes('/auth/o2/token')) return J({ access_token: 't', expires_in: 3600 });
    if (!String(u).includes('creatorsapi.amazon')) throw new Error(`red no permitida: ${u}`);
    const c = JSON.parse(init.body); vistas.push(c); return responder(c);
  });
  return { vistas, restore };
}
const post = async (body) => jsonOf(await ruta.POST({ request: apiRequest('/api/admin/catalog', { cookie, body }) }));
const gastadas = () => consumoApiDelDia(leerEstado().estado, new Date().toISOString().slice(0, 10));
const abrir = (v, si = true) => { if (si) process.env[`AMAZON_CREATORS_${v}`] = 'true'; else delete process.env[`AMAZON_CREATORS_${v}`]; };

/* ───────────── F4 · Normalización ───────────── */

test('sin vendedor declarado no se atribuye a Amazon; el Merchant ID se conserva', () => {
  const p = unificado([oferta({ merchantInfo: undefined })]);
  assert.equal(p.extra.Tienda, undefined);
  assert.equal(p.extra.Distribuidor, undefined);
  assert.doesNotMatch(JSON.stringify([p.extra['Oferta mostrada'], p.extra.Tienda]), /vendedor: Amazon/);
  const q = unificado([oferta({ merchantInfo: { name: 'Tienda Uno', id: 'A2XYZ' } })]);
  assert.equal(q.extra.Tienda, 'Tienda Uno');
  assert.equal(q.extra['ID tienda'], 'A2XYZ');
  assert.equal(unificado([oferta({ merchantInfo: { id: 'A9SINNOMBRE' } })]).extra['ID tienda'], 'A9SINNOMBRE');
  assert.match(q.extra['Envío y operador logístico'], /No los indica/);
});

test('desconocido no es agotado, ni 0 €, ni 0 %', () => {
  const p = unificado([]);
  assert.equal(p.availability, 'unknown');
  assert.equal(F.knownPrice(p), null);
  assert.equal(p.extra['Comisión (%)'], undefined);
  assert.equal(p.extra.Descuento, undefined);
  assert.deepEqual([F.commissionPct(p), F.commissionEur(p), F.discountPct(p)], [null, null, null]);
  assert.deepEqual([F.commissionPct({ commissionRate: 0 }), F.commissionEur({ price: 0, commissionRate: 7 }), F.commissionEur({ price: 20, commissionRate: 5 })], [null, null, 1]);
  assert.deepEqual([p.rating, p.reviewsCount], [undefined, undefined]);
});

test('los desconocidos van al final en los dos sentidos, y «en stock» sólo quita lo agotado', () => {
  const base = { network: 'x', title: 't', category: '', extra: {} };
  const l = [{ ...base, externalId: 'sin', price: 0, inStock: false, availability: 'unknown' }, { ...base, externalId: 'b', price: 5, inStock: true, availability: 'in_stock' }, { ...base, externalId: 'a', price: 9, inStock: false, availability: 'out_of_stock' }];
  const ids = (p) => F.filterAliCatalog(l, { ...F.defaultAliFilters(), ...p }).map((x) => x.externalId);
  assert.deepEqual(ids({ sortBy: 'precio', sortDir: 'asc' }), ['b', 'a', 'sin']);
  assert.deepEqual(ids({ sortBy: 'precio', sortDir: 'desc' }), ['a', 'b', 'sin']);
  assert.deepEqual(ids({ inStockOnly: true, sortBy: 'precio', sortDir: 'asc' }), ['b', 'sin']);
  assert.deepEqual(F.filterAliCatalog([{ ...base, externalId: 'viejo', price: 1, inStock: false }], { inStockOnly: true }), []);
});

/* ───────────── F5 · Ofertas ───────────── */

test('varias ofertas: la destacada manda aunque no sea la más barata, y el mínimo se dice que es de lo recibido', () => {
  const p = unificado([
    oferta({ price: { money: { amount: 25, currency: 'EUR' } }, merchantInfo: { name: 'Barata', id: 'B' } }),
    oferta({ isBuyBoxWinner: true, price: { money: { amount: 40, currency: 'EUR' } }, merchantInfo: { name: 'Destacada', id: 'D' } }),
    oferta({ condition: { value: 'Used', subCondition: 'Good' }, price: { money: { amount: 12, currency: 'EUR' } }, merchantInfo: { name: 'Usados', id: 'U' } }),
  ]);
  assert.equal(p.price, 40);
  assert.equal(p.extra.Tienda, 'Destacada');
  assert.match(p.extra['Oferta destacada'], /40,00.*Nuevo.*Destacada/);
  assert.match(p.extra['Nueva más barata recibida'], /25,00.*Barata/);
  assert.match(p.extra['Usada más barata recibida'], /12,00.*Usado.*Usados/);
  assert.match(p.extra['Ofertas recibidas'], /^3 .*no es el mínimo de Amazon/);
});

test('el mínimo excluye precios que no paga cualquiera, agotadas y monedas mezcladas', () => {
  const o = leerItem(crudo([
    oferta({ price: { money: { amount: 5, currency: 'EUR' } }, type: 'SUBSCRIBE_AND_SAVE' }),
    oferta({ price: { money: { amount: 6, currency: 'EUR' } }, dealDetails: { accessType: 'PRIME_EXCLUSIVE' } }),
    oferta({ price: { money: { amount: 7, currency: 'EUR' } }, violatesMAP: true }),
    oferta({ price: { money: { amount: 8, currency: 'EUR' } }, availability: { type: 'OUT_OF_STOCK' } }),
    oferta({ price: undefined }), oferta({ price: { money: { amount: 20, currency: 'EUR' } } }),
  ])).ofertas;
  assert.equal(masBarataRecibida(o, 'New').precio, 20);
  assert.equal(o[2].precio, undefined, 'con precio mínimo anunciado no se enseña el importe');
  assert.equal(masBarataRecibida(o, 'Used'), undefined);
  assert.equal(masBarataRecibida([...o, { destacada: false, disponibilidad: 'in_stock', condicion: 'New', precio: 1, moneda: 'USD' }], 'New'), undefined);
});

test('sin oferta destacada se dice, y una reserva no es ni en stock ni agotada', () => {
  const p = unificado([oferta({ availability: { type: 'PREORDER' } })]);
  assert.match(p.extra['Oferta mostrada'], /reserva.*no ha señalado ninguna como destacada/);
  assert.equal(p.availability, 'unknown');
});

/* ───────────── F3 · Categorías ───────────── */

test('departamentos: ids oficiales, sólo subcategorías que existen y las dudosas sin asignar', () => {
  const oficiales = 'All AmazonVideo Apparel Appliances Automotive Baby Beauty Books Computers DigitalMusic Electronics EverythingElse Fashion ForeignBooks GardenAndOutdoor GiftCards GroceryAndGourmetFood Handmade HealthPersonalCare HomeAndKitchen Industrial Jewelry KindleStore Lighting Luggage MobileApps MoviesAndTV Music MusicalInstruments OfficeProducts PetSupplies Shoes Software SportsAndOutdoors ToolsAndHomeImprovement ToysAndGames Vehicles VideoGames Watches'.split(' ');
  assert.ok(Object.keys(DEPARTAMENTOS).every((d) => oficiales.includes(d)));
  assert.equal(departamentoAmazon(CASCOS), 'Automotive');
  assert.equal(departamentoAmazon('motor-movilidad--patinetes-electricos'), undefined);
  assert.equal(departamentoAmazon('motor-movilidad'), undefined);
  assert.equal(departamentoAmazon('no-existe'), undefined);
  assert.ok(TAXONOMIA.filter((n) => n.nivel === 2 && departamentoAmazon(n.id)).length >= 60);
  assert.deepEqual(terminosPara('aliexpress', 'motor-movilidad--trail-adventure-y-touring'), []);
  assert.deepEqual(terminosPara('amazon', 'motor-movilidad--trail-adventure-y-touring'), ['moto trail']);
});

test('buscar para una subcategoría: sus términos, uno por página, en su departamento; con texto, el texto', async () => {
  abrir('CONSULTA_MANUAL');
  const s = amazon();
  try {
    const r = await post({ networkId: 'amazon', destino: CASCOS });
    assert.equal(r.ok, true);
    assert.deepEqual([s.vistas[0].keywords, s.vistas[0].searchIndex, s.vistas[0].itemPage], ['casco moto integral', 'Automotive', undefined]);
    assert.equal(r.claves.length, 10);
    assert.match(r.message, /«Cascos y equipamiento motorista».*Coche y moto/);
    assert.equal(r.estados[0].texto, 'casco moto integral');
    assert.equal(r.paginacion.hayMas, true);
    await post({ networkId: 'amazon', destino: CASCOS, page: 2 });
    assert.equal(s.vistas[1].keywords, terminosPara('amazon', CASCOS)[1]);
    await post({ networkId: 'amazon', destino: CASCOS, query: 'visera' });
    assert.deepEqual([s.vistas[2].keywords, s.vistas[2].searchIndex], ['visera', 'Automotive']);
    await post({ networkId: 'amazon', query: 'visera' });
    assert.equal(s.vistas[3].searchIndex, undefined);
    const mal = await ruta.POST({ request: apiRequest('/api/admin/catalog', { cookie, body: { destino: 'inventada' } }) });
    assert.equal(mal.status, 400);
    assert.equal(fs.existsSync(path.join(dir, 'affiliate-catalog.json')), false, 'nada de Amazon en disco');
  } finally { s.restore(); }
});

/* ───────────── F8 · Caducidad en la pestaña ───────────── */

test('la pestaña borra lo mismo que el servidor: la oferta a la hora y la ficha a las 24 h', () => {
  const ahora = Date.now(), h = 3_600_000;
  const p = { ...unificado([oferta({ isBuyBoxWinner: true })]), caducaEn: new Date(ahora + 24 * h).toISOString(), ofertaCaducaEn: new Date(ahora + h).toISOString() };
  const otro = { network: 'ebay', externalId: '1', price: 9, extra: { Tienda: 'v' } };
  const lista = [p, otro];
  assert.equal(F.caducarTemporales(lista, ahora), lista, 'sin caducidad, la misma lista');
  const [q, e] = F.caducarTemporales(lista, ahora + h);
  assert.equal(e, otro);
  const servidor = unificado([]);
  assert.deepEqual([q.price, q.originalPrice, q.availability, q.inStock], [0, undefined, 'unknown', false]);
  assert.deepEqual(Object.keys(q.extra).sort(), Object.keys(servidor.extra).sort());
  assert.doesNotMatch(JSON.stringify(q), /30,00|"Tienda"|A1/);
  const una = F.caducarTemporales([q, otro], ahora + 2 * h);
  assert.equal(una[0], q, 'no se repinta sin cambios');
  assert.deepEqual(F.caducarTemporales(lista, ahora + 24 * h), [otro]);
});

/* ───────────── F9 · Cupo y repetidas ───────────── */

test('la misma consulta no se repite, ni seguida ni a la vez, y el gasto queda anotado aparte del motor', async () => {
  const s = amazon();
  try {
    const antes = gastadas();
    await Promise.all([post({ networkId: 'amazon', query: 'repetida' }), post({ networkId: 'amazon', query: 'repetida' })]);
    const r = await post({ networkId: 'amazon', query: 'repetida' });
    assert.equal(r.claves.length, 10);
    assert.equal(s.vistas.length, 1);
    const d = gastadas();
    assert.equal(d.porRed.amazon - (antes.porRed.amazon ?? 0), 1);
    assert.equal(d.porOrigen.programado, 0);
    assert.ok(d.porTarea['manual:panel'] >= 1);
    await ruta.DELETE({ request: apiRequest('/api/admin/catalog', { method: 'DELETE', cookie, body: { claves: r.claves } }) });
    await post({ networkId: 'amazon', query: 'repetida' });
    assert.equal(s.vistas.length, 2, 'si se han quitado, se vuelve a pedir');
  } finally { s.restore(); }
});

test('varios ASIN se agrupan de 10 en 10', async () => {
  const s = amazon();
  try {
    const r = await post({ networkId: 'amazon', query: Array.from({ length: 12 }, (_, i) => `B0LOTE${String(i).padStart(4, '0')}`).join(' ') });
    assert.deepEqual(s.vistas.map((v) => v.itemIds.length), [10, 2]);
    assert.equal(r.claves.length, 12);
  } finally { s.restore(); }
});

test('429: no se insiste, se explica y la siguiente ni sale', async () => {
  const s = amazon(() => J({ message: 'x' }, 429));
  try {
    const r = await post({ networkId: 'amazon', query: 'limite' });
    assert.equal(r.ok, false);
    assert.equal(s.vistas.length, 1);
    await post({ networkId: 'amazon', query: 'limite otra' });
    assert.equal(s.vistas.length, 1);
  } finally { s.restore(); (await import('../../src/lib/networks/amazon/tokens.ts')).olvidarTokens(); }
});

test('cupo agotado: Amazon no se llama, se dice y la automatización no se para', async () => {
  const s = amazon();
  try {
    const { politica } = cargarPolitica();
    registrarConsumoApi('otra', cupoAmazon(), { global: politica.presupuestoApiDiario });
    assert.equal(cupoAmazon(), 0);
    const r = await post({ networkId: 'amazon', query: 'sin cupo' });
    assert.equal(r.ok, false);
    assert.match(r.estados[0].motivo, /agotado el cupo de hoy/);
    assert.equal(s.vistas.length, 0);
    assert.equal(leerEstado().estado.parada.activa, false);
  } finally { s.restore(); }
});

/* ───────────── F7 · Fotos oficiales de paso ───────────── */

test('fotos: cerradas por defecto (404, sin atributo y sin llamar)', async () => {
  const s = amazon();
  try {
    const r = await rutaImagenes.GET({ url: new URL('http://x/api/amazon/imagenes?asins=B0PUB00001') });
    assert.equal(r.status, 404);
    assert.deepEqual(atributosImagenOficial({ ...ficha(1), image: '/ilustraciones/producto-general.svg' }), {});
    assert.equal(s.vistas.length, 0);
  } finally { s.restore(); }
});

test('fotos con el permiso abierto: sólo fichas publicadas, un enlace con caducidad, sin repetir y sin tocar la ficha', async () => {
  fs.rmSync(path.join(dir, 'abastecimiento-estado.json'), { force: true });
  for (const f of fs.readdirSync(dir)) if (/estado/.test(f) && /abastecimiento/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  abrir('IMAGENES'); abrir('HEREDADAS'); // estas fichas no nacieron del alta oculta
  const antes = fs.readFileSync(path.join(dir, 'products.json'), 'utf8');
  const s = amazon();
  const pedir = async (a) => rutaImagenes.GET({ url: new URL(`http://x/api/amazon/imagenes?asins=${a}`), request: new Request('http://x/', { headers: { 'User-Agent': ua } }) });
  const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0'; let ua = PC;
  try {
    const r = await pedir('B0PUB00001,B0PUB00002,B0AJENO001');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const { imagenes } = await r.json();
    assert.deepEqual(Object.keys(imagenes).sort(), ['B0PUB00001', 'B0PUB00002']);
    assert.match(imagenes.B0PUB00001.url, /^https:\/\/m\.media-amazon\.com\//);
    const vida = Date.parse(imagenes.B0PUB00001.caducaEn) - Date.now();
    assert.ok(vida > 23.9 * 3_600_000 && vida <= 24 * 3_600_000);
    assert.deepEqual(s.vistas[0].itemIds.sort(), ['B0PUB00001', 'B0PUB00002']);
    assert.ok(!s.vistas[0].resources.some((x) => /offers/.test(x)), 'no pide precios');
    await pedir('B0PUB00001');
    assert.equal(s.vistas.length, 1);
    assert.deepEqual(atributosImagenOficial({ ...ficha(1), image: '/ilustraciones/producto-general.svg' }), { 'data-imagen-oficial': 'B0PUB00001' });
    assert.deepEqual(atributosImagenOficial({ ...ficha(1), image: '/ilustraciones/producto-general.svg' }, true), {}, 'en listados, la tarjeta lleva a nuestra ficha: interruptor propio');
    ua = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile'; assert.deepEqual(await (await pedir('B0PUB00001')).json(), { imagenes: {} }, 'en el móvil hace falta la aprobación de Amazon'); ua = PC;
    abrir('HEREDADAS', false); assert.deepEqual(await (await pedir('B0PUB00001')).json(), { imagenes: {} }, 'sin su permiso, las fichas anteriores no usan la API'); abrir('HEREDADAS');
    assert.deepEqual(atributosImagenOficial({ network: 'ebay', sourceId: 'B0PUB00001', image: '/ilustraciones/producto-general.svg' }), {});
    abrir('IMAGENES', false); abrir('HEREDADAS', false);
    assert.equal((await pedir('B0PUB00001')).status, 404);
    const { imagenesOficiales } = await import('../../src/lib/networks/amazon/imagenes.ts');
    assert.deepEqual(await imagenesOficiales(['B0PUB00001']), {}, 'cerrar el permiso las olvida');
    assert.equal(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), antes);
    for (const f of fs.readdirSync(dir)) if (f !== 'products.json') assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /media-amazon|Producto B0/, f);
  } finally { s.restore(); }
});

test('comercio que se enseña: ni «[object Object]» ni una empresa de transporte; los demás comercios, igual', async () => {
  const { comercioPublico, defaultFulfillmentFor } = await import('../../src/lib/merchant.ts');
  const A = { comercio: 'Amazon', gestor: 'Amazon' };
  assert.deepEqual(comercioPublico({ network: 'amazon', merchant: '[object Object]', fulfillmentProvider: 'Amazon Logistics' }), A);
  assert.deepEqual(comercioPublico({ network: 'amazon', merchant: 'Amazon', fulfillmentProvider: 'Amazon Logistics' }), A);
  assert.deepEqual(comercioPublico({ network: 'aliexpress', merchant: 'AliExpress' }), { comercio: 'AliExpress', gestor: 'AliExpress' });
  assert.deepEqual(comercioPublico({ network: 'awin', merchant: 'isinwheel', fulfillmentProvider: 'Vendido por TechStore' }), { comercio: 'isinwheel', gestor: 'Vendido por TechStore' });
  assert.deepEqual(comercioPublico({ network: 'ebay', merchant: '' }), { comercio: 'la tienda vendedora', gestor: 'la tienda vendedora' });
  assert.equal(defaultFulfillmentFor('Amazon'), 'Amazon', 'el operador logístico no se inventa');
});

test('fotos: el lote se completa con lo más visitado, sin adelantar lo que aún tiene vida de sobra', async (t) => {
  const { imagenesOficiales } = await import('../../src/lib/networks/amazon/imagenes.ts');
  abrir('IMAGENES', false); await imagenesOficiales([]);
  abrir('IMAGENES', true); abrir('APROBACION_ESCRITA');
  const s = amazon();
  try {
    await imagenesOficiales(['B0PUB00001']);
    await imagenesOficiales(['B0PUB00002']);
    assert.deepEqual(s.vistas.map((v) => v.itemIds), [['B0PUB00001'], ['B0PUB00002']], 'recién pedido, no se repite');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 23.5 * 3_600_000 });
    await imagenesOficiales(['B0PUB00002']);
    assert.deepEqual(s.vistas.at(-1).itemIds, ['B0PUB00002', 'B0PUB00001'], 'el otro, a punto de caducar, viaja en la misma llamada');
  } finally { s.restore(); abrir('IMAGENES', false); abrir('APROBACION_ESCRITA', false); }
});

test('pasada una hora la oferta deja de valer y se borra, aunque la ficha siga vigente', async () => {
  const { AlmacenContenido } = await import('../../src/lib/networks/amazon/contenido.ts');
  const a = new AlmacenContenido();
  const t0 = Date.parse('2026-12-27T10:00:00Z');
  a.guardar([leerItem(crudo([oferta({ isBuyBoxWinner: true })]))], t0);
  assert.equal(a.ofertaVigente(['B0SIM00001'], t0 + 59 * 60_000), true);
  assert.equal(a.ofertaVigente(['B0SIM00001'], t0 + 3_600_000), false, 'hay que volver a preguntar');
  assert.equal(a.ofertaVigente(['B0SIM00001', 'B0SIM00002'], t0), false, 'falta uno');
  const v = a.vigente('B0SIM00001', t0 + 3_600_000);
  assert.deepEqual([v.item.precio, v.item.vendedor, v.item.ofertas], [undefined, undefined, []]);
  assert.equal(a.vigente('B0SIM00001', t0 + 24 * 3_600_000), undefined);
});
