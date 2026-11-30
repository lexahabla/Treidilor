// Grupo 2 · Conectores reales de CJ Affiliate y Admitad (sustituyen al genérico con muestras).
// Forma de petición, cabeceras, normalización, mercado, errores → [] + estado. Fetch simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-net-cj-adm-');
const TOKEN_CJ = 'patcjNODEBESALIR';
const SECRETO_ADM = 'secretoadmitadNODEBESALIR';
for (const k of ['CJ_WEBSITE_ID', 'CJ_API_TOKEN', 'CJ_COMPANY_ID', 'ADMITAD_WEBSITE_ID', 'ADMITAD_CLIENT_ID', 'ADMITAD_CLIENT_SECRET', 'ADMITAD_API_TOKEN']) delete process.env[k];

const cj = await import('../../src/lib/networks/connectors/cj.ts');
const adm = await import('../../src/lib/networks/connectors/admitad.ts');
const { getConnector } = await import('../../src/lib/networks/index.ts');
const { obtenerEstado, buscarConEstado } = await import('../../src/lib/networks/estado.ts');

const realFetch = globalThis.fetch;
const logs = [];
for (const nivel of ['log', 'warn', 'error']) console[nivel] = (...a) => logs.push(a.map(String).join(' '));
test.after(() => { globalThis.fetch = realFetch; });

/* ----------------------------------- CJ ----------------------------------- */

test('CJ sin credenciales: validate() falla con motivo real (sin «fase 2») y la búsqueda da [] + sin_configurar', async () => {
  const c = getConnector('cj');
  assert.ok(c instanceof cj.CjConnector, 'CJ ya no usa el conector genérico');
  const v = await c.validate();
  assert.equal(v.ok, false);
  assert.doesNotMatch(v.message, /fase 2/);
  const { productos, estado } = await buscarConEstado(c, { query: 'x' });
  assert.deepEqual(productos, []);
  assert.equal(estado.estado, 'sin_configurar');
});

test('CJ consulta GraphQL: companyId, keywords, limit y linkCode(pid)', () => {
  const q = cj.consultaProductosCJ({ companyId: '7654321', pid: '1234567', keywords: ['taladro', 'percutor'], limit: 20, offset: 40 });
  assert.match(q, /products\(companyId: "7654321", keywords: \["taladro", "percutor"\], limit: 20, offset: 40\)/);
  assert.match(q, /linkCode\(pid: "1234567"\) \{ clickUrl \}/);
  const inyeccion = cj.consultaProductosCJ({ companyId: '1', pid: '2', keywords: ['a") { x } #'], limit: 1 });
  assert.match(inyeccion, /keywords: \["a\\"\) \{ x \} #"\]/, 'las palabras se escapan como literales');
  assert.equal(cj.CJ_ESQUEMA_VERIFICADO, false, 'bandera de esquema no verificado visible');
});

test('CJ búsqueda: POST a ads.api.cj.com/query con Bearer; normaliza, filtra otro país y descarta sin enlace', async () => {
  process.env.CJ_WEBSITE_ID = '1234567';
  process.env.CJ_API_TOKEN = TOKEN_CJ;
  process.env.CJ_COMPANY_ID = '7654321';
  const llamadas = [];
  globalThis.fetch = async (url, init) => {
    llamadas.push({ url: String(url), init });
    return new Response(JSON.stringify({ data: { products: { totalCount: 3, count: 3, resultList: [
      { id: 'P1', title: 'Taladro 18V', price: { amount: '89.00', currency: 'EUR' }, salePrice: { amount: '69.00', currency: 'EUR' }, link: 'https://tienda.example/p1', imageLink: 'https://tienda.example/p1.jpg', advertiserId: 555, advertiserName: 'Ferretería Prueba', advertiserCountry: 'es', targetCountry: 'ES', availability: 'in stock', condition: 'new', brand: 'MarcaT', gtin: '8400000000001', linkCode: { clickUrl: 'https://www.anrdoezrs.net/click-1234567-1' } },
      { id: 'P2', title: 'Drill US', price: { amount: '50', currency: 'USD' }, targetCountry: 'US', linkCode: { clickUrl: 'https://www.anrdoezrs.net/click-2' } },
      { id: 'P3', title: 'Sin enlace', price: { amount: '10', currency: 'EUR' }, targetCountry: 'ES', linkCode: null },
    ] } } }), { status: 200 });
  };
  const productos = await new cj.CjConnector().searchCanonical({ query: 'taladro', limit: 10 });
  assert.equal(llamadas[0].url, 'https://ads.api.cj.com/query');
  assert.equal(llamadas[0].init.method, 'POST');
  assert.equal(llamadas[0].init.headers.Authorization, `Bearer ${TOKEN_CJ}`);
  const cuerpo = JSON.parse(llamadas[0].init.body);
  assert.match(cuerpo.query, /keywords: \["taladro"\]/);
  assert.equal(productos.length, 1);
  const [p] = productos;
  assert.equal(p.network, 'cj');
  assert.equal(p.affiliateUrl, 'https://www.anrdoezrs.net/click-1234567-1');
  assert.equal(p.price, 69);
  assert.equal(p.originalPrice, 89);
  assert.equal(p.discountPercentage, 22.47);
  assert.equal(p.availability, 'in_stock');
  assert.equal(p.anunciante, 'Ferretería Prueba');
  assert.equal(p.merchantId, '555');
  assert.equal(p.mercado, 'ES');
  assert.equal(p.envioAMercado, true);
  assert.equal(p.technicalSpecs.Estado, 'Nuevo');
  assert.match(obtenerEstado('cj').motivo, /1 descartados sin enlace\/precio; 1 de otro país/);
});

test('CJ errores GraphQL y 401 → validate() falla y la búsqueda da [] + estado', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ errors: [{ message: 'Cannot query field "foo"' }] }), { status: 200 });
  const { productos, estado } = await buscarConEstado(new cj.CjConnector(), { query: 'x' });
  assert.deepEqual(productos, []);
  assert.equal(estado.estado, 'error');
  assert.match(estado.motivo, /Cannot query field/);
  globalThis.fetch = async () => new Response('', { status: 401 });
  const v = await new cj.CjConnector().validate();
  assert.equal(v.ok, false);
  assert.equal(obtenerEstado('cj').estado, 'credenciales_rechazadas');
  globalThis.fetch = async () => new Response(JSON.stringify({ data: { products: { totalCount: 10 } } }), { status: 200 });
  const ok = await new cj.CjConnector().validate();
  assert.equal(ok.ok, true);
});

test('CJ anunciantes unidos (XML de Advertiser Lookup) y deep link', async () => {
  const xml = `<?xml version="1.0"?><cj-api><advertisers total-matched="1"><advertiser><advertiser-id>555</advertiser-id><account-status>Active</account-status><seven-day-epc>0.42</seven-day-epc><advertiser-name>Ferretería Prueba</advertiser-name><program-url>https://tienda.example</program-url><relationship-status>joined</relationship-status><primary-category><parent>Home &amp; Garden</parent><child>Tools</child></primary-category></advertiser></advertisers></cj-api>`;
  const llamadas = [];
  globalThis.fetch = async (url, init) => { llamadas.push({ url: String(url), init }); return new Response(xml, { status: 200 }); };
  const r = await cj.listarAnunciantesCJ();
  assert.equal(r.ok, true);
  const u = new URL(llamadas[0].url);
  assert.equal(u.searchParams.get('requestor-cid'), '7654321');
  assert.equal(u.searchParams.get('advertiser-ids'), 'joined');
  assert.deepEqual(r.anunciantes[0], { id: '555', nombre: 'Ferretería Prueba', estadoCuenta: 'Active', relacion: 'joined', categoria: 'Tools', web: 'https://tienda.example', epc7Dias: 0.42 });
  assert.equal(cj.enlaceProfundoCJ('1234567', 'https://tienda.example/p1', 'tr1'), 'https://www.anrdoezrs.net/links/1234567/type/dlg/sid/tr1/https://tienda.example/p1');
  assert.equal(cj.enlaceProfundoCJ('abc', 'https://x'), null);
});

/* --------------------------------- Admitad -------------------------------- */

const CAMPANAS = {
  results: [
    { id: 701, name: 'Tienda ES', currency: 'EUR', site_url: 'https://tienda-es.example', connection_status: 'active', regions: [{ region: 'ES' }], categories: [{ name: 'Hogar' }],
      feeds_info: [{ name: 'Principal', csv_link: 'https://export.admitad.com/es/webmaster/websites/42/products/export_adv_products/?user=u1&code=c0dePRIV&feed_id=1&format=csv' }] },
    { id: 702, name: 'Shop PL', currency: 'PLN', connection_status: 'active', regions: [{ region: 'PL' }], feeds_info: [{ name: 'PL', csv_link: 'https://export.admitad.com/pl.csv' }] },
  ],
  _meta: { count: 2, limit: 100, offset: 0 },
};
const FEED_ADM = [
  'id;available;categoryId;currencyId;name;oldprice;picture;price;url;vendor;category',
  '11;true;5;EUR;Robot aspirador prueba;199.00;https://img.example/1.jpg;149.00;https://ad.admitad.com/g/prueba1/;MarcaR;Hogar/Limpieza',
  '12;false;5;EUR;Fregona prueba;;https://img.example/2.jpg;9.99;https://ad.admitad.com/g/prueba2/;MarcaF;7',
].join('\n') + '\n';

function simularAdmitad() {
  const llamadas = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    llamadas.push({ url: u, init });
    if (u.endsWith('/token/')) return new Response(JSON.stringify({ access_token: 'acc-tok', expires_in: 3600, token_type: 'bearer' }), { status: 200 });
    if (u.includes('/advcampaigns/website/')) return new Response(JSON.stringify(CAMPANAS), { status: 200 });
    if (u.includes('/deeplink/')) return new Response(JSON.stringify([{ link: 'https://ad.admitad.com/g/deep/?ulp=x', is_affiliate_product: true }]), { status: 200 });
    if (u.includes('export.admitad.com/es/')) return new Response(FEED_ADM, { status: 200 });
    return new Response('no', { status: 404 });
  };
  return llamadas;
}

test('Admitad sin credenciales: conector real, validate() con motivo y búsqueda [] + sin_configurar', async () => {
  const c = getConnector('admitad');
  assert.ok(c instanceof adm.AdmitadConnector);
  const v = await c.validate();
  assert.equal(v.ok, false);
  assert.doesNotMatch(v.message, /fase 2/);
  const { productos, estado } = await buscarConEstado(c, {});
  assert.deepEqual(productos, []);
  assert.equal(estado.estado, 'sin_configurar');
});

test('Admitad token client_credentials (Basic + scope) cacheado; campañas por mercado; feed normalizado', async () => {
  process.env.ADMITAD_WEBSITE_ID = '42';
  process.env.ADMITAD_CLIENT_ID = 'cliente-adm';
  process.env.ADMITAD_CLIENT_SECRET = SECRETO_ADM;
  adm.reiniciarTokenAdmitad();
  const llamadas = simularAdmitad();
  const productos = await new adm.AdmitadConnector().searchCanonical({ mercado: 'ES' });
  const token = llamadas.find((c) => c.url.endsWith('/token/'));
  assert.equal(token.url, 'https://api.admitad.com/token/');
  assert.equal(token.init.method, 'POST');
  assert.equal(token.init.headers.Authorization, `Basic ${Buffer.from(`cliente-adm:${SECRETO_ADM}`).toString('base64')}`);
  const cuerpo = new URLSearchParams(token.init.body);
  assert.equal(cuerpo.get('grant_type'), 'client_credentials');
  assert.equal(cuerpo.get('client_id'), 'cliente-adm');
  assert.match(cuerpo.get('scope'), /advcampaigns_for_website/);
  assert.match(cuerpo.get('scope'), /deeplink_generator/);
  assert.ok(!cuerpo.toString().includes(SECRETO_ADM), 'el secreto va sólo en la cabecera Basic');
  const camp = llamadas.find((c) => c.url.includes('/advcampaigns/website/42/'));
  assert.equal(camp.init.headers.Authorization, 'Bearer acc-tok');
  assert.match(camp.url, /connection_status=active/);
  assert.ok(!llamadas.some((c) => c.url.includes('pl.csv')), 'la campaña de Polonia no entra en el mercado ES');
  assert.equal(productos.length, 2);
  const [robot, fregona] = productos;
  assert.equal(robot.network, 'admitad');
  assert.equal(robot.externalId, '701-11');
  assert.equal(robot.affiliateUrl, 'https://ad.admitad.com/g/prueba1/');
  assert.equal(robot.price, 149);
  assert.equal(robot.originalPrice, 199);
  assert.equal(robot.categoriaOrigen, 'Hogar/Limpieza');
  assert.equal(robot.anunciante, 'Tienda ES');
  assert.equal(robot.availability, 'in_stock');
  assert.equal(fregona.categoriaOrigen, null, 'un id numérico no es una categoría legible');
  assert.equal(fregona.availability, 'out_of_stock');
  // Segunda búsqueda: reutiliza el token
  await new adm.AdmitadConnector().searchCanonical({ query: 'robot', mercado: 'ES' });
  assert.equal(llamadas.filter((c) => c.url.endsWith('/token/')).length, 1);
});

test('Admitad deeplink: GET /deeplink/{w_id}/advcampaign/{c_id}/?ulp=', async () => {
  const llamadas = simularAdmitad();
  const link = await adm.generarDeeplinkAdmitad('701', 'https://tienda-es.example/p?id=1', 'sub1');
  assert.equal(link, 'https://ad.admitad.com/g/deep/?ulp=x');
  const u = new URL(llamadas.find((c) => c.url.includes('/deeplink/')).url);
  assert.equal(u.pathname, '/deeplink/42/advcampaign/701/');
  assert.equal(u.searchParams.get('ulp'), 'https://tienda-es.example/p?id=1');
  assert.equal(u.searchParams.get('subid'), 'sub1');
  assert.equal(await adm.generarDeeplinkAdmitad('701', 'no-es-url'), null);
});

test('Admitad credenciales rechazadas → validate() falla y búsqueda [] + estado', async () => {
  adm.reiniciarTokenAdmitad();
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 });
  const v = await new adm.AdmitadConnector().validate();
  assert.equal(v.ok, false);
  assert.equal(obtenerEstado('admitad').estado, 'credenciales_rechazadas');
  const { productos } = await buscarConEstado(new adm.AdmitadConnector(), { mercado: 'ES' });
  assert.deepEqual(productos, []);
});

test('ningún secreto en logs ni estados', () => {
  const todo = logs.join('\n') + JSON.stringify([obtenerEstado('cj'), obtenerEstado('admitad')]);
  for (const s of [TOKEN_CJ, SECRETO_ADM, 'c0dePRIV']) assert.ok(!todo.includes(s), s);
});
