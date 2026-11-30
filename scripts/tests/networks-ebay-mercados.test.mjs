// Grupo 2 · eBay por mercado: id oficial de marketplace, filtro deliveryCountry, origen conservado,
// errores → [] + estado y nunca muestras. Todo con fetch simulado (sin red real).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-net-ebay-');
const SECRETO = 'secreto-ebay-NO-DEBE-SALIR';
fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify({
  networks: { ebay: { values: { clientId: 'cliente-prueba', clientSecret: SECRETO, campaignId: '5338000000' }, status: 'connected' } },
}));

const { EbayConnector, cabecerasEbay, filtrosEbay } = await import('../../src/lib/networks/connectors/ebay.ts');
const { mercadoEbay, paisDeMarketplaceEbay } = await import('../../src/lib/networks/mercados.ts');
const { buscarConEstado, obtenerEstado, reiniciarEstados } = await import('../../src/lib/networks/estado.ts');

const realFetch = globalThis.fetch;
const logs = [];
for (const nivel of ['log', 'warn', 'error']) {
  const original = console[nivel];
  console[nivel] = (...args) => { logs.push(args.map(String).join(' ')); if (process.env.DEBUG_TESTS) original(...args); };
}
test.after(() => { globalThis.fetch = realFetch; });

/** fetch simulado: token OAuth + búsqueda Browse. Guarda las peticiones. */
function simular({ busqueda = { itemSummaries: [] }, statusBusqueda = 200 } = {}) {
  const llamadas = [];
  globalThis.fetch = async (url, init = {}) => {
    llamadas.push({ url: String(url), init });
    if (String(url).includes('/identity/v1/oauth2/token')) {
      return new Response(JSON.stringify({ access_token: 'token-app', expires_in: 7200 }), { status: 200 });
    }
    return new Response(JSON.stringify(busqueda), { status: statusBusqueda });
  };
  return llamadas;
}

const itemDE = {
  itemId: 'v1|111|0',
  title: 'Akkuschrauber 18V',
  price: { value: '59.90', currency: 'EUR' },
  itemWebUrl: 'https://www.ebay.de/itm/111',
  itemAffiliateWebUrl: 'https://www.ebay.de/itm/111?mkcid=1&campid=5338000000',
  seller: { username: 'verkaeufer_x', feedbackPercentage: '99.1', feedbackScore: 1200 },
  itemLocation: { country: 'DE' },
  categories: [{ categoryId: '42', categoryName: 'Akkuschrauber' }],
  buyingOptions: ['FIXED_PRICE'],
  shippingOptions: [{ shippingCost: { value: '4.99', currency: 'EUR' }, shipToLocations: { countryCode: 'ES' } }],
};

test('ids oficiales de marketplace (guion bajo) y país inverso', () => {
  assert.equal(mercadoEbay('es').marketplaceId, 'EBAY_ES');
  assert.equal(mercadoEbay('DE').marketplaceId, 'EBAY_DE');
  assert.equal(mercadoEbay('uk').marketplaceId, 'EBAY_GB');
  assert.equal(mercadoEbay('US').moneda, 'USD');
  assert.equal(mercadoEbay('JP'), null);
  assert.equal(paisDeMarketplaceEbay('EBAY-ES'), 'ES', 'admite el formato legado');
  assert.equal(paisDeMarketplaceEbay('EBAY_DE'), 'DE');
});

test('cabeceras y filtros del mercado: EBAY_FR, contexto codificado con campaña, deliveryCountry', () => {
  const fr = mercadoEbay('FR');
  const h = cabecerasEbay('tok', fr, '5338000000');
  assert.equal(h['X-EBAY-C-MARKETPLACE-ID'], 'EBAY_FR');
  assert.equal(h['Content-Language'], 'fr-FR');
  assert.equal(h['X-EBAY-C-ENDUSERCTX'], 'contextualLocation=country%3DFR,affiliateCampaignId=5338000000');
  assert.equal(filtrosEbay({}, fr), 'deliveryCountry:FR');
  assert.equal(filtrosEbay({ paisOrigen: 'de', inStockOnly: true }, fr), 'deliveryCountry:FR,itemLocationCountry:DE,buyingOptions:{FIXED_PRICE}');
});

test('sin mercado → EBAY_ES + deliveryCountry:ES (comportamiento por defecto, ya no «EBAY-ES»)', async () => {
  const llamadas = simular();
  await new EbayConnector().searchCanonical({ query: 'taladro', limit: 5 });
  const busqueda = llamadas.find((c) => c.url.includes('/item_summary/search'));
  assert.ok(busqueda);
  assert.equal(busqueda.init.headers['X-EBAY-C-MARKETPLACE-ID'], 'EBAY_ES');
  const u = new URL(busqueda.url);
  assert.equal(u.searchParams.get('filter'), 'deliveryCountry:ES');
  assert.equal(u.searchParams.get('q'), 'taladro');
});

test('mercado DE: petición a EBAY_DE y cada producto conserva mercado, marketplace, país, moneda y vendedor', async () => {
  reiniciarEstados();
  const llamadas = simular({ busqueda: { itemSummaries: [itemDE] } });
  const [p] = await new EbayConnector().searchCanonical({ query: 'akkuschrauber', mercado: 'DE' });
  const busqueda = llamadas.find((c) => c.url.includes('/item_summary/search'));
  assert.equal(busqueda.init.headers['X-EBAY-C-MARKETPLACE-ID'], 'EBAY_DE');
  assert.equal(new URL(busqueda.url).searchParams.get('filter'), 'deliveryCountry:DE');
  assert.equal(p.mercado, 'DE');
  assert.equal(p.marketplaceOrigen, 'EBAY_DE');
  assert.equal(p.paisOrigen, 'DE');
  assert.equal(p.currency, 'EUR');
  assert.equal(p.merchantName, 'verkaeufer_x');
  assert.equal(p.categoriaOrigen, 'Akkuschrauber');
  // shipToLocations declara sólo ES, no DE → no se afirma el envío
  assert.equal(p.envioAMercado, null);
  assert.equal(p.estimated, undefined);
  assert.equal(obtenerEstado('ebay').estado, 'ok');
});

test('mercado ES con envío declarado a ES → envioAMercado true', async () => {
  simular({ busqueda: { itemSummaries: [itemDE] } });
  const [p] = await new EbayConnector().searchCanonical({ query: 'x', mercado: 'ES' });
  assert.equal(p.envioAMercado, true);
  assert.equal(p.paisOrigen, 'DE', 'artículo ubicado en Alemania, vendido a España');
});

test('mercado sin marketplace eBay → [] + mercado_no_soportado, sin llamar a la red', async () => {
  const llamadas = simular();
  const r = await new EbayConnector().searchCanonical({ query: 'x', mercado: 'JP' });
  assert.deepEqual(r, []);
  assert.equal(llamadas.length, 0);
  assert.equal(obtenerEstado('ebay').estado, 'mercado_no_soportado');
});

test('Browse API caída: searchCanonical lanza; buscarConEstado devuelve [] + estado error; search() sin muestras', async () => {
  simular({ busqueda: { errors: [{ message: 'boom' }] }, statusBusqueda: 500 });
  await assert.rejects(() => new EbayConnector().searchCanonical({ query: 'x' }));
  const { productos, estado } = await buscarConEstado(new EbayConnector(), { query: 'x', mercado: 'IT' });
  assert.deepEqual(productos, []);
  assert.equal(estado.estado, 'error');
  simular({ busqueda: { itemSummaries: [] } });
  const ui = await new EbayConnector().search({ query: 'nada' });
  assert.deepEqual(ui, [], 'sin datos reales → vacío (antes: muestras)');
  const maqueta = await new EbayConnector().search({ query: 'nada', muestrasUI: true });
  assert.ok(maqueta.length > 0 && maqueta.every((p) => p.estimated === true), 'muestras sólo bajo petición explícita');
});

test('ningún secreto en logs ni estados', () => {
  const todo = logs.join('\n') + JSON.stringify(obtenerEstado('ebay'));
  assert.ok(!todo.includes(SECRETO));
});
