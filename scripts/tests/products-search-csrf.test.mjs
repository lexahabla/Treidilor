// GET /api/products/search con sesión de cookie: sólo desde el propio sitio y con la cabecera propia (CSRF).
// El token de API no depende de la cookie. Red simulada y credenciales ficticias: ninguna llamada sale del equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData, adminCookie, apiRequest, mockFetch } from './_helpers.mjs';

setupIsolatedData('treidilor-products-search-csrf-');
Object.assign(process.env, {
  ALIEXPRESS_APP_KEY: 'ficticia', ALIEXPRESS_APP_SECRET: 'ficticio', ALIEXPRESS_TRACKING_ID: '', ALIEXPRESS_SERVER_URL: '',
  EBAY_CLIENT_ID: 'ficticio', EBAY_CLIENT_SECRET: 'ficticio', EBAY_CAMPAIGN_ID: '5338000001', PUBLIC_SITE_URL: '',
});

const llamadas = [];
const restaurar = mockFetch(async (destino) => {
  const url = new URL(String(destino));
  llamadas.push(url.host);
  const cuerpo = url.pathname.includes('oauth') ? { access_token: 'ficticio', expires_in: 7200 } : {};
  return new Response(JSON.stringify(cuerpo), { status: 200, headers: { 'content-type': 'application/json' } });
});
test.after(restaurar);

const { GET } = await import('../../src/pages/api/products/search.ts');
const { sameOrigin, origenPropio } = await import('../../src/lib/alertsHttp.ts');

const PROPIA = { 'X-Product-Search': '1' };

async function pedir(cabeceras, opciones = {}) {
  llamadas.length = 0;
  const request = apiRequest('/api/products/search?q=prueba', { method: 'GET', ...opciones });
  for (const [k, v] of Object.entries(cabeceras)) request.headers.set(k, v);
  const respuesta = await GET({ request, url: new URL(request.url) });
  return { respuesta, salientes: llamadas.length };
}

async function exigirOrigenRechazado(cabeceras) {
  const { respuesta, salientes } = await pedir(cabeceras, { cookie: await adminCookie() });
  assert.equal(respuesta.status, 403, JSON.stringify(cabeceras));
  assert.equal(salientes, 0, `llamadas salientes con ${JSON.stringify(cabeceras)}`);
  assert.equal(respuesta.headers.get('cache-control'), 'private, no-store');
  const cuerpo = await respuesta.json();
  assert.equal(cuerpo.success, false);
  assert.equal(cuerpo.products, undefined);
}

async function exigirAceptada(cabeceras, opciones) {
  const { respuesta, salientes } = await pedir(cabeceras, opciones);
  assert.equal(respuesta.status, 200, JSON.stringify(cabeceras));
  assert.ok(salientes > 0);
}

test('CSRF-sin-cabecera-propia: imagen, enlace o navegación con la sesión no lanzan búsquedas', async () => {
  await exigirOrigenRechazado({});
  await exigirOrigenRechazado({ 'Sec-Fetch-Site': 'cross-site' });
  await exigirOrigenRechazado({ 'Sec-Fetch-Site': 'same-origin' });
  await exigirOrigenRechazado({ Origin: 'http://localhost' });
  await exigirOrigenRechazado({ 'X-Product-Search': '0' });
});

test('CSRF-origen-no-autorizado: aun con la cabecera propia se rechaza', async () => {
  for (const sitio of ['cross-site', 'same-site', 'none']) await exigirOrigenRechazado({ ...PROPIA, 'Sec-Fetch-Site': sitio });
  for (const origen of ['https://atacante.example', 'https://otro.treidilor.com', 'https://treidilor.com.atacante.example', 'null']) {
    await exigirOrigenRechazado({ ...PROPIA, Origin: origen });
  }
});

test('CSRF-panel-legitimo: sesión de administrador desde el propio sitio', async () => {
  const cookie = await adminCookie();
  await exigirAceptada({ ...PROPIA, 'Sec-Fetch-Site': 'same-origin' }, { cookie });
  await exigirAceptada({ ...PROPIA }, { cookie });
  await exigirAceptada({ ...PROPIA, Origin: 'http://localhost' }, { cookie });
  await exigirAceptada({ ...PROPIA, Origin: 'https://treidilor.com' }, { cookie });
});

test('CSRF-token: el token de API no necesita cabecera propia ni mismo origen', async () => {
  await exigirAceptada({}, { token: true });
  await exigirAceptada({ Origin: 'https://automatizacion.example', 'Sec-Fetch-Site': 'cross-site' }, { token: true });
  await exigirAceptada({}, { token: true, cookie: await adminCookie() });
});

test('CSRF-cabecera-sin-credenciales: no sustituye a la autenticación', async () => {
  for (const cabeceras of [PROPIA, { ...PROPIA, Authorization: 'Bearer otro-token' }]) {
    const { respuesta, salientes } = await pedir(cabeceras);
    assert.equal(respuesta.status, 401);
    assert.equal(salientes, 0);
  }
});

test('CSRF-resto-de-rutas: sameOrigin conserva su comportamiento', () => {
  const peticion = (method, headers) => new Request('http://localhost/x', { method, headers });
  const ajeno = { origin: 'https://atacante.example' };
  assert.equal(sameOrigin(peticion('GET', ajeno)), true);
  assert.equal(sameOrigin(peticion('HEAD', ajeno)), true);
  assert.equal(sameOrigin(peticion('POST', ajeno)), false);
  assert.equal(sameOrigin(peticion('POST', {})), true);
  assert.equal(origenPropio(peticion('GET', ajeno)), false);
});
