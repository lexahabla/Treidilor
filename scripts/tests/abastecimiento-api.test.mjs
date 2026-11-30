// Abastecimiento · API admin: autenticación (sesión de admin o token), mismo origen con sesión, resumen de sólo
// lectura y simulación del lote sin escrituras. Datos AISLADOS, sin red ni IA.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie, apiRequest } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-abast-api-');
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify([{ id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: ['auriculares'], parentId: null }]));
fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: '2026-11-29T00:00:00Z', products: [{
  network: 'aliexpress', externalId: '1005003000000001', affiliateUrl: 'https://s.click.aliexpress.com/e/_x', directUrl: 'https://es.aliexpress.com/item/1005003000000001.html',
  title: 'Auriculares bluetooth de prueba', price: 12, originalPrice: 15, currency: 'EUR', inStock: true, availability: 'in_stock',
  mainImage: 'https://ae01.alicdn.com/kf/1.jpg', extraImages: [], merchantName: 'Tienda', merchantId: 't', category: 'Audio', syncedAt: '2026-11-29T00:00:00Z',
}] }));
fs.writeFileSync(path.join(dir, 'build-catalog-job.json'), JSON.stringify({ id: '2026-11-01T00:51:20.478Z', status: 'running', crossMerchantGroups: 253, processed: 8 }));

const resumenRoute = await import('../../src/pages/api/admin/abastecimiento/index.ts');
const simularRoute = await import('../../src/pages/api/admin/abastecimiento/simular-lote.ts');
// users.json lo crea el inicio de sesión de prueba (adminCookie), no estas rutas.
const foto = () => Object.fromEntries(fs.readdirSync(dir).filter((f) => f !== 'users.json' && fs.statSync(path.join(dir, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
const get = (req) => resumenRoute.GET({ request: req, url: new URL(req.url) });

test('GET resumen: 401 sin autenticación; 200 con token o sesión; no escribe nada (ni corrige el job)', async () => {
  const antes = foto();
  assert.equal((await get(apiRequest('/api/admin/abastecimiento', { method: 'GET' }))).status, 401);
  const res = await get(apiRequest('/api/admin/abastecimiento', { method: 'GET', token: true }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.resumen.totales.descubiertos, 1);
  assert.equal(body.resumen.politica.autopublicacion, false);
  assert.equal(body.resumen.politica.interruptorGlobal, false);
  assert.equal(body.resumen.construirCatalogo.status, 'interrupted', 'el resumen muestra el estado real del job atascado');
  const conSesion = await get(apiRequest('/api/admin/abastecimiento', { method: 'GET', cookie: await adminCookie() }));
  assert.equal(conSesion.status, 200);
  assert.deepEqual(foto(), antes, 'GET no escribe');
});

test('POST simular-lote: 401 sin autenticación; 403 con sesión desde otro origen; 400 con límite no válido', async () => {
  assert.equal((await simularRoute.POST({ request: apiRequest('/api/admin/abastecimiento/simular-lote', { body: {} }) })).status, 401);
  const cookie = await adminCookie();
  const ajeno = new Request('http://localhost/api/admin/abastecimiento/simular-lote', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal((await simularRoute.POST({ request: ajeno })).status, 403);
  assert.equal((await simularRoute.POST({ request: apiRequest('/api/admin/abastecimiento/simular-lote', { body: { limite: -1 }, token: true }) })).status, 400);
});

test('POST simular-lote con token: plan en simulación, sin ejecutar y sin escribir nada', async () => {
  const antes = foto();
  const res = await simularRoute.POST({ request: apiRequest('/api/admin/abastecimiento/simular-lote', { body: { limite: 3 }, token: true }) });
  assert.equal(res.status, 200);
  const { plan } = await res.json();
  assert.equal(plan.modo, 'simulacion');
  assert.equal(plan.ejecutado, false);
  assert.ok(plan.bloqueos.includes('interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED'));
  assert.deepEqual(foto(), antes);
});
