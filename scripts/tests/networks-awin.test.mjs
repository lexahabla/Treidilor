// Grupo 2 · Awin: programas unidos (Publisher API), lista de feeds, categoría de origen neutra
// (nunca «Awin»), diagnóstico de cobertura y fallos → [] + estado. Fetch simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-net-awin-');
const CLAVE_FEED = 'clavefeedNODEBESALIR';
const TOKEN = 'tokenpublisherNODEBESALIR';
const FEED_URL = `https://productdata.awin.com/datafeed/download/apikey/${CLAVE_FEED}/fid/1/format/csv/`;
process.env.AWIN_FEED_URL = FEED_URL;
delete process.env.AWIN_PUBLISHER_ID;
delete process.env.AWIN_API_TOKEN;
delete process.env.AWIN_PRODUCT_FEED_API_KEY;

const awin = await import('../../src/lib/networks/connectors/awin.ts');
const { AwinConnector, listarProgramasAwin, listarFeedsProductoAwin, diagnosticarFeedAwin, mapearFilaAwin, AWIN_SIN_CATEGORIA } = awin;
const { obtenerEstado, buscarConEstado } = await import('../../src/lib/networks/estado.ts');

const realFetch = globalThis.fetch;
const logs = [];
for (const nivel of ['log', 'warn', 'error']) console[nivel] = (...a) => logs.push(a.map(String).join(' '));
test.after(() => { globalThis.fetch = realFetch; });

// Feed SINTÉTICO con la forma de Create-a-Feed: 2 anunciantes, uno sin columna de categoría rellena.
const FEED_CSV = [
  'aw_product_id,product_name,aw_deep_link,merchant_deep_link,search_price,currency,merchant_name,merchant_id,merchant_category,category_name,brand_name',
  '1,Licencia Office prueba,https://www.awin1.com/pclick.php?p=1,https://tienda-a.example/p1,19.90,EUR,Tienda Software,101,Software > Ofimática,,Marca A',
  '2,Antivirus prueba,https://www.awin1.com/pclick.php?p=2,https://tienda-a.example/p2,9.90,EUR,Tienda Software,101,Software > Seguridad,,Marca B',
  '3,Detergente prueba,https://www.awin1.com/pclick.php?p=3,https://tienda-b.example/p3,4.50,EUR,Droguería Prueba,202,,,Marca C',
  '4,Fila rota sin enlace,,,1.00,EUR,Droguería Prueba,202,,,',
].join('\n') + '\n';

function simularFeed(csv = FEED_CSV, status = 200) {
  const urls = [];
  globalThis.fetch = async (url, init = {}) => {
    urls.push({ url: String(url), init });
    return new Response(csv, { status });
  };
  return urls;
}

test('fila sin categoría → categoriaOrigen null y categoría neutra (nunca «Awin»)', () => {
  const p = mapearFilaAwin({ aw_product_id: '9', product_name: 'X', aw_deep_link: 'https://www.awin1.com/x', search_price: '3', merchant_name: 'M' });
  assert.equal(p.categoriaOrigen, null);
  assert.equal(p.category, AWIN_SIN_CATEGORIA);
  assert.notEqual(p.category, 'Awin');
  const q = mapearFilaAwin({ aw_product_id: '9', product_name: 'X', aw_deep_link: 'https://www.awin1.com/x', search_price: '3', merchant_category: 'Hogar > Limpieza', category_name: 'Household' });
  assert.equal(q.categoriaOrigen, 'Hogar > Limpieza', 'la categoría del anunciante manda sobre la de Awin');
  assert.equal(q.category, 'Hogar');
});

test('feed directo (AWIN_FEED_URL actual): productos reales con anunciante, mercado y categoría de origen', async () => {
  simularFeed();
  const productos = await new AwinConnector().searchCanonical({ limit: 50 });
  assert.equal(productos.length, 3, 'la fila sin enlace se descarta');
  const sw = productos.find((p) => p.externalId === '1');
  assert.equal(sw.anunciante, 'Tienda Software');
  assert.equal(sw.categoriaOrigen, 'Software > Ofimática');
  assert.equal(sw.brand, 'Marca A');
  assert.equal(sw.mercado, 'ES');
  assert.equal(sw.envioAMercado, null);
  const dr = productos.find((p) => p.externalId === '3');
  assert.equal(dr.categoriaOrigen, null);
  assert.ok(productos.every((p) => p.category !== 'Awin' && !p.estimated));
  assert.equal(obtenerEstado('awin').estado, 'ok');
});

test('diagnóstico de cobertura: anunciantes, categorías, sin categoría y avisos', async () => {
  simularFeed();
  const d = await diagnosticarFeedAwin();
  assert.equal(d.ok, true);
  assert.equal(d.origen, 'feed_directo');
  assert.equal(d.filas, 4);
  assert.equal(d.productosValidos, 3);
  assert.equal(d.filasDescartadas, 1);
  assert.deepEqual(d.anunciantes.map((a) => [a.nombre, a.productos, a.sinCategoria]), [['Tienda Software', 2, 0], ['Droguería Prueba', 1, 1]]);
  assert.deepEqual(d.anunciantes[0].categorias.map((c) => c.nombre).sort(), ['Software > Ofimática', 'Software > Seguridad']);
  assert.ok(d.columnasCategoria.includes('merchant_category'));
  assert.ok(d.avisos.some((a) => /Droguería Prueba/.test(a)));
  assert.ok(d.avisos.some((a) => /sólo cubre 2 anunciante/.test(a)));
  assert.ok(!JSON.stringify(d).includes(CLAVE_FEED), 'el diagnóstico no expone la URL con la clave');
});

test('programas unidos: GET /publishers/{id}/programmes?relationship=joined&countryCode=ES con Bearer en cabecera', async () => {
  const r0 = await listarProgramasAwin();
  assert.equal(r0.ok, false, 'sin Publisher ID/API Token no se inventan programas');
  process.env.AWIN_PUBLISHER_ID = '123456';
  process.env.AWIN_API_TOKEN = TOKEN;
  const llamadas = [];
  globalThis.fetch = async (url, init) => {
    llamadas.push({ url: String(url), init });
    return new Response(JSON.stringify([
      { id: 101, name: 'Tienda Software', currencyCode: 'EUR', primaryRegion: { name: 'Spain', countryCode: 'ES' }, primarySector: 'Software', linkStatus: 'active', validDomains: [{ domain: 'tienda-a.example' }] },
    ]), { status: 200 });
  };
  const r = await listarProgramasAwin({ pais: 'es' });
  const u = new URL(llamadas[0].url);
  assert.equal(u.origin + u.pathname, 'https://api.awin.com/publishers/123456/programmes');
  assert.equal(u.searchParams.get('relationship'), 'joined');
  assert.equal(u.searchParams.get('countryCode'), 'ES');
  assert.ok(!llamadas[0].url.includes(TOKEN), 'el token no va en la URL');
  assert.equal(llamadas[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(r.ok, true);
  assert.deepEqual(r.programas[0], { id: '101', nombre: 'Tienda Software', pais: 'ES', region: 'Spain', moneda: 'EUR', sector: 'Software', estado: null, estadoEnlace: 'active', dominios: ['tienda-a.example'], urlWeb: null });
  globalThis.fetch = async () => new Response('{}', { status: 401 });
  const r401 = await listarProgramasAwin();
  assert.equal(r401.ok, false);
  assert.match(r401.motivo, /rechazó/);
});

test('lista de feeds (productdata) y búsqueda sin AWIN_FEED_URL: sólo feeds de anunciantes unidos', async () => {
  delete process.env.AWIN_FEED_URL;
  process.env.AWIN_PRODUCT_FEED_API_KEY = CLAVE_FEED;
  const LISTA = [
    'Advertiser ID,Advertiser Name,Primary Region,Membership Status,Feed ID,Feed Name,Language,Vertical,Last Imported,Last Checked,No of products,URL',
    `101,Tienda Software,ES,active,11,Feed SW,es,Retail,2026-11-29,2026-11-29,2,https://productdata.awin.com/datafeed/download/apikey/${CLAVE_FEED}/fid/11/`,
    `303,Tienda No Unida,ES,not joined,33,Feed NU,es,Retail,,,50,https://productdata.awin.com/datafeed/download/apikey/${CLAVE_FEED}/fid/33/`,
  ].join('\n') + '\n';
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/datafeed/list/')) return new Response(LISTA, { status: 200 });
    return new Response(FEED_CSV, { status: 200 });
  };
  const lista = await listarFeedsProductoAwin();
  assert.equal(lista.ok, true);
  assert.deepEqual(lista.feeds.map((f) => [f.anunciante, f.unido, f.productos]), [['Tienda Software', true, 2], ['Tienda No Unida', false, 50]]);
  const productos = await new AwinConnector().searchCanonical({ query: 'antivirus' });
  assert.equal(productos.length, 1);
  assert.ok(!urls.some((u) => u.includes('/fid/33/')), 'no descarga feeds de anunciantes no unidos');
  assert.ok(!urls.some((u) => u.includes('awin_product_feed_api_key=')), 'no duplica la clave en URLs que ya la traen');
});

test('Publisher API caída → [] + estado error (sin filas de respaldo)', async () => {
  delete process.env.AWIN_PRODUCT_FEED_API_KEY;
  globalThis.fetch = async () => new Response('fallo', { status: 500 });
  const r = await new AwinConnector().searchCanonical({ query: 'x' });
  assert.deepEqual(r, []);
  assert.equal(obtenerEstado('awin').estado, 'error');
  const ui = await new AwinConnector().search({ query: 'x' });
  assert.deepEqual(ui, []);
  const { productos } = await buscarConEstado(new AwinConnector(), { query: 'x' });
  assert.deepEqual(productos, []);
});

test('ningún secreto en logs ni estados', () => {
  const todo = logs.join('\n') + JSON.stringify(obtenerEstado('awin'));
  assert.ok(!todo.includes(CLAVE_FEED));
  assert.ok(!todo.includes(TOKEN));
});
