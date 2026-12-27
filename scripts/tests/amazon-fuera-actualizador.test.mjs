// Amazon no se actualiza con servicios de pago por ninguna vía: programador, botón, petición a mano, configuración guardada, variables ni reimportación.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, apiRequest, jsonOf, mockFetch, setupIsolatedData, writeCatalog } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-amazon-fuera-');
// El peor caso: clave puesta, programador encendido y Amazon habilitada en la configuración antigua.
Object.assign(process.env, { SCRAPER_API_KEY: 'clave-de-mentira', APIFY_TOKEN: 'token-de-mentira', OFFER_REFRESH_SOURCES: 'amazon', OFFER_REFRESH_EXTRA_SOURCES: 'amazon' });
const salidas = []; const restaurar = mockFetch((u) => { salidas.push(String(u).split('?')[0]); throw new Error('PRUEBA: sin red'); }); test.after(() => restaurar());
const R = await import('../../src/lib/offerRefresh.ts');
const ASIN = 'B0ABCDEFGH';
const amz = (x = {}) => ({ id: 'am-1', slug: 'am-1', title: 'Producto de Amazon', price: 50, currency: 'EUR', network: 'amazon', asin: ASIN, sourceId: ASIN, inStock: true, affiliateUrl: `https://www.amazon.es/dp/${ASIN}`, image: '/x.jpg', pros: [], cons: [], priceHistory: [{ date: '2026-12-01', price: 50 }], ...x });
const RUTA = path.join(dir, 'products.json'); const leer = () => fs.readFileSync(RUTA, 'utf-8');

test('ni el programador ni «todo el catálogo» ni una selección consultan o tocan una ficha de Amazon', async () => {
  // La segunda no declara la red, pero su enlace es de Amazon.
  writeCatalog(dir, [amz(), amz({ id: 'am-2', network: 'otra', asin: undefined })]); const antes = leer();
  fs.writeFileSync(path.join(dir, 'offer-refresh.json'), JSON.stringify({ sources: { amazon: { enabled: true, everyHours: 1, batchSize: 50, maxPerDay: 1000 } } }));
  const schedule = R.applySourceAllowlist(await R.readScheduleConfig()); assert.equal(schedule.amazon.enabled, false, 'la configuración guardada no la reactiva');
  for (const o of [{ onlyDue: true, mode: 'scheduled', schedule }, { all: true }, { ids: ['am-1', 'am-2'] }, { onlyDue: true, schedule: { amazon: { enabled: true, everyHours: 1, batchSize: 50, maxAgeHours: 72 } } }]) {
    const r = await R.refreshOffers({ ...o, evaluateAlerts: false }); assert.ok(r.results.every((x) => x.status === 'skipped' && x.attempts === 0));
  }
  assert.equal(leer(), antes); assert.deepEqual(salidas, []);
});

test('no se puede volver a encender desde el panel ni con variables', async () => {
  await assert.rejects(() => R.writeScheduleConfig('Amazon', { enabled: true }), /excluida/); await R.ensureExtraAdapters(); assert.ok(!R.DEFAULT_ADAPTERS.some((a) => a.networks.includes('amazon')));
  const api = await import('../../src/pages/api/admin/offers/refresh.ts'); const cookie = await adminCookie();
  const c = await api.POST({ request: apiRequest('/x', { body: { action: 'config', network: 'amazon', enabled: true }, cookie }) }); assert.equal(c.status, 400); assert.match((await jsonOf(c)).message, /excluida/);
  const e = await jsonOf(await api.POST({ request: apiRequest('/x', { body: { ids: ['am-1'] }, cookie }) })); assert.equal(e.report.results[0].status, 'skipped');
  const g = await jsonOf(await api.GET({ request: apiRequest('/x', { method: 'GET', cookie }) })); const p = g.platforms.find((x) => x.network === 'amazon'); assert.match(p.stateLabel, /excluida/); assert.equal(p.enabled, false); assert.equal(p.withSource, 0); assert.deepEqual(salidas, []);
});

test('reimportar un ASIN que ya está en el catálogo se rechaza antes de gastar', async () => {
  writeCatalog(dir, [amz()]); const { importAmazonProduct } = await import('../../src/lib/amazonImport.ts'); const antes = leer();
  const r = await importAmazonProduct(`https://www.amazon.es/dp/${ASIN}`); assert.equal(r.success, false); assert.match(r.message, /ya está en el catálogo/); assert.deepEqual(salidas, []); assert.equal(leer(), antes);
});

test('las demás redes se siguen actualizando', async () => {
  writeCatalog(dir, [amz(), amz({ id: 'al-1', network: 'aliexpress', asin: undefined, sourceId: '1005000001', affiliateUrl: 'https://es.aliexpress.com/item/1005000001.html' })]);
  const fuente = { id: 'p', networks: ['aliexpress'], resolveSource: () => ({ type: 't', id: '1005000001' }), fetch: async () => ({ price: 45, currency: 'EUR', inStock: true }) }; R.DEFAULT_ADAPTERS.push(fuente);
  const r = await R.refreshOffers({ all: true, evaluateAlerts: false }); assert.deepEqual(r.results.map((x) => [x.id, x.status]).sort(), [['al-1', 'updated'], ['am-1', 'skipped']]);
  const d = JSON.parse(leer()); assert.equal(d.find((x) => x.id === 'al-1').price, 45); assert.deepEqual(d.find((x) => x.id === 'am-1'), amz());
});
