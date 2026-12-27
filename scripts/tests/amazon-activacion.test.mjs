// Amazon Creators API · activación por permisos independientes: enlace oficial de salida, dispositivos, fichas anteriores, comparadores y
// ausencia de contenido de Amazon en disco. SIN RED y con datos ficticios.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mockFetch, setupIsolatedData } from './_helpers.mjs';

const esperaReal = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => esperaReal(f, ms === 1_500 ? 60 : ms <= 60_000 ? 0 : ms, ...a); // el tope del enlace, corto; el resto, sin esperar

const dir = setupIsolatedData('treidilor-amazon-activacion-');
for (const k of Object.keys(process.env)) if (/^(PUBLIC_)?(AMAZON|EBAY|ALIEXPRESS|AWIN|CJ|ADMITAD)_/.test(k)) delete process.env[k];
Object.assign(process.env, { AMAZON_CREATORS_ORIGEN: 'entorno', AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.prueba', AMAZON_CREATORS_CREDENTIAL_SECRET: 'secreto-NO-REAL', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.2', AMAZON_ASSOCIATE_TAG: 'tradylor-21', AMAZON_IMAGENES_OCULTAS: 'true' });
const J = (n, x) => fs.writeFileSync(path.join(dir, n), JSON.stringify(x));
J('categories.json', [{ id: 'hogar', name: 'Hogar', slug: 'hogar', parentId: null }]);
J('abastecimiento-politica.json', { presupuestoApiDiario: 100, reservaProgramadaApi: 70 });
const NUEVA = 'B0NUEVA001', ANTERIOR = 'B0ANTER001';
const ficha = (a, x = {}) => ({ id: `amazon-${a.toLowerCase()}`, slug: `ficha-${a.toLowerCase()}`, title: `Cafetera propia ${a}`, description: 'Texto propio.', price: 10, image: '/ilustraciones/producto-general.svg', category: 'Hogar', category_id: 'hogar', merchant: 'Amazon', network: 'amazon', currency: 'EUR', affiliateUrl: `https://www.amazon.es/dp/${a}?tag=tradylor-21`, sourceId: a, pros: [], cons: [], ...x });
J('products.json', [ficha(NUEVA, { altaOculta: true }), ficha(ANTERIOR)]);

const { enlaceOficial } = await import('../../src/lib/networks/amazon/enlaces.ts');
const { dePaso } = await import('../../src/lib/networks/amazon/depaso.ts');
const { olvidarTokens } = await import('../../src/lib/networks/amazon/tokens.ts');
const { esMovil } = await import('../../src/lib/dispositivo.ts');
const { atributosImagenOficial, atributosOfertaOficial } = await import('../../src/lib/imagenesAmazon.ts');
const { getCatalogProducts, findCatalogProduct, findCatalogProductInterno } = await import('../../src/lib/catalog.ts');
const { buildModelComparison } = await import('../../src/lib/modelComparison.ts');
const { presentable } = await import('../../src/lib/networks/amazon/ofertas.ts');
const { leerItem } = await import('../../src/lib/networks/amazon/items.ts');
const redirect = await import('../../src/pages/api/redirect.ts');
const rutas = { imagenes: await import('../../src/pages/api/amazon/imagenes.ts'), ofertas: await import('../../src/pages/api/amazon/ofertas.ts') };

const R = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const OFICIAL = (a, tag = 'tradylor-21') => `https://www.amazon.es/Título%20de%20Amazon/dp/${a}?tag=${tag}&linkCode=ogi&th=1&psc=1&ascsubtag=x%2By`;
const crudo = (a, x = {}) => ({ asin: a, detailPageURL: OFICIAL(a), itemInfo: { title: { displayValue: `CONTENIDO-AMAZON ${a}` }, productInfo: { color: { displayValue: 'Rojo' }, size: { displayValue: 'M' } } }, images: { primary: { large: { url: `https://m.media-amazon.com/images/I/${a}.jpg` } } }, offersV2: { listings: [{ isBuyBoxWinner: true, condition: { value: 'New' }, price: { money: { amount: 49.9, currency: 'EUR' } }, availability: { type: 'IN_STOCK' }, merchantInfo: { name: 'Vendedor', id: 'AFIC' } }] }, ...x });
function amazon(responder) {
  const s = { vistas: [] };
  s.restore = mockFetch(async (u, init) => {
    if (String(u).includes('/auth/o2/token')) return R({ access_token: 't', expires_in: 3600 });
    if (!String(u).includes('creatorsapi.amazon')) throw new Error(`red no permitida: ${u}`);
    const c = JSON.parse(init.body); s.vistas.push(c);
    return responder ? responder(c) : R({ itemsResult: { items: c.itemIds.map((a) => crudo(a)) } });
  });
  return s;
}
const PERMISOS = ['ENLACES', 'HEREDADAS', 'IMAGENES', 'IMAGENES_LISTADOS', 'OFERTAS', 'APROBACION_MOVIL', 'APROBACION_ESCRITA'];
/** Cierra todo (y vacía lo recibido) y abre sólo lo indicado. */
const abrir = async (...v) => { for (const k of PERMISOS) delete process.env[`AMAZON_CREATORS_${k}`]; await enlaceOficial(NUEVA); olvidarTokens(); for (const k of v) process.env[`AMAZON_CREATORS_${k}`] = 'true'; };
test.afterEach(() => abrir());
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', MOVIL = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148';
const salir = async (asin, ua = PC) => {
  const url = new URL(`http://x/api/redirect?id=amazon-${asin.toLowerCase()}`);
  const r = await redirect.GET({ url, request: new Request(url, { headers: { 'user-agent': ua } }), redirect: (l, status = 302) => new Response(null, { status, headers: { Location: l } }), clientAddress: '127.0.0.1', cookies: { get: () => undefined, set() {} }, locals: {} });
  return { status: r.status, a: r.headers.get('location') };
};
const PROPIO = (a) => new RegExp(`^https://www\\.amazon\\.es/dp/${a}\\?tag=tradylor-21`);

test('la marca del alta oculta llega a la tienda: catálogo público, ficha y datos internos', () => {
  const p = getCatalogProducts().find((x) => x.sourceId === NUEVA);
  assert.equal(p.altaOculta, true); assert.equal(findCatalogProduct(p.id).altaOculta, true); assert.equal(findCatalogProductInterno(p.id).altaOculta, true);
  assert.equal('altaOculta' in getCatalogProducts().find((x) => x.sourceId === ANTERIOR), false);
});

test('salida a Amazon: cerrado, el enlace propio sin llamar; abierto, el oficial EXACTO en cualquier dispositivo y una sola llamada', async () => {
  const s = amazon();
  try {
    assert.match((await salir(NUEVA)).a, PROPIO(NUEVA)); assert.equal(s.vistas.length, 0);
    await abrir('ENLACES');
    for (const ua of [PC, MOVIL]) assert.equal((await salir(NUEVA, ua)).a, OFICIAL(NUEVA), 'sin quitar, añadir ni reordenar nada');
    assert.equal(s.vistas.length, 1, 'el segundo sale de memoria'); assert.ok(!s.vistas[0].resources.some((x) => /offers|images/.test(x)));
    assert.match((await salir(ANTERIOR)).a, PROPIO(ANTERIOR), 'las fichas anteriores no cambian'); assert.equal(s.vistas.length, 1);
    await abrir('ENLACES', 'HEREDADAS'); assert.equal((await salir(ANTERIOR)).a, OFICIAL(ANTERIOR));
  } finally { s.restore(); }
});

test('salida a Amazon: se renueva antes de 24 h; si falla, tarda o trae otra etiqueta, el enlace propio', async (t) => {
  let s = amazon();
  try {
    await abrir('ENLACES'); await enlaceOficial(NUEVA);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 23.5 * 3_600_000 });
    assert.equal(await enlaceOficial(NUEVA), OFICIAL(NUEVA)); assert.equal(s.vistas.length, 2, 'le quedaba menos de una hora');
  } finally { s.restore(); t.mock.timers.reset(); }
  for (const [nombre, responder] of [['caída', () => R({}, 503)], ['límite', () => R({ type: 'ThrottleException' }, 429)], ['lento', () => new Promise((r) => esperaReal(() => r(R({}, 503)), 300))], ['etiqueta ajena', (c) => R({ itemsResult: { items: c.itemIds.map((a) => crudo(a, { detailPageURL: OFICIAL(a, 'otro-21') })) } })]]) {
    s = amazon(responder);
    try { await abrir('ENLACES'); const r = await salir(NUEVA); assert.equal(r.status, 302, nombre); assert.match(r.a, PROPIO(NUEVA), nombre); await dePaso('enlaces', [NUEVA]); /* deja terminar la petición lenta */ } finally { s.restore(); }
  }
});

test('dispositivo: ante la duda, móvil', () => {
  const de = (ua, h = {}, q = '') => esMovil(new Request(`http://x/${q}`, { headers: { ...(ua ? { 'user-agent': ua } : {}), ...h } }));
  assert.deepEqual([de(PC), de('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605')], [false, false]);
  assert.deepEqual([de(MOVIL), de('Mozilla/5.0 (Linux; Android 15; SM-X910)'), de('Mozilla/5.0 (iPad; CPU OS 12_2)'), de('Mozilla/5.0 (Macintosh) Safari', {}, '?tactil=1'), de(PC, { 'sec-ch-ua-mobile': '?1' }), de('')], [true, true, true, true, true, true]);
});

test('fotos y precios: en móvil y en fichas anteriores no se entregan ni se llama a Amazon; cada aprobación abre sólo lo suyo', async () => {
  const s = amazon();
  const pedir = async (que, ua) => { const url = new URL(`http://x/?asins=${NUEVA},${ANTERIOR}`); return Object.keys((await (await rutas[que].GET({ url, request: new Request(url, { headers: { 'user-agent': ua } }) })).json())[que]); };
  try {
    await abrir('IMAGENES', 'OFERTAS', 'APROBACION_ESCRITA');
    for (const que of ['imagenes', 'ofertas']) assert.deepEqual(await pedir(que, MOVIL), [], 'la aprobación de §2(e) no es la de móvil');
    assert.equal(s.vistas.length, 0);
    for (const que of ['imagenes', 'ofertas']) assert.deepEqual(await pedir(que, PC), [NUEVA]);
    assert.deepEqual(s.vistas.map((v) => v.itemIds), [[NUEVA]]);
    const [n, a] = [NUEVA, ANTERIOR].map((x) => getCatalogProducts().find((p) => p.sourceId === x));
    assert.deepEqual([atributosImagenOficial(n), atributosImagenOficial(a)], [{ 'data-imagen-oficial': NUEVA }, {}]);
    assert.deepEqual([atributosOfertaOficial(n), atributosOfertaOficial(a)], [{ 'data-oferta-oficial': NUEVA }, {}]);
    assert.deepEqual(atributosImagenOficial(n, true), {}, 'los listados tienen su interruptor');
    await abrir('IMAGENES', 'APROBACION_MOVIL'); assert.deepEqual(await pedir('imagenes', MOVIL), [NUEVA]);
  } finally { s.restore(); }
});

test('oferta: vendedor con su identificador, variante, y otra más barata nunca presentada como el mínimo', () => {
  const l = (o) => ({ condition: { value: 'New' }, price: { money: { amount: 49.9, currency: 'EUR' } }, availability: { type: 'IN_STOCK' }, merchantInfo: { name: 'V', id: 'A1' }, ...o });
  const o = presentable(leerItem(crudo(NUEVA, { offersV2: { listings: [l({ isBuyBoxWinner: true }), l({ price: { money: { amount: 45, currency: 'EUR' } } }), l({ condition: { value: 'Used' }, price: { money: { amount: 30, currency: 'EUR' } } })] } })));
  assert.deepEqual([o.precio, o.vendedorId, o.variante], [49.9, 'A1', o.variante]); assert.match(o.variante, /Rojo.*M/);
  assert.deepEqual(o.otras, [{ condicion: 'Nuevo', precio: 45, moneda: 'EUR' }, { condicion: 'Usado', precio: 30, moneda: 'EUR' }]);
  assert.doesNotMatch(JSON.stringify(o), /m[ií]nimo|mejor precio/i);
});

test('comparador con Amazon: características sí, importes no', () => {
  const base = { category: 'Hogar', category_id: 'hogar', brand: 'Marca', network: 'ebay', currency: 'EUR', availability: 'in_stock' };
  const l = [1, 2, 3].map((n) => ({ ...base, id: `p${n}`, slug: `p${n}`, title: `Cafetera express modelo ${n}`, price: 100 + n, specs: { Potencia: `${1000 + n} W`, Capacidad: `${n} l`, Peso: `${n} kg` } }));
  const con = buildModelComparison(l[0], l), sin = buildModelComparison(l[0], l, { sinImportes: true });
  if (con) { assert.ok(sin, 'no se bloquea el comparador entero'); assert.doesNotMatch(JSON.stringify(sin.rows ?? sin), /10[123](?:[.,]\d+)?\s*€/); }
});

test('nada de Amazon en disco después de enlaces, fotos y precios', async () => {
  const s = amazon();
  try {
    await abrir('ENLACES', 'IMAGENES', 'OFERTAS', 'HEREDADAS'); await salir(NUEVA);
    for (const que of ['imagenes', 'ofertas']) { const url = new URL(`http://x/?asins=${NUEVA},${ANTERIOR}`); await rutas[que].GET({ url, request: new Request(url, { headers: { 'user-agent': PC } }) }); }
    for (const f of fs.readdirSync(dir, { recursive: true })) if (fs.statSync(path.join(dir, f)).isFile()) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /CONTENIDO-AMAZON|media-amazon|49[.,]9|linkCode|ascsubtag|Vendedor/, f);
  } finally { s.restore(); }
});
