// GET /api/products/search consume cuota de los proveedores: solo un administrador con sesión o el token de API.
// Red simulada y credenciales ficticias: ninguna llamada sale del equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie, apiRequest, mockFetch } from './_helpers.mjs';

setupIsolatedData('treidilor-products-search-');
Object.assign(process.env, {
  ALIEXPRESS_APP_KEY: 'ficticia', ALIEXPRESS_APP_SECRET: 'ficticio', ALIEXPRESS_TRACKING_ID: '', ALIEXPRESS_SERVER_URL: '',
  EBAY_CLIENT_ID: 'ficticio', EBAY_CLIENT_SECRET: 'ficticio', EBAY_CAMPAIGN_ID: '5338000001',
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
const { authenticateUser, createAdminSession } = await import('../../src/lib/adminAuth.ts');
const { createUser } = await import('../../src/lib/userStore.ts');

const CONSULTAS = ['', '?q=prueba', '?category=hogar&limit=1', '?q=otra&limit=50&page=7', '?networks=aliexpress', '?network=ebay'];

async function pedir(consulta, opciones = {}, cabeceras) {
  llamadas.length = 0;
  const ruta = `/api/products/search${consulta}`;
  const request = apiRequest(ruta, { method: 'GET', ...opciones });
  for (const [k, v] of Object.entries(cabeceras ?? {})) request.headers.set(k, v);
  const respuesta = await GET({ request, url: new URL(request.url) });
  return { respuesta, salientes: llamadas.length };
}

async function exigirRechazo(opciones, cabeceras) {
  for (const consulta of CONSULTAS) {
    const { respuesta, salientes } = await pedir(consulta, opciones, cabeceras);
    assert.equal(respuesta.status, 401, consulta || '(sin parámetros)');
    assert.equal(salientes, 0, `llamadas salientes en ${consulta || '(sin parámetros)'}`);
    assert.equal(respuesta.headers.get('cache-control'), 'private, no-store');
    const cuerpo = await respuesta.json();
    assert.equal(cuerpo.success, false);
    assert.equal(cuerpo.products, undefined);
  }
}

test('BUSQUEDA-anonima: 401, sin llamadas a proveedores y sin caché', async () => {
  await exigirRechazo();
});

test('BUSQUEDA-token-incorrecto: 401 y sin llamadas', async () => {
  for (const authorization of ['Bearer otro-token', 'Bearer ', 'Bearer test-token-1234', 'Basic test-token-123', 'test-token-123']) {
    await exigirRechazo({}, { Authorization: authorization });
  }
});

test('BUSQUEDA-sin-token-configurado: la ruta sigue cerrada', async () => {
  const previo = process.env.TRADYLOR_API_TOKEN;
  process.env.TRADYLOR_API_TOKEN = '';
  try {
    await exigirRechazo();
    await exigirRechazo({ token: true });
  } finally {
    process.env.TRADYLOR_API_TOKEN = previo;
  }
});

test('BUSQUEDA-usuario-sin-rol: una sesión que no es de administrador recibe 401 sin llamadas', async () => {
  await adminCookie();
  const admin = authenticateUser('tester', 'Test-pass-123');
  createUser({ username: 'lector', password: 'Lector-pass-123', name: 'Lector', role: 'user' }, admin);
  const lector = authenticateUser('lector', 'Lector-pass-123');
  assert.equal(lector?.role, 'user', 'el usuario de prueba debe existir sin rol de administrador');
  await exigirRechazo({ cookie: createAdminSession(lector).split(';')[0] });
});

test('BUSQUEDA-cookie-falsificada: 401 y sin llamadas', async () => {
  const cookie = await adminCookie();
  await exigirRechazo({ cookie: `${cookie.slice(0, -4)}0000` });
});

test('BUSQUEDA-administrador: con sesión de administrador responde y consulta los proveedores', async () => {
  // Con cookie se exige además la cabecera propia (ver products-search-csrf.test.mjs).
  const { respuesta, salientes } = await pedir('?q=prueba', { cookie: await adminCookie() }, { 'X-Product-Search': '1' });
  assert.equal(respuesta.status, 200);
  assert.ok(salientes > 0);
  assert.equal(respuesta.headers.get('cache-control'), 'private, no-store');
  const cuerpo = await respuesta.json();
  assert.equal(cuerpo.success, true);
  assert.equal(cuerpo.authenticated, true);
});

test('BUSQUEDA-token-valido: el token de API sigue sirviendo', async () => {
  const { respuesta, salientes } = await pedir('?q=prueba', { token: true });
  assert.equal(respuesta.status, 200);
  assert.ok(salientes > 0);
  assert.equal(respuesta.headers.get('cache-control'), 'private, no-store');
});

test('BUSQUEDA-panel: el panel ya no lanza búsquedas externas al elegir una categoría', () => {
  const panel = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'pages', 'upayp1b4.astro'), 'utf8');
  assert.ok(!panel.includes('/api/products/search'));
  assert.ok(panel.includes('async function selectCategory(category)'), 'la selección de categoría se conserva');
});
