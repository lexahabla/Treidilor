// Catálogo unificado con Amazon: permisos separados, búsqueda desde el panel, contenido que caduca y alta oculta. SIN RED: todo simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, apiRequest, jsonOf, mockFetch, readCatalog, setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-catalogo-unificado-');
for (const k of Object.keys(process.env)) if (/^(PUBLIC_)?(AMAZON|EBAY|ALIEXPRESS|AWIN|CJ|ADMITAD)_/.test(k)) delete process.env[k];
Object.assign(process.env, { AMAZON_CREATORS_ORIGEN: 'entorno', AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.prueba', AMAZON_CREATORS_CREDENTIAL_SECRET: 'secreto-NO-REAL', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.2', AMAZON_ASSOCIATE_TAG: 'tradylor-21' });
fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify([
  { id: 'c1', name: 'Sonido', slug: 'sonido', parentId: null }, { id: 's1', name: 'Auriculares', slug: 'auriculares', parentId: 'c1' },
  { id: 'c2', name: 'Hogar', slug: 'hogar', parentId: null }, { id: 's2', name: 'Cocina', slug: 'cocina', parentId: 'c2' },
]));
fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, reservaProgramadaApi: 70 }));

const { puertaAmazon, permisosAmazon } = await import('../../src/lib/networks/amazon/puertas.ts');
const { AlmacenContenido } = await import('../../src/lib/networks/amazon/contenido.ts');
const { leerEntradaAmazon } = await import('../../src/utils/amazon.ts');
const { getConnector } = await import('../../src/lib/networks/index.ts');
const { buscarConEstado } = await import('../../src/lib/networks/estado.ts');
const { esAltaOculta } = await import('../../src/lib/altaOculta.ts');
const { getCatalogProducts } = await import('../../src/lib/catalog.ts');
const ruta = await import('../../src/pages/api/admin/catalog/index.ts');
const rutaAlta = await import('../../src/pages/api/admin/catalog/alta-oculta.ts');
const cookie = await adminCookie();

const CACHE = path.join(dir, 'affiliate-catalog.json');
const J = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
const asin = (n) => `B0SIM${String(n).padStart(5, '0')}`;
const item = (a) => ({
  asin: a, detailPageURL: `https://www.amazon.es/Titulo-largo/dp/${a}?tag=tradylor-21&linkCode=osi&th=1&psc=1`,
  itemInfo: { title: { displayValue: `Producto ${a}` } }, images: { primary: { large: { url: `https://m.media-amazon.com/${a}.jpg` } } },
  offersV2: { listings: [{ isBuyBoxWinner: true, price: { money: { amount: 25, currency: 'EUR' } }, availability: { type: 'IN_STOCK' }, merchantInfo: { name: 'V', id: 'V1' } }] },
});
/** Amazon simulado: 24 resultados por búsqueda. Devuelve los cuerpos de las consultas. */
function amazon() {
  const vistas = [];
  const restore = mockFetch(async (u, init) => {
    if (String(u).includes('/auth/o2/token')) return J({ access_token: 't', expires_in: 3600 });
    if (!String(u).includes('creatorsapi.amazon')) throw new Error(`red no permitida: ${u}`);
    const c = JSON.parse(init.body);
    vistas.push(c);
    if (c.itemIds) return J({ itemsResult: { items: c.itemIds.map(item) } });
    const p = c.itemPage ?? 1;
    return J({ searchResult: { totalResultCount: 24, items: Array.from({ length: p >= 3 ? 4 : 10 }, (_, i) => item(asin((p - 1) * 10 + i + 1))) } });
  });
  return { vistas, restore };
}
const post = async (body) => jsonOf(await ruta.POST({ request: apiRequest('/api/admin/catalog', { cookie, body }) }));
const get = async () => jsonOf(await ruta.GET({ request: apiRequest('/api/admin/catalog', { method: 'GET', cookie }) }));
const quitar = async (body) => ruta.DELETE({ request: apiRequest('/api/admin/catalog', { method: 'DELETE', cookie, body }) });
const alta = async (body) => jsonOf(await rutaAlta.POST({ request: apiRequest('/api/admin/catalog/alta-oculta', { cookie, body: { network: 'amazon', categoryId: 'c1', subcategoryId: 's1', ...body } }) }));
const abrir = (...v) => v.forEach((k) => { process.env[`AMAZON_CREATORS_${k}`] = 'true'; });
const cerrar = () => ['CONSULTA_MANUAL', 'ALTA_OCULTA', 'CATALOGO', 'APROBACION_ESCRITA', 'DESCUBRIMIENTO'].forEach((k) => delete process.env[`AMAZON_CREATORS_${k}`]);
const amazonDe = (r) => r.products.filter((p) => p.network === 'amazon');

test('permisos: los doce cerrados por defecto, sólo «true» abre y ninguno abre otro', () => {
  assert.deepEqual(Object.entries(permisosAmazon({})).filter(([, p]) => p.abierta), []);
  assert.equal(Object.keys(permisosAmazon({})).length, 12);
  assert.equal(puertaAmazon('consulta_manual', { AMAZON_CREATORS_CONSULTA_MANUAL: '1' }).abierta, false);
  const abiertos = (env) => Object.entries(permisosAmazon(env)).filter(([, p]) => p.abierta).map(([k]) => k);
  assert.deepEqual(abiertos({ AMAZON_CREATORS_CONSULTA_MANUAL: 'true' }), ['consulta_manual']);
  assert.deepEqual(abiertos({ AMAZON_CREATORS_ALTA_OCULTA: 'true' }), ['alta_oculta']);
  assert.deepEqual(abiertos({ AMAZON_CREATORS_CATALOGO: 'true' }), []);
  for (const [v, p] of [['OFERTAS', 'ofertas'], ['IMAGENES', 'imagenes'], ['PUBLICACION', 'publicacion'], ['ACTUALIZACION', 'actualizacion'], ['ENLACES', 'enlaces'], ['HEREDADAS', 'heredadas']]) assert.deepEqual(abiertos({ [`AMAZON_CREATORS_${v}`]: 'true' }), [p]);
  assert.deepEqual(abiertos({ AMAZON_CREATORS_IMAGENES_LISTADOS: 'true' }), [], 'los listados necesitan además las fotos');
  // La aprobación escrita no es un interruptor general: por sí sola no abre nada y sólo la piden los dos usos que acumulan.
  assert.deepEqual(abiertos({ AMAZON_CREATORS_APROBACION_ESCRITA: 'true' }), []);
  const todoSinAprobacion = Object.fromEntries(['CONSULTA_MANUAL', 'ALTA_OCULTA', 'PUBLICACION', 'ACTUALIZACION', 'ENLACES', 'IMAGENES', 'IMAGENES_LISTADOS', 'OFERTAS', 'HEREDADAS', 'CATALOGO', 'DESCUBRIMIENTO'].map((k) => [`AMAZON_CREATORS_${k}`, 'true']));
  assert.deepEqual(Object.entries(permisosAmazon(todoSinAprobacion)).filter(([, p]) => !p.abierta).map(([k]) => k), ['movil', 'sincronizacion_masiva', 'descubrimiento']);
});

test('entrada: palabras, ASIN y URL de amazon.es; otros países y enlaces cortos se rechazan', () => {
  assert.deepEqual(leerEntradaAmazon('smartwatch'), { palabras: 'smartwatch' });
  assert.deepEqual(leerEntradaAmazon('b01exdg2mo'), { asins: ['B01EXDG2MO'] });
  assert.deepEqual(leerEntradaAmazon('https://www.amazon.es/x/dp/B01EXDG2MO?tag=otro-21, B0FPM6W6DB'), { asins: ['B01EXDG2MO', 'B0FPM6W6DB'] });
  assert.throws(() => leerEntradaAmazon('https://www.amazon.de/dp/B01EXDG2MO'), /amazon\.es/);
  assert.throws(() => leerEntradaAmazon('https://amzn.to/abc123'), /cortos/);
});

test('contenido: la oferta caduca a la hora y la ficha a las 24 h, borradas de verdad', () => {
  const a = new AlmacenContenido(), h = 3_600_000;
  a.guardar([{ asin: 'B0SIM00001', titulo: 'x', precio: 10, moneda: 'EUR', disponibilidad: 'in_stock' }], 0);
  assert.equal(a.vigentes(h - 1)[0].item.precio, 10);
  const trasUnaHora = a.vigentes(h)[0];
  assert.equal(trasUnaHora.item.precio, undefined);
  assert.equal(trasUnaHora.item.disponibilidad, 'unknown');
  assert.equal(trasUnaHora.item.titulo, 'x');
  assert.equal(a.vigentes(24 * h).length, 0);
  assert.equal(a.olvidar(), 0);
});

test('G10 · permiso cerrado: explica qué falta, no llama a Amazon y no finge éxito', async () => {
  cerrar();
  const s = amazon();
  try {
    const r = await post({ networkId: 'amazon', query: 'auriculares' });
    assert.equal(r.ok, false);
    assert.equal(r.recibidos, 0);
    assert.equal(r.estados[0].estado, 'desactivada');
    assert.match(r.estados[0].motivo, /AMAZON_CREATORS_CONSULTA_MANUAL=true/);
    const sinTexto = await post({ networkId: 'amazon' });
    assert.match(sinTexto.estados[0].motivo, /Escribe palabras, un ASIN o una URL/);
    for (const x of [r, sinTexto]) assert.doesNotMatch(JSON.stringify([x.estados, x.message]), /AMAZON_CREATORS_CATALOGO|APROBACION_ESCRITA/, 'buscar a mano no exige la importación masiva');
    assert.equal(s.vistas.length, 0);
  } finally { s.restore(); }
});

test('G01-G05 · la búsqueda llega a Amazon, se normaliza, aparece en la lista y pagina; nada se escribe en disco', async () => {
  cerrar(); abrir('CONSULTA_MANUAL');
  const s = amazon();
  try {
    const r = await post({ networkId: 'amazon', query: 'auriculares', minPrice: 10, maxPrice: 90 });
    assert.equal(r.ok, true);
    assert.equal(s.vistas[0].keywords, 'auriculares');
    assert.equal(s.vistas[0].partnerTag, 'tradylor-21');
    assert.equal(r.claves.length, 10);
    const p = amazonDe(r)[0];
    assert.equal(p.externalId, asin(1));
    assert.equal(p.price, 25);
    assert.ok(Date.parse(p.caducaEn) > Date.now());
    assert.equal(r.paginacion.hayMas, true);
    const p2 = await post({ networkId: 'amazon', query: 'auriculares', page: 2 });
    assert.equal(amazonDe(p2).length, 20);
    const p3 = await post({ networkId: 'amazon', query: 'auriculares', page: 3 });
    assert.equal(amazonDe(p3).length, 24);
    assert.equal(p3.paginacion.hayMas, false);
    assert.equal(amazonDe(await get()).length, 24, 'siguen al recargar');
    assert.equal(fs.existsSync(CACHE), false);
    await buscarConEstado(getConnector('amazon'), { query: 'x', uso: 'descubrimiento' }).then((d) => assert.equal(d.estado.estado, 'desactivada'));
    await buscarConEstado(getConnector('amazon'), { query: 'x' }).then((d) => assert.equal(d.estado.estado, 'desactivada'));
    assert.equal(s.vistas.length, 3, 'la consulta manual no abre ni el descubrimiento ni la sincronización general');
  } finally { s.restore(); }
});

test('sin texto y sin subcategorías que explorar: dice que hay que escribir una búsqueda, sin llamar a Amazon', async () => {
  const s = amazon();
  try {
    const r = await post({ networkId: 'amazon' });
    assert.equal(r.recibidos, 0);
    assert.match(r.estados[0].motivo, /escribe palabras, un ASIN o una URL/);
    assert.equal(s.vistas.length, 0);
  } finally { s.restore(); }
});

test('G08 · alta oculta con el permiso cerrado: simula y no escribe', async () => {
  const r = await alta({ externalIds: [asin(1), asin(2), 'B0NOESTA00'] });
  assert.equal(r.simulado, true);
  assert.equal(r.fichas.length, 2);
  assert.equal(r.rechazados.length, 1);
  assert.equal(readCatalog(dir).length, 0);
});

test('G07-G08 · alta oculta abierta: ficha retirada, sin contenido de Amazon, con atribución y categoría; repetir no duplica', async () => {
  abrir('ALTA_OCULTA');
  const mal = await alta({ externalIds: [asin(1)], subcategoryId: 's2' });
  assert.equal(mal.success, false);
  const r = await alta({ externalIds: [asin(1), asin(2)] });
  assert.equal(r.simulado, false);
  const fichas = readCatalog(dir);
  assert.equal(fichas.length, 2);
  const f = fichas.find((x) => x.asin === asin(1));
  assert.deepEqual([f.category_id, f.subcategory_id, f.price, f.image, f.description], ['c1', 's1', 0, '', '']);
  assert.ok(esAltaOculta(f));
  assert.doesNotMatch(JSON.stringify(f), /media-amazon|Titulo-largo|"Producto B0/);
  const u = new URL(f.affiliateUrl);
  assert.equal(u.pathname, `/dp/${asin(1)}`);
  assert.equal(u.searchParams.get('tag'), 'tradylor-21');
  assert.equal(u.search, '?tag=tradylor-21', 'enlace propio: el de la API caduca a las 24 h y no se guarda');
  assert.equal(getCatalogProducts().length, 0, 'no se sirve en la tienda');
  const otra = await alta({ externalIds: [asin(1)] });
  assert.equal(otra.duplicados.length, 1);
  assert.equal(readCatalog(dir).length, 2);
});

test('el mantenimiento diario no publica ni vigila una ficha oculta, y la IA no la recibe', async () => {
  const { ejecutarMantenimiento } = await import('../../src/lib/comercio/mantenimiento.ts');
  const { leerVigilados } = await import('../../src/lib/comercio/reverificacion.ts');
  await ejecutarMantenimiento({ actor: 'prueba' });
  const f = readCatalog(dir).filter((p) => p.asin);
  assert.equal(f.length, 2);
  assert.ok(f.every(esAltaOculta));
  assert.deepEqual(Object.keys(leerVigilados()), []);
  const { POST } = await import('../../src/pages/api/admin/enrich-bulk.ts');
  const s = mockFetch(async () => { throw new Error('no se debe llamar a ninguna IA'); });
  try { await POST({ request: apiRequest('/api/admin/enrich-bulk', { cookie, body: { ids: f.map((p) => p.id), productIds: f.map((p) => p.id), confirm: true } }) }); } finally { s(); }
  assert.ok(readCatalog(dir).filter((p) => p.asin).every((p) => esAltaOculta(p) && p.description === ''));
});

test('quitar: por clave en cualquier red; una lista mal formada no vacía el catálogo', async () => {
  fs.writeFileSync(CACHE, JSON.stringify({ syncedAt: new Date().toISOString(), products: ['1', '2'].map((n) => ({ network: 'ebay', externalId: `v1|${n}|0`, title: `eBay ${n}`, price: 10, currency: 'EUR', affiliateUrl: `https://www.ebay.es/itm/${n}`, imageUrl: '' })) }));
  assert.equal((await quitar({ claves: 'todo' })).status, 400);
  assert.equal((await quitar({ claves: [] })).status, 400);
  const r = await jsonOf(await quitar({ claves: ['ebay:v1|1|0', `amazon:${asin(3)}`] }));
  assert.equal(r.deleted, 2);
  assert.equal(r.products.filter((p) => p.network === 'ebay').length, 1);
  assert.equal(amazonDe(r).length, 23);
});

test('cerrar la consulta manual borra lo que hubiera en memoria', async () => {
  cerrar();
  assert.equal(amazonDe(await get()).length, 0);
  abrir('CONSULTA_MANUAL');
  assert.equal(amazonDe(await get()).length, 0);
  cerrar();
});

test('sin sesión: ninguna ruta responde', async () => {
  for (const r of [ruta.POST, ruta.GET, ruta.DELETE, rutaAlta.POST]) assert.equal((await r({ request: apiRequest('/x', { body: {} }) })).status, 401);
});
