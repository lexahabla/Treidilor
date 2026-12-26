// Amazon Creators API: credenciales, token, GetItems/SearchItems, errores y comprobación por fases. SIN RED: toda respuesta es simulada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-amazon-creators-');
for (const k of Object.keys(process.env)) if (/^(PUBLIC_)?AMAZON_/.test(k)) delete process.env[k];
globalThis.fetch = async () => { throw new Error('red no permitida en las pruebas'); };

const C = await import('../../src/lib/networks/amazon/cliente.ts');
const E = await import('../../src/lib/networks/amazon/errores.ts');
const K = await import('../../src/lib/networks/amazon/credenciales.ts');
const T = await import('../../src/lib/networks/amazon/tokens.ts');
const P = await import('../../src/lib/networks/amazon/comprobacion.ts');
const Cred = await import('../../src/lib/networks/credentials.ts');
const { AmazonConnector } = await import('../../src/lib/networks/connectors/amazon.ts');
const { getNetworksOverview } = await import('../../src/lib/networks/index.ts');
const { obtenerEstado } = await import('../../src/lib/networks/estado.ts');
const Ciclo = await import('../../src/lib/comercio/amazon.ts');
const ruta = await import('../../src/pages/api/admin/networks.ts');

const ID = 'amzn1.application-oa2-client.prueba-uno', SECRETO = 'secreto-de-prueba-uno-NO-REAL', TOKEN = 'Atc|token-de-prueba';
const cred = (over = {}) => ({ id: ID, secreto: SECRETO, etiqueta: 'tradylor-21', version: '3.2', marketplace: 'www.amazon.es', origen: 'panel', ...over });
const J = (cuerpo, status = 200, h = {}) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json', ...h } });
const HTML = (status) => new Response('<!DOCTYPE html><html><body>Service</body></html>', { status, headers: { 'content-type': 'text/html' } });
const tokenOk = (v = TOKEN) => J({ access_token: v, token_type: 'bearer', expires_in: 3600 });
const item = (asin, extra = {}) => ({ asin, detailPageURL: `https://www.amazon.es/dp/${asin}?tag=tradylor-21&linkCode=ogi&th=1&psc=1`, itemInfo: { title: { displayValue: `Producto ${asin}` } }, ...extra });
const esToken = (u) => String(u).includes('/auth/o2/token');

let dia = 0; // el ritmo de 1 petición/s es global: cada servidor empieza en un día distinto
/** Servidor simulado: `api` recibe (cuerpo, init, n) y devuelve una Response o lanza. */
function servidor({ token = () => tokenOk(), api = () => J({ itemsResult: { items: [item('B0FPM6W6DB')] } }) } = {}) {
  const s = { token: 0, api: 0, peticiones: [], esperas: [], reloj: Date.parse('2026-12-26T10:00:00Z') + (dia += 1) * 86_400_000 };
  s.opts = {
    credenciales: cred(), ahora: () => s.reloj, dormir: async (ms) => { s.esperas.push(ms); s.reloj += ms; },
    fetchImpl: async (u, init) => { s.peticiones.push({ url: String(u), init, cuerpo: JSON.parse(init.body) }); return esToken(u) ? token(++s.token) : api(JSON.parse(init.body), init, ++s.api); },
  };
  T.olvidarTokens();
  return s;
}
const falla = async (p) => { try { await p; } catch (e) { return e; } throw new Error('debía fallar'); };

/* ───────────── OAuth ───────────── */

test('OAuth correcto: servidor de la versión 3.2, client_credentials y scope oficial; petición con Bearer, x-marketplace y partnerTag', async () => {
  const s = servidor();
  const r = await C.getItems(['B0FPM6W6DB'], s.opts);
  assert.equal(r.items[0].asin, 'B0FPM6W6DB');
  const [t, a] = s.peticiones;
  assert.equal(t.url, 'https://api.amazon.co.uk/auth/o2/token');
  assert.deepEqual(t.cuerpo, { grant_type: 'client_credentials', client_id: ID, client_secret: SECRETO, scope: 'creatorsapi::default' });
  assert.equal(a.url, 'https://creatorsapi.amazon/catalog/v1/getItems');
  assert.equal(a.init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(a.init.headers['x-marketplace'], 'www.amazon.es');
  assert.equal(a.cuerpo.partnerTag, 'tradylor-21'); assert.equal(a.cuerpo.marketplace, 'www.amazon.es'); assert.deepEqual(a.cuerpo.itemIds, ['B0FPM6W6DB']);
  assert.ok(!Object.keys(a.init.headers).some((h) => /user-agent|origin|referer|x-amz/i.test(h)), 'no se hace pasar por un navegador ni firma AWS');
  for (const [v, host] of [['3.1', 'api.amazon.com'], ['3.3', 'api.amazon.co.jp']]) {
    const x = servidor(); await C.getItems(['B0FPM6W6DB'], { ...x.opts, credenciales: cred({ version: v }) });
    assert.equal(new URL(x.peticiones[0].url).host, host);
  }
});

test('OAuth incorrecto: 401/invalid_client son claves mal escritas; no se llega al catálogo ni se reintenta', async () => {
  for (const r of [() => J({ error: 'invalid_client', error_description: 'Client authentication failed' }, 401), () => J({ error: 'invalid_client' }, 400)]) {
    const s = servidor({ token: r }); const e = await falla(C.getItems(['B0FPM6W6DB'], s.opts));
    assert.equal(e.codigo, 'credenciales_incorrectas'); assert.equal(s.token, 1); assert.equal(s.api, 0);
  }
  const s = servidor({ token: () => J({ error: 'invalid_scope' }, 400) });
  assert.equal((await falla(C.getItems(['B0FPM6W6DB'], s.opts))).codigo, 'acceso_denegado');
});

test('token: se reutiliza durante su hora, se renueva 60 s antes y se pide UNA vez aunque haya llamadas a la vez', async () => {
  const s = servidor();
  await C.getItems(['B0FPM6W6DB'], s.opts); await C.getItems(['B0FPM6W6DB'], s.opts);
  assert.equal(s.token, 1);
  s.reloj += 3600_000 - 61_000 - 2_000; await C.getItems(['B0FPM6W6DB'], s.opts); assert.equal(s.token, 1, 'aún le queda más de un minuto');
  s.reloj += 5_000; await C.getItems(['B0FPM6W6DB'], s.opts); assert.equal(s.token, 2, 'renovado antes de caducar');
  const p = servidor(); await Promise.all([1, 2, 3, 4].map(() => C.getItems(['B0FPM6W6DB'], p.opts))); assert.equal(p.token, 1);
});

test('token caducado para Amazon (401 TokenExpired): se renueva y se repite UNA vez; si insiste, se dice', async () => {
  const s = servidor({ token: (n) => tokenOk(`t${n}`), api: (_c, init) => (init.headers.Authorization === 'Bearer t1' ? J({ type: 'UnauthorizedException', reason: 'TokenExpired' }, 401) : J({ itemsResult: { items: [item('B0FPM6W6DB')] } })) });
  assert.equal((await C.getItems(['B0FPM6W6DB'], s.opts)).items.length, 1); assert.equal(s.token, 2); assert.equal(s.api, 2);
  const x = servidor({ token: (n) => tokenOk(`t${n}`), api: () => J({ type: 'UnauthorizedException', reason: 'InvalidIssuer' }, 401) });
  const e = await falla(C.getItems(['B0FPM6W6DB'], x.opts)); assert.equal(e.codigo, 'token_invalido'); assert.equal(x.api, 2, 'sin bucle');
});

test('dos credenciales nunca comparten token; al guardar o borrar las del panel se olvida, también el que venía de camino', async () => {
  const s = servidor({ token: (n) => tokenOk(`t${n}`) });
  await C.getItems(['B0FPM6W6DB'], s.opts);
  for (const otra of [{ secreto: 'otro' }, { id: 'amzn1.otro' }, { version: '3.1' }]) await C.getItems(['B0FPM6W6DB'], { ...s.opts, credenciales: cred(otra) });
  assert.equal(s.token, 4); assert.equal(new Set(s.peticiones.filter((p) => !esToken(p.url)).map((p) => p.init.headers.Authorization)).size, 4);

  const g = servidor({ token: (n) => tokenOk(`g${n}`) });
  await C.getItems(['B0FPM6W6DB'], g.opts);
  Cred.saveCredentials('amazon', { accessKey: ID, secretKey: SECRETO, trackingId: 'tradylor-21' });
  await C.getItems(['B0FPM6W6DB'], g.opts); assert.equal(g.token, 2, 'guardar invalida');
  Cred.deleteCredentials('amazon');
  await C.getItems(['B0FPM6W6DB'], g.opts); assert.equal(g.token, 3, 'borrar invalida');

  let soltar; const lento = servidor({ token: (n) => (n === 1 ? new Promise((r) => { soltar = () => r(tokenOk('viejo')); }) : tokenOk('nuevo')) });
  const enCurso = C.getItems(['B0FPM6W6DB'], lento.opts); await new Promise((r) => setTimeout(r, 5));
  T.olvidarTokens(); soltar(); await enCurso;
  await C.getItems(['B0FPM6W6DB'], lento.opts);
  assert.equal(lento.peticiones.at(-1).init.headers.Authorization, 'Bearer nuevo', 'el token anterior al cambio no se guarda');
});

/* ───────────── GetItems / SearchItems ───────────── */

test('GetItems: acepta los tres contenedores documentados, resultados parciales y en otro orden; máximo 10 ASIN', async () => {
  for (const cont of [(i) => ({ itemsResult: { items: i } }), (i) => ({ itemResults: { items: i } }), (i) => ({ items: i })]) {
    const s = servidor({ api: () => J({ errors: [{ code: 'ItemNotAccessible' }], ...cont([item('B0AAAAAAA2'), item('B0AAAAAAA1')]) }) });
    const r = await C.getItems(['B0AAAAAAA1', 'B0AAAAAAA2', 'B0AAAAAAA3', 'b0aaaaaaa1', 'no-vale'], s.opts);
    assert.deepEqual(r.items.map((x) => x.asin).sort(), ['B0AAAAAAA1', 'B0AAAAAAA2']); assert.deepEqual(r.ausentes, ['B0AAAAAAA3']);
    assert.equal(s.peticiones.at(-1).cuerpo.itemIds.length, 3, 'sin repetidos ni inválidos');
  }
  const s = servidor({ api: () => J({ type: 'ResourceNotFoundException', resourceType: 'Item' }, 404) });
  assert.deepEqual(await C.getItems(['B0AAAAAAA1'], s.opts), { items: [], ausentes: ['B0AAAAAAA1'] });
  await assert.rejects(C.getItems(Array.from({ length: 11 }, (_, i) => `B0AAAAAA${10 + i}`), s.opts), /10 ASIN/);
  const v = servidor(); assert.deepEqual((await C.getItems([], v.opts)).items, []); assert.equal(v.peticiones.length, 0, 'sin ASIN no se llama');
});

test('SearchItems: página, tamaño y precios en céntimos; sin resultados no es un error; más allá de la página 10 no se llama', async () => {
  const s = servidor({ api: () => J({ searchResult: { totalResultCount: 57, items: [item('B0AAAAAAA1')] } }) });
  const r = await C.searchItems({ palabras: 'freidora', pagina: 3, cuantos: 5, precioMin: 19.99, precioMax: 100, indice: 'HomeAndKitchen' }, s.opts);
  assert.equal(r.total, 57); assert.equal(r.items.length, 1);
  const c = s.peticiones.at(-1).cuerpo;
  assert.equal(s.peticiones.at(-1).url, 'https://creatorsapi.amazon/catalog/v1/searchItems');
  assert.deepEqual([c.itemPage, c.itemCount, c.minPrice, c.maxPrice, c.searchIndex, c.partnerTag], [3, 5, 1999, 10000, 'HomeAndKitchen', 'tradylor-21']);
  const n = servidor({ api: () => J({ __type: 'com.amazon.creators#ResourceNotFoundException', resourceType: 'SearchResult' }, 404) });
  assert.deepEqual(await C.searchItems({ palabras: 'nada' }, n.opts), { items: [], total: 0, pagina: 1 });
  const f = servidor(); assert.deepEqual((await C.searchItems({ palabras: 'x', pagina: 11 }, f.opts)).items, []); assert.equal(f.peticiones.length, 0);
});

test('lectura del producto: oferta destacada; un dato ausente queda ausente; sin reseñas; enlace de Amazon sin tocar', async () => {
  const x = item('B0AAAAAAA1', { customerReviews: { count: 9, starRating: { value: 4.5 } }, images: { primary: { large: { url: 'https://m.media-amazon.com/images/I/x.jpg' } } }, offersV2: { listings: [{ isBuyBoxWinner: false, price: { money: { amount: 5, currency: 'EUR' } } }, { isBuyBoxWinner: true, price: { money: { amount: 49.99, currency: 'EUR' }, savingBasis: { money: { amount: 59.99 } } }, availability: { type: 'IN STOCK SCARCE' }, merchantInfo: { name: 'Tienda', id: 'A1' } }] } });
  const s = servidor({ api: () => J({ itemsResult: { items: [x, item('B0AAAAAAA2')] } }) });
  const { items: [a, b] } = await C.getItems(['B0AAAAAAA1', 'B0AAAAAAA2'], s.opts);
  assert.deepEqual([a.precio, a.moneda, a.precioAnterior, a.disponibilidad, a.vendedor, a.vendedorId], [49.99, 'EUR', 59.99, 'in_stock', 'Tienda', 'A1']);
  assert.equal(a.enlace, x.detailPageURL);
  assert.deepEqual([b.precio, b.disponibilidad, b.vendedor, b.imagen], [undefined, 'unknown', undefined, undefined]);
  assert.ok(!/4\.5|review/i.test(JSON.stringify(a)));
});

/* ───────────── Errores ───────────── */

test('errores HTTP del catálogo: cada causa con su código; NINGUNO habla de IP ni de bloqueo', async () => {
  const casos = [
    [() => J({ type: 'UnauthorizedException', reason: 'InvalidClient' }, 401), 'credenciales_incorrectas'],
    [() => J({ type: 'AccessDeniedException', reason: 'AssociateNotEligible' }, 403), 'no_elegible'],
    [() => J({ type: 'AccessDeniedException', reason: 'AuthorizationFailed' }, 403), 'acceso_denegado'],
    [() => HTML(403), 'respuesta_inesperada'],
    [() => J({ type: 'ValidationException', reason: 'InvalidPartnerTag' }, 400), 'partner_tag'],
    [() => J({ type: 'ValidationException', reason: 'InvalidAssociate' }, 400), 'marketplace'],
    [() => J({ type: 'ValidationException', reason: 'FieldValidationFailed' }, 400), 'peticion_invalida'],
    [() => J({ type: 'ThrottleException', retryAfterSeconds: 60 }, 429), 'limite'],
    [() => J({ type: 'InternalServerException' }, 500), 'servicio'],
    [() => J({ message: 'Service Unavailable' }, 503), 'servicio'],
    [() => new Response('', { status: 503 }), 'servicio'],
    [() => HTML(503), 'servicio'],
    [() => HTML(200), 'respuesta_inesperada'],
    [() => new Response('{"itemsResult": {', { status: 200 }), 'respuesta_inesperada'],
    [() => new Response('[]', { status: 200 }), 'respuesta_inesperada'],
    [() => J({ otraCosa: 1 }), 'respuesta_inesperada'],
    [() => HTML(404), 'respuesta_inesperada'],
  ];
  for (const [api, codigo] of casos) {
    const s = servidor({ api }); const e = await falla(C.getItems(['B0FPM6W6DB'], s.opts));
    assert.equal(e.codigo, codigo, e.message);
    assert.doesNotMatch(e.message, /\bIP\b|bloque|anti-?bot/i);
    assert.equal(e.datos.fase, 'catalogo');
    assert.equal(s.api, codigo === 'servicio' ? 3 : 1, `${codigo}: reintentos`);
  }
  const s = servidor({ api: () => HTML(503) }); const e = await falla(C.getItems(['B0FPM6W6DB'], s.opts));
  assert.match(e.message, /HTTP 503/); assert.match(e.message, /página HTML/); assert.match(e.message, /no indica la causa/);
});

test('un 5xx pasajero se supera; un 429 no se repite y, mientras dure la espera, no se vuelve a llamar', async () => {
  const s = servidor({ api: (_c, _i, n) => (n < 3 ? HTML(503) : J({ itemsResult: { items: [item('B0FPM6W6DB')] } })) });
  assert.equal((await C.getItems(['B0FPM6W6DB'], s.opts)).items.length, 1);
  const l = servidor({ api: (_c, _i, n) => (n === 1 ? J({ type: 'ThrottleException', retryAfterSeconds: 60 }, 429) : J({ itemsResult: { items: [item('B0FPM6W6DB')] } })) });
  const e = await falla(C.getItems(['B0FPM6W6DB'], l.opts)); assert.equal(e.datos.esperaSegundos, 60); assert.equal(l.api, 1);
  assert.equal((await falla(C.getItems(['B0FPM6W6DB'], l.opts))).codigo, 'limite'); assert.equal(l.api, 1, 'sin llamar');
  l.reloj += 61_000; assert.equal((await C.getItems(['B0FPM6W6DB'], l.opts)).items.length, 1);
  const t = servidor({ token: () => J({ error: 'too_many_requests' }, 429, { 'retry-after': '300' }) });
  const x = await falla(C.getItems(['B0FPM6W6DB'], t.opts)); assert.equal(x.codigo, 'limite'); assert.equal(x.datos.fase, 'token'); assert.equal(x.datos.esperaSegundos, 300);
  await falla(C.getItems(['B0FPM6W6DB'], t.opts)); assert.equal(t.token, 1);
});

test('red: DNS, TLS, tiempo agotado y conexión se distinguen; se reintenta una vez salvo TLS', async () => {
  const con = (code) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code }) });
  const casos = [[con('ENOTFOUND'), 'red_dns', 2], [con('EAI_AGAIN'), 'red_dns', 2], [con('CERT_HAS_EXPIRED'), 'red_tls', 1], [con('UND_ERR_CONNECT_TIMEOUT'), 'red_tiempo', 2], [new DOMException('t', 'TimeoutError'), 'red_tiempo', 2], [con('ECONNRESET'), 'red_conexion', 2]];
  for (const [error, codigo, veces] of casos) {
    const s = servidor({ api: () => { throw error; } }); const e = await falla(C.getItems(['B0FPM6W6DB'], s.opts));
    assert.equal(e.codigo, codigo); assert.equal(s.api, veces, codigo);
  }
});

test('ritmo: dos llamadas seguidas al catálogo se separan un segundo', async () => {
  const s = servidor(); s.reloj += 3_600_000;
  await C.getItems(['B0FPM6W6DB'], s.opts); s.esperas.length = 0;
  await C.getItems(['B0FPM6W6DB'], s.opts); assert.deepEqual(s.esperas, [1000]);
  s.reloj -= 86_400_000; T.olvidarTokens(); s.esperas.length = 0;
  await C.getItems(['B0FPM6W6DB'], s.opts); assert.deepEqual(s.esperas, [], 'si el reloj retrocede no se queda esperando');
});

/* ───────────── Credenciales ───────────── */

const panel = { accessKey: ID, secretKey: SECRETO, trackingId: 'tradylor-21', version: '3.2' };
const entorno = { AMAZON_ACCESS_KEY: 'amzn1.entorno', AMAZON_SECRET_KEY: 'sec-ent', AMAZON_ASSOCIATE_TAG: 'tradylor-21' };

test('precedencia: panel, luego entorno; el origen se puede fijar y entonces NO se usa el otro; se avisa si son distintas', () => {
  const r = (p, env) => K.resolverCredencialesAmazon({ panel: p, env });
  assert.equal(r(panel, entorno).credenciales.origen, 'panel'); assert.deepEqual(r(panel, entorno).alternativa, { origen: 'entorno', coincide: false });
  assert.equal(r(panel, { AMAZON_ACCESS_KEY: ID, AMAZON_SECRET_KEY: SECRETO, AMAZON_ASSOCIATE_TAG: 'tradylor-21' }).alternativa.coincide, true);
  assert.equal(r(null, entorno).credenciales.origen, 'entorno'); assert.equal(r(null, entorno).credenciales.version, '3.2', 'versión por defecto');
  assert.equal(r(panel, { ...entorno, AMAZON_CREATORS_ORIGEN: 'entorno' }).credenciales.id, 'amzn1.entorno');
  const fijo = r(null, { ...entorno, AMAZON_CREATORS_ORIGEN: 'panel' }); assert.equal(fijo.credenciales, null); assert.match(fijo.motivo, /origen fijado: panel/);
  const nuevos = r(null, { ...entorno, AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.nuevo', AMAZON_CREATORS_CREDENTIAL_SECRET: 'n', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.1' }).credenciales;
  assert.deepEqual([nuevos.id, nuevos.secreto, nuevos.version], ['amzn1.nuevo', 'n', '3.1']);
});

test('nunca se mezclan: un juego incompleto no se completa con el del otro origen; las claves de PA-API no valen', () => {
  const r = (p, env) => K.resolverCredencialesAmazon({ panel: p, env });
  const x = r({ accessKey: ID, trackingId: 'tradylor-21' }, entorno).credenciales;
  assert.deepEqual([x.id, x.secreto], ['amzn1.entorno', 'sec-ent'], 'entero del entorno');
  assert.equal(r({ accessKey: ID }, { AMAZON_SECRET_KEY: 'sec-ent', AMAZON_ASSOCIATE_TAG: 'tradylor-21' }).credenciales, null);
  assert.equal(r(null, { ...entorno, AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.nuevo' }).credenciales, null, 'ID nuevo sin su secreto: no toma el antiguo');
  assert.equal(r({ accessKey: 'AKIAEJEMPLO', secretKey: 'x', trackingId: 'tradylor-21' }, {}).credenciales, null);
  assert.match(r({ accessKey: 'AKIAEJEMPLO', secretKey: 'x' }, {}).motivo, /amzn1\./);
  const nada = r(null, {}); assert.equal(nada.credenciales, null); assert.match(nada.motivo, /panel: sin configurar; entorno del servidor: sin configurar/);
  assert.equal(r({ accessKey: ID, secretKey: SECRETO }, { AMAZON_ASSOCIATE_TAG: 'tradylor-21' }).credenciales.etiqueta, 'tradylor-21', 'el Partner Tag no es secreto');
});

test('formulario: rotar exige el secreto nuevo; se rechazan clave antigua, etiqueta, versión y tienda no válidas', () => {
  const previos = { accessKey: ID, secretKey: SECRETO, trackingId: 'tradylor-21' };
  const m = (v, p = previos) => K.motivoNoGuardar(v, p);
  assert.match(m({ accessKey: 'amzn1.nuevo' }), /Credential Secret/);
  assert.equal(m({ accessKey: 'amzn1.nuevo', secretKey: 'n', version: '3.2', marketplace: 'www.amazon.es', trackingId: 'tradylor-21' }), null);
  assert.equal(m({ accessKey: ID }), null); assert.equal(m({ secretKey: 'rotado' }), null); assert.equal(m({}), null);
  assert.match(m({ secretKey: 'n' }, { accessKey: 'AKIA1' }), /antigua/);
  assert.match(m({ accessKey: 'AKIA1', secretKey: 'x' }), /amzn1/); assert.match(m({ trackingId: 'otra-20' }), /-21/);
  assert.match(m({ version: '2.0' }), /3\.1, 3\.2 o 3\.3/); assert.match(m({ marketplace: 'www.amazon.de' }), /amazon\.es/);
});

/* ───────────── Comprobación por fases, API y secretos ───────────── */

test('comprobar conexión: autenticación, elegibilidad y catálogo van separadas', async () => {
  const res = { credenciales: cred(), motivo: '', alternativa: { origen: 'entorno', coincide: false }, forzado: null };
  const f = async (srv, r = res) => { const s = servidor(srv); const d = await P.comprobarConexion({ ...s.opts, resolucion: r }); return [d, s]; };
  const est = (d) => [d.autenticacion.estado, d.elegibilidad.estado, d.catalogo.estado];
  let [d, s] = await f({});
  assert.deepEqual([d.ok, d.codigo, ...est(d)], [true, 'ok', 'correcto', 'correcto', 'correcto']);
  assert.deepEqual(s.peticiones.at(-1).cuerpo.resources, ['itemInfo.title'], 'sólo el título'); assert.equal(s.api, 1);
  assert.ok(d.avisos.some((a) => /distintas/.test(a))); assert.ok(!JSON.stringify(d).includes('Producto B0'), 'no devuelve el contenido');
  [d] = await f({ api: () => J({ type: 'AccessDeniedException', reason: 'AssociateNotEligible' }, 403) });
  assert.deepEqual([d.ok, d.codigo, ...est(d)], [false, 'no_elegible', 'correcto', 'pendiente', 'sin_comprobar']); assert.match(d.mensaje, /credenciales son válidas/);
  [d] = await f({ token: () => J({ error: 'invalid_client' }, 401) }); assert.deepEqual(est(d), ['fallo', 'sin_comprobar', 'sin_comprobar']);
  [d] = await f({ token: () => HTML(503) }); assert.deepEqual(est(d), ['sin_comprobar', 'sin_comprobar', 'sin_comprobar'], 'una caída del servicio no acusa a las claves');
  [d] = await f({ api: () => HTML(503) }); assert.deepEqual([d.codigo, ...est(d)], ['servicio', 'correcto', 'sin_comprobar', 'sin_comprobar']);
  [d] = await f({ api: () => J({ reason: 'InvalidPartnerTag' }, 400) }); assert.deepEqual(est(d), ['correcto', 'sin_comprobar', 'fallo']);
  [d] = await f({ api: () => J({ errors: [{ code: 'ItemNotAccessible' }] }) }); assert.deepEqual([d.ok, d.codigo, ...est(d)], [true, 'ok_sin_producto', 'correcto', 'correcto', 'sin_comprobar']);
  [d, s] = await f({}, { credenciales: null, motivo: 'Faltan credenciales.', alternativa: null, forzado: null });
  assert.equal(d.codigo, 'sin_credenciales'); assert.equal(s.peticiones.length, 0);
});

test('API del panel: guardar, comprobar y rotar; estados correctos y sin secretos en respuestas, disco público ni consola', async () => {
  const cookie = await adminCookie();
  const llamar = async (body, c = cookie) => { const r = await ruta.POST({ request: new Request('http://localhost/api/admin/networks', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) }, body: JSON.stringify(body) }) }); const t = await r.text(); return { status: r.status, t, j: r.headers.get('content-type')?.includes('json') ? JSON.parse(t) : null }; };
  const salida = []; const orig = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(orig)) console[k] = (...a) => salida.push(a.map(String).join(' '));
  const productos = path.join(dir, 'products.json'); fs.writeFileSync(productos, '[]');
  const previo = globalThis.fetch;
  try {
    assert.equal((await llamar({ action: 'validate', networkId: 'amazon' }, null)).status, 401, 'exige administrador');
    assert.match((await llamar({ action: 'save', networkId: 'amazon', values: { accessKey: 'AKIA1', secretKey: 'x', trackingId: 'tradylor-21' } })).j.message, /amzn1/);
    assert.equal(Cred.getCredentialValues('amazon'), null, 'lo rechazado no se guarda');
    const g = await llamar({ action: 'save', networkId: 'amazon', values: { ...panel, marketplace: 'www.amazon.es' } });
    assert.equal(g.status, 200); assert.ok(!g.t.includes(SECRETO));
    const vista = g.j.networks.find((n) => n.id === 'amazon');
    assert.deepEqual(vista.fields.map((x) => x.label), ['Credential ID', 'Credential Secret', 'Partner Tag', 'Versión de la credencial', 'Tienda']);
    assert.equal(vista.fields.find((x) => x.key === 'version').value, '3.2'); assert.ok(vista.fields.filter((x) => !x.options).every((x) => !('value' in x)));

    T.olvidarTokens(); globalThis.fetch = async (u) => (esToken(u) ? tokenOk() : J({ type: 'AccessDeniedException', reason: 'AssociateNotEligible', message: `eco ${SECRETO}` }, 403, { 'x-amzn-requestid': 'abc-123-def' }));
    const v = await llamar({ action: 'validate', networkId: 'amazon' });
    assert.equal(v.status, 400); assert.equal(v.j.detalle.codigo, 'no_elegible'); assert.equal(v.j.detalle.tecnico.peticionId, 'abc-123-def');
    assert.equal(v.j.networks.find((n) => n.id === 'amazon').status, 'limited');
    for (const x of [SECRETO, TOKEN, ID]) assert.ok(!v.t.includes(x), 'ni secreto, ni token, ni ID en la respuesta');

    T.olvidarTokens(); globalThis.fetch = async (u) => (esToken(u) ? tokenOk() : J({ itemsResult: { items: [item('B0FPM6W6DB')] } }));
    const ok = await llamar({ action: 'validate', networkId: 'amazon' });
    assert.equal(ok.status, 200); assert.equal(ok.j.networks.find((n) => n.id === 'amazon').status, 'connected');
    assert.match((await llamar({ action: 'save', networkId: 'amazon', values: { accessKey: 'amzn1.otra' } })).j.message, /Credential Secret/);
    assert.equal(Cred.getCredentialValues('amazon').secretKey, SECRETO, 'nada cambia si se rechaza');
    assert.equal((await llamar({ action: 'save', networkId: 'amazon', values: { accessKey: 'amzn1.otra', secretKey: 'rotado' } })).status, 200);
    assert.deepEqual([Cred.getCredentialValues('amazon').accessKey, Cred.getCredentialValues('amazon').secretKey, Cred.getCredentialValues('amazon').trackingId], ['amzn1.otra', 'rotado', 'tradylor-21']);
  } finally { globalThis.fetch = previo; Object.assign(console, orig); }
  assert.equal(fs.readFileSync(productos, 'utf8'), '[]', 'comprobar no toca el catálogo');
  assert.ok(!salida.join('\n').includes(SECRETO) && !salida.join('\n').includes(TOKEN));
});

test('conectar NO abre el catálogo: la sincronización general no llama a Amazon mientras la puerta esté cerrada (exige las dos variables)', async () => {
  Cred.saveCredentials('amazon', panel); let llamadas = 0; const previo = globalThis.fetch;
  globalThis.fetch = async (u) => { llamadas += 1; return esToken(u) ? tokenOk() : J({ searchResult: { items: [item('B0AAAAAAA1')] } }); };
  try {
    const c = new AmazonConnector();
    for (const env of [{}, { AMAZON_CREATORS_CATALOGO: 'true' }, { AMAZON_CREATORS_APROBACION_ESCRITA: 'true' }, { AMAZON_CREATORS_CATALOGO: '1', AMAZON_CREATORS_APROBACION_ESCRITA: 'si' }]) {
      Object.assign(process.env, env);
      assert.deepEqual(await c.searchCanonical({ query: 'x' }), []); assert.deepEqual(await c.search({ query: 'x' }), []);
      for (const k of Object.keys(env)) delete process.env[k];
    }
    assert.equal(llamadas, 0); assert.equal(obtenerEstado('amazon').estado, 'desactivada');
  } finally { globalThis.fetch = previo; Cred.deleteCredentials('amazon'); }
});

test('ciclo comercial: mismo contrato que antes con el cliente único; con entorno propio no mira el panel', async () => {
  Cred.saveCredentials('amazon', panel);
  const s = servidor({ api: () => J({ searchResult: { items: [item('B0AAAAAAA1')] } }) });
  const r = await Ciclo.buscarAmazon('más vendidos hogar', { fetchImpl: s.opts.fetchImpl, env: entorno });
  assert.equal(r.estado, 'ok'); assert.equal(r.productos[0].availability, 'unknown'); assert.equal(r.productos[0].price, 0);
  assert.equal(s.peticiones[0].cuerpo.client_id, 'amzn1.entorno');
  const n = servidor({ api: () => J({ type: 'AccessDeniedException', reason: 'AssociateNotEligible' }, 403) });
  const x = await Ciclo.buscarAmazon('x', { fetchImpl: n.opts.fetchImpl, env: entorno }); assert.equal(x.estado, 'no_elegible'); assert.match(x.mensaje, /AssociateNotEligible/, 'el motor lo necesita para esperar una semana');
  assert.equal((await Ciclo.buscarAmazon('x', { env: {} })).estado, 'sin_credenciales');
  Cred.deleteCredentials('amazon');
});

test('las demás redes conservan sus campos y no reciben los de Amazon', () => {
  const redes = getNetworksOverview();
  for (const id of ['aliexpress', 'ebay', 'awin', 'cj', 'admitad']) { const n = redes.find((x) => x.id === id); assert.ok(n, id); assert.ok(n.fields.every((f) => !f.options && !('value' in f)), id); }
  const fuente = fs.readFileSync(new URL('../../src/pages/upayp1b4.astro', import.meta.url), 'utf8');
  assert.match(fuente, /Comprobar conexión/); assert.match(fuente, /pintarComprobacionAmazon/);
  for (const f of ['connectors/amazon.ts', 'amazon/cliente.ts', 'amazon/errores.ts']) assert.doesNotMatch(fs.readFileSync(new URL(`../../src/lib/networks/${f}`, import.meta.url), 'utf8'), /IP bloqueada|webservices\.amazon|AWS4-HMAC/);
});
