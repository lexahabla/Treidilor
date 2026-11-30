// Grupo 2 · Garantía: ninguna muestra (`estimated`) entra en catálogo ni automatización.
// Redes sin conector oficial → [] + estado; muestras sólo con `muestrasUI: true` (maquetación).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-net-muestras-');
for (const k of Object.keys(process.env)) {
  if (/^(AWIN|EBAY|ALIEXPRESS|CJ|ADMITAD)_/.test(k)) delete process.env[k];
}
fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify({
  networks: { rakuten: { values: { siteId: 'S1', apiToken: 'tok-rakuten' }, status: 'pending' } },
}));

const { GenericConnector } = await import('../../src/lib/networks/connectors/generic.ts');
const { searchCatalogBatch } = await import('../../src/lib/networks/connectors/base.ts');
const { unifiedSearch, getConnector, buscarConEstado, resumenMercados } = await import('../../src/lib/networks/index.ts');
const { obtenerEstado } = await import('../../src/lib/networks/estado.ts');

const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = async () => { throw new Error('no debe haber red en esta prueba'); }; });
test.after(() => { globalThis.fetch = realFetch; });

test('red sin conector oficial: searchCanonical → [] + sin_conector; validate() honesto (sin «fase 2»)', async () => {
  const c = getConnector('rakuten');
  assert.ok(c instanceof GenericConnector);
  assert.deepEqual(await c.searchCanonical({ query: 'x' }), []);
  assert.equal(obtenerEstado('rakuten').estado, 'sin_conector');
  const v = await c.validate();
  assert.equal(v.ok, false);
  assert.doesNotMatch(v.message, /fase 2/);
  assert.match(v.message, /no tiene conector oficial/);
});

test('search() sin muestrasUI → []; con muestrasUI → sólo filas estimated', async () => {
  const c = getConnector('rakuten');
  assert.deepEqual(await c.search({ query: 'x' }), []);
  const maqueta = await c.search({ query: 'x', muestrasUI: true });
  assert.ok(maqueta.length > 0);
  assert.ok(maqueta.every((p) => p.estimated === true));
});

test('searchCatalogBatch y buscarConEstado descartan cualquier estimated aunque un conector lo devuelva', async () => {
  const tramposo = {
    networkId: 'tramposo',
    validate: async () => ({ ok: true, message: '' }),
    search: async () => [],
    searchCanonical: async () => [{ network: 'tramposo', externalId: 'm1', estimated: true }, { network: 'tramposo', externalId: 'r1', estimated: false }],
  };
  assert.deepEqual((await searchCatalogBatch(tramposo, {})).map((p) => p.externalId), ['r1']);
  const { productos, estado } = await buscarConEstado(tramposo, {});
  assert.deepEqual(productos.map((p) => p.externalId), ['r1']);
  assert.equal(estado.estado, 'ok');
  const legado = { networkId: 'legado', validate: async () => ({ ok: true, message: '' }), search: async () => [] };
  const r = await buscarConEstado(legado, {});
  assert.deepEqual(r.productos, []);
  assert.equal(r.estado.estado, 'sin_conector');
});

test('unifiedSearch (público y fallback de build-catalog) no devuelve muestras salvo muestrasUI', async () => {
  const r = await unifiedSearch({ query: 'x', networks: ['rakuten'] });
  assert.equal(r.total, 0);
  const ui = await unifiedSearch({ query: 'x', networks: ['rakuten'], muestrasUI: true });
  assert.ok(ui.total > 0 && ui.results.every((p) => p.estimated));
});

test('resumen de mercados por proveedor para el panel', () => {
  const r = resumenMercados();
  const porRed = Object.fromEntries(r.map((x) => [x.red, x]));
  assert.ok(porRed.ebay.mercados.includes('DE'));
  assert.deepEqual(porRed.amazon.mercados, ['ES']);
  assert.ok(porRed.aliexpress.mercados.includes('FR'));
});
