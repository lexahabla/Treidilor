// Grupo 2 · AliExpress (ship_to_country / moneda / idioma por mercado) y Amazon (sólo Amazon.es explícito,
// bloqueo → [] + estado, sin muestras). Fetch simulado; sin red real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-net-ali-amz-');
const SECRETO_ALI = 'secreto-ali-NO-DEBE-SALIR';
const SECRETO_AMZ = 'secreto-amz-NO-DEBE-SALIR';
process.env.ALIEXPRESS_APP_KEY = '123456';
process.env.ALIEXPRESS_APP_SECRET = SECRETO_ALI;
delete process.env.ALIEXPRESS_SERVER_URL;
fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify({
  networks: { amazon: { values: { accessKey: 'amzn1.prueba', secretKey: SECRETO_AMZ, trackingId: 'prueba-21' }, status: 'connected' } },
}));

fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100 })); // lo que se pide a Amazon gasta el cupo del panel

const { AliExpressConnector, parametrosMercadoAliExpress } = await import('../../src/lib/networks/connectors/aliexpress.ts');
const { AmazonConnector } = await import('../../src/lib/networks/connectors/amazon.ts');
const { mercadoAliExpress, mercadoAmazon, MERCADOS_AMAZON } = await import('../../src/lib/networks/mercados.ts');
const { obtenerEstado, buscarConEstado } = await import('../../src/lib/networks/estado.ts');
const { searchCatalogBatch } = await import('../../src/lib/networks/connectors/base.ts');

const realFetch = globalThis.fetch;
const logs = [];
for (const nivel of ['log', 'warn', 'error']) console[nivel] = (...a) => logs.push(a.map(String).join(' '));
test.after(() => { globalThis.fetch = realFetch; });

const productoAli = {
  product_id: 1005001,
  product_title: 'Lámpara LED escritorio',
  product_detail_url: 'https://www.aliexpress.com/item/1005001.html',
  promotion_link: 'https://s.click.aliexpress.com/e/_prueba',
  target_sale_price: '12.50',
  target_original_price: '20.00',
  first_level_category_name: 'Lights & Lighting',
  second_level_category_name: 'Desk Lamps',
  shop_name: 'Tienda X',
};

function simularAli() {
  const cuerpos = [];
  globalThis.fetch = async (url, init = {}) => {
    cuerpos.push(new URLSearchParams(String(init.body)));
    return new Response(JSON.stringify({
      aliexpress_affiliate_product_query_response: { resp_result: { resp_code: 200, result: { products: { product: [productoAli] } } } },
    }), { status: 200 });
  };
  return cuerpos;
}

test('AliExpress: tabla de mercados (GB → UK/GBP/EN, país no listado → ISO/EUR/EN)', () => {
  assert.deepEqual(parametrosMercadoAliExpress(mercadoAliExpress('GB')), { target_currency: 'GBP', target_language: 'EN', ship_to_country: 'UK' });
  assert.deepEqual(parametrosMercadoAliExpress(mercadoAliExpress('BE')), { target_currency: 'EUR', target_language: 'EN', ship_to_country: 'BE' });
});

test('AliExpress sin mercado → ES/EUR/ES (como siempre)', async () => {
  const cuerpos = simularAli();
  const [p] = await new AliExpressConnector().searchCanonical({ query: 'lampara', limit: 5 });
  const c = cuerpos[0];
  assert.equal(c.get('method'), 'aliexpress.affiliate.product.query');
  assert.equal(c.get('ship_to_country'), 'ES');
  assert.equal(c.get('target_currency'), 'EUR');
  assert.equal(c.get('target_language'), 'ES');
  assert.equal(p.currency, 'EUR');
  assert.equal(p.mercado, 'ES');
  assert.equal(p.envioAMercado, true);
  assert.equal(p.categoriaOrigen, 'Desk Lamps');
  assert.equal(obtenerEstado('aliexpress').estado, 'ok');
});

test('AliExpress mercado FR → ship_to_country FR, idioma FR; mercado US → USD', async () => {
  let cuerpos = simularAli();
  const [fr] = await new AliExpressConnector().searchCanonical({ query: 'lampe', mercado: 'fr' });
  assert.equal(cuerpos[0].get('ship_to_country'), 'FR');
  assert.equal(cuerpos[0].get('target_language'), 'FR');
  assert.equal(fr.mercado, 'FR');
  cuerpos = simularAli();
  const [us] = await new AliExpressConnector().searchCanonical({ query: 'lamp', mercado: 'US' });
  assert.equal(cuerpos[0].get('target_currency'), 'USD');
  assert.equal(us.currency, 'USD');
  assert.ok(!cuerpos[0].toString().includes(SECRETO_ALI), 'el secreto nunca viaja en la petición (sólo la firma)');
});

test('AliExpress con error de cuenta → lanza y queda estado; buscarConEstado → []', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error_response: { code: 29, msg: 'Invalid app Key' } }), { status: 200 });
  const { productos, estado } = await buscarConEstado(new AliExpressConnector(), { query: 'x' });
  assert.deepEqual(productos, []);
  assert.equal(estado.estado, 'error');
  assert.match(estado.motivo, /Invalid app Key/);
});

test('Amazon: sólo Amazon.es habilitado; el resto documentado pero deshabilitado', () => {
  assert.equal(mercadoAmazon('ES').marketplace, 'www.amazon.es');
  assert.deepEqual(Object.entries(MERCADOS_AMAZON).filter(([, m]) => m.habilitado).map(([p]) => p), ['ES']);
});

test('Amazon mercado DE → [] + mercado_no_soportado sin tocar la red', async () => {
  let llamadas = 0;
  globalThis.fetch = async () => { llamadas += 1; return new Response('{}'); };
  const r = await new AmazonConnector().searchCanonical({ query: 'x', mercado: 'DE' });
  assert.deepEqual(r, []);
  assert.equal(llamadas, 0);
  assert.equal(obtenerEstado('amazon').estado, 'mercado_no_soportado');
  assert.match(obtenerEstado('amazon').motivo, /revisi[oó]n de condiciones/);
});

// 26/12/2026: Creators API. Un 503 es una caída del servicio, no un «bloqueo» demostrado; la importación está cerrada salvo con las dos puertas.
const abrirPuertas = () => { process.env.AMAZON_CREATORS_CATALOGO = 'true'; process.env.AMAZON_CREATORS_APROBACION_ESCRITA = 'true'; };
const conToken = (api) => async (u) => (String(u).includes('/auth/o2/token') ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 })) : api());

test('Amazon caído (503 HTML) → [] + estado de error, NUNCA filas de respaldo', async () => {
  abrirPuertas();
  globalThis.fetch = conToken(() => new Response('<!DOCTYPE html><html>Robot</html>', { status: 503 }));
  const r = await new AmazonConnector().searchCanonical({ query: 'cafetera' });
  assert.deepEqual(r, []);
  assert.equal(obtenerEstado('amazon').estado, 'error');
  assert.doesNotMatch(obtenerEstado('amazon').motivo, /IP|bloque/i);
  const lote = await searchCatalogBatch(new AmazonConnector(), { query: 'cafetera' });
  assert.deepEqual(lote, []);
  const ui = await new AmazonConnector().search({ query: 'cafetera' });
  assert.deepEqual(ui, [], 'la UI tampoco recibe muestras salvo muestrasUI');
});

test('Amazon con resultados: mercado y marketplace explícitos', async () => {
  abrirPuertas();
  globalThis.fetch = conToken(() => new Response(JSON.stringify({
    searchResult: { items: [{
      asin: 'B0PRUEBA01',
      detailPageURL: 'https://www.amazon.es/dp/B0PRUEBA01?tag=prueba-21&linkCode=ogi',
      itemInfo: { title: { displayValue: 'Cafetera de prueba' } },
      offersV2: { listings: [{ price: { money: { amount: 49.99, currency: 'EUR' } } }] },
      images: { primary: { large: { url: 'https://m.media-amazon.com/images/I/x.jpg' } } },
    }] },
  }), { status: 200 }));
  const [p] = await new AmazonConnector().searchCanonical({ query: 'cafetera' });
  assert.equal(p.mercado, 'ES');
  assert.equal(p.marketplaceOrigen, 'www.amazon.es');
  assert.equal(p.envioAMercado, null);
  assert.equal(p.price, 49.99);
  assert.deepEqual([p.availability, p.inStock, p.rating], ['unknown', false, 0], 'sin dato de existencias no se afirma que haya');
});

test('ningún secreto en logs ni estados', () => {
  const todo = logs.join('\n') + JSON.stringify([obtenerEstado('amazon'), obtenerEstado('aliexpress')]);
  assert.ok(!todo.includes(SECRETO_ALI));
  assert.ok(!todo.includes(SECRETO_AMZ));
});
