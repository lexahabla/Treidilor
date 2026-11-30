// «Construir catálogo» en segundo plano: job atascado, reanudación, idempotencia, tramos atómicos y lotes reversibles.
// Datos AISLADOS (os.tmpdir), sin red ni IA: los grupos se inyectan (deps.prepareGroups) y la escritura usa el
// motor REAL (`buildAndUpsertProducts`, identidad por sourceId + updateCatalog atómico).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-bc-job-');
process.env.BUILD_CATALOG_LEASE_MS = '200';
process.env.BUILD_CATALOG_CONCURRENCY = '2';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JOB = path.join(dir, 'build-catalog-job.json');
const PRODUCTS = path.join(dir, 'products.json');

const job = await import('../../src/lib/buildCatalog/job.ts');
const bc = await import('../../src/pages/api/v1/products/build-catalog.ts');
const reg = await import('../../src/lib/abastecimiento/registroLotes.ts');

const readProducts = () => JSON.parse(fs.readFileSync(PRODUCTS, 'utf8'));
const readJob = () => JSON.parse(fs.readFileSync(JOB, 'utf8'));
const reset = () => {
  for (const f of fs.readdirSync(dir)) if (/^(build-catalog|abastecimiento)/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  fs.writeFileSync(PRODUCTS, '[]');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Grupo cross-merchant mínimo con la forma que consume buildSingleProduct. */
export function grupo(i) {
  const id = String(1005000000000 + i);
  const url = `https://es.aliexpress.com/item/${id}.html`;
  const canonical = {
    network: 'aliexpress', externalId: id, affiliateUrl: url, directUrl: url,
    title: `Auriculares de prueba modelo ${i} bluetooth`, description: 'desc', price: 10 + i, originalPrice: 12 + i,
    currency: 'EUR', mainImage: `https://img.invalid/${i}.jpg`, extraImages: [], merchantName: `Tienda ${i}`,
    category: 'Audio', rating: 4.5, reviewCount: 10, extra: {}, inStock: true, availability: 'in_stock', commissionRate: 5, estimatedCommission: 0.5,
  };
  return {
    canonical, variants: [], bestPrice: canonical.price, bestOriginalPrice: canonical.originalPrice, bestCommissionRate: 5,
    bestCommissionAmount: 0.5, bestRating: 4.5, bestSales: 0, allNetworks: ['aliexpress'], allAffiliateUrls: { aliexpress: url },
    allDirectUrls: { aliexpress: url }, allMerchantNames: { aliexpress: `Tienda ${i}` }, allExtraImages: [], allPrices: { aliexpress: canonical.price },
    allOriginalPrices: {}, allCurrencies: { aliexpress: 'EUR' }, category: 'Sonido', categoryId: 'sonido', subcategoryId: undefined, isHSR: false, hsrScore: 0,
  };
}
const GRUPOS = Array.from({ length: 7 }, (_, i) => grupo(i + 1));
const prepareGroups = async () => ({ groups: structuredClone(GRUPOS), networksQueried: ['aliexpress'], rawTotal: 7, afterQualityFilter: 7, errors: [] });
const ids = (list) => list.map((p) => p.sourceId).sort();
const sinDuplicados = (list) => assert.equal(new Set(ids(list)).size, list.length, 'no hay fichas duplicadas por sourceId');

test('el job real atascado del 01/11 (sin latido) se detecta y se PERSISTE como «interrupted», sin punto de control', () => {
  reset();
  fs.writeFileSync(JOB, JSON.stringify({
    id: '2026-11-01T00:51:20.478Z', status: 'running', networksQueried: ['amazon', 'aliexpress', 'ebay'], rawTotal: 410, afterQualityFilter: 388,
    crossMerchantGroups: 253, processed: 8, upserted: 8, updated: 0, current: 'Audífonos inalámbricos Lenovo LP40 Bluetooth', enrich: true, dryRun: false,
    startedAt: '2026-11-01T00:51:20.478Z', finishedAt: null, message: 'Procesados 8 de 253 grupo(s) (8 nuevos, 0 actualizados).', errors: [], report: null,
  }));
  assert.equal(job.isBuildCatalogJobRunning(), false);
  const st = job.getBuildCatalogJob();
  assert.equal(st.status, 'interrupted');
  assert.equal(st.resumable, false);
  assert.match(st.message, /sólo en memoria/);
  assert.equal(readJob().status, 'interrupted', 'el estado corregido queda en disco');
  const r = job.startBuildCatalogJob({ resume: true, enrich: false });
  assert.equal(r.ok, false, 'sin punto de control no se puede reanudar');
});

test('un «running» de OTRA instancia con arriendo vigente bloquea; al vencer el arriendo pasa a «interrupted»', async () => {
  reset();
  fs.writeFileSync(JOB, JSON.stringify({ id: 'otro', status: 'running', owner: 'otra-instancia', heartbeatAt: new Date().toISOString(), crossMerchantGroups: 3, processed: 1 }));
  assert.equal(job.isBuildCatalogJobRunning(), true);
  assert.equal(job.startBuildCatalogJob({ enrich: false }, { prepareGroups }).ok, false);
  await sleep(300);
  assert.equal(job.getBuildCatalogJob().status, 'interrupted');
  assert.equal(job.isBuildCatalogJobRunning(), false);
});

test('interrupción REAL a mitad (proceso terminado) → «interrupted» reanudable → reanudar sin duplicar', async () => {
  reset();
  // Proceso hijo: procesa por tramos de 2 y MUERE (process.exit, sin finally) al empezar el 3.er tramo.
  const hijo = `
    const job = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src/lib/buildCatalog/job.ts')).href)});
    const bc = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src/pages/api/v1/products/build-catalog.ts')).href)});
    const grupos = ${JSON.stringify(GRUPOS)};
    let tramo = 0;
    const r = job.startBuildCatalogJob({ enrich: false, concurrency: 2 }, {
      prepareGroups: async () => ({ groups: grupos, networksQueried: ['aliexpress'], rawTotal: 7, afterQualityFilter: 7, errors: [] }),
      buildBatch: async (g, d, e, o) => { if (++tramo === 3) process.exit(9); return bc.buildAndUpsertProducts(g, d, e, o); },
    });
    await r.done;`;
  const res = spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', '--input-type=module', '-e', hijo], {
    cwd: ROOT, env: { ...process.env }, encoding: 'utf8',
  });
  assert.equal(res.status, 9, `el hijo muere a mitad: ${res.stderr}`);
  assert.equal(readJob().status, 'running', 'el proceso muerto deja «running» en disco (como en producción)');
  assert.equal(readProducts().length, 4, 'sólo están escritos los 2 tramos confirmados');
  await sleep(300); // vence el arriendo
  const st = job.getBuildCatalogJob();
  assert.equal(st.status, 'interrupted');
  assert.equal(st.confirmedGroups, 4);
  assert.equal(st.resumable, true);
  const r = job.startBuildCatalogJob({ resume: true }, {});
  assert.equal(r.ok, true, r.message);
  await r.done;
  const fin = readJob();
  assert.equal(fin.status, 'done');
  assert.equal(fin.confirmedGroups, 7);
  assert.equal(fin.resumedFrom, 4);
  const list = readProducts();
  assert.equal(list.length, 7);
  sinDuplicados(list);
});

test('ejecutarlo dos veces no duplica: la segunda vez sólo actualiza', async () => {
  reset();
  let r = job.startBuildCatalogJob({ enrich: false, concurrency: 3 }, { prepareGroups });
  await r.done;
  assert.equal(readJob().upserted, 7);
  r = job.startBuildCatalogJob({ enrich: false, concurrency: 3 }, { prepareGroups });
  await r.done;
  const st = readJob();
  assert.equal(st.status, 'done');
  assert.equal(st.upserted, 0, 'ninguna ficha nueva en la repetición');
  const list = readProducts();
  assert.equal(list.length, 7);
  sinDuplicados(list);
});

test('un fallo dentro de un tramo no escribe NADA de ese tramo; el job queda «error» y se reanuda', async () => {
  reset();
  let llamadas = 0;
  const r = job.startBuildCatalogJob({ enrich: false, concurrency: 3 }, {
    prepareGroups,
    // El 2.º tramo construye su 1.er producto y falla en el 2.º (fallo a MITAD del tramo).
    buildBatch: async (g, d, e, o) => {
      if (++llamadas === 2) {
        const roto = structuredClone(g);
        roto[1] = { ...roto[1], canonical: null };
        return bc.buildAndUpsertProducts(roto, d, e, o);
      }
      return bc.buildAndUpsertProducts(g, d, e, o);
    },
  });
  await r.done;
  const st = readJob();
  assert.equal(st.status, 'error');
  assert.equal(st.confirmedGroups, 3);
  assert.equal(st.resumable, true);
  assert.equal(readProducts().length, 3, 'el tramo fallido no dejó ninguna ficha a medias');
  const r2 = job.startBuildCatalogJob({ resume: true }, {});
  await r2.done;
  assert.equal(readJob().status, 'done');
  assert.equal(readProducts().length, 7);
  sinDuplicados(readProducts());
});

test('cada tramo es un lote reversible; la reversión conserva los cambios legítimos posteriores', async () => {
  reset();
  const r = job.startBuildCatalogJob({ enrich: false, concurrency: 4 }, { prepareGroups });
  await r.done;
  const st = readJob();
  assert.equal(st.batches.length, 2);
  const [primero] = st.batches;
  assert.ok(primero.lote, 'el tramo tiene lote');
  const lote = reg.leerLote(primero.lote);
  assert.equal(lote.cambios.length, 4);
  // Cambio legítimo posterior en UNA de las fichas del tramo.
  const editada = lote.cambios[0].productId;
  const list = readProducts();
  list.find((p) => p.id === editada).title = 'Título corregido a mano';
  fs.writeFileSync(PRODUCTS, JSON.stringify(list, null, 2));
  const rev = reg.revertirLote(primero.lote);
  assert.equal(rev.ok, true);
  assert.equal(rev.revertidos.length, 3);
  assert.deepEqual(rev.conservados, [{ productId: editada, motivo: 'modificada_despues_del_lote' }]);
  const despues = readProducts();
  assert.equal(despues.length, 4, 'quedan las 3 del 2.º tramo + la editada');
  assert.ok(despues.some((p) => p.id === editada && p.title === 'Título corregido a mano'));
  assert.equal(reg.leerLote(primero.lote).estado, 'revertido_parcial');
  // Idempotente.
  assert.equal(reg.revertirLote(primero.lote).mensaje, 'El lote ya estaba revertido.');
});

test('cancelar deja «cancelled» en disco (antes quedaba «running») y es reanudable', async () => {
  reset();
  let tramo = 0;
  const r = job.startBuildCatalogJob({ enrich: false, concurrency: 2 }, {
    prepareGroups,
    buildBatch: async (g, d, e, o) => { if (++tramo === 1) job.cancelBuildCatalogJob(); return bc.buildAndUpsertProducts(g, d, e, o); },
  });
  await r.done;
  const st = readJob();
  assert.equal(st.status, 'cancelled');
  assert.equal(st.confirmedGroups, 2);
  assert.equal(st.resumable, true);
});

test('simulación (dryRun) no escribe fichas ni lotes', async () => {
  reset();
  const r = job.startBuildCatalogJob({ enrich: false, dryRun: true }, { prepareGroups });
  await r.done;
  assert.equal(readJob().status, 'done');
  assert.equal(readProducts().length, 0);
  assert.equal(fs.existsSync(path.join(dir, 'abastecimiento-lotes.json')), false);
});
