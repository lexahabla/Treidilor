// Lo aprendido de las dos consultas oficiales reales del 27/12/2026: envío de eBay fuera de la península y variantes de AliExpress sin conceder. SIN RED.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mockFetch, setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-respuestas-reales-');
Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'k', ALIEXPRESS_APP_SECRET: 's-NO-REAL', ALIEXPRESS_TRACKING_ID: 't' });
const { costeEnvioPeninsular, hechosDeArticulo } = await import('../../src/lib/networks/connectors/ebay.ts');
const { interpretar } = await import('../../src/lib/ebay/cliente.ts');
const { comprobarEbay } = await import('../../src/lib/abastecimiento/comprobacion.ts');
const { clasificarError, consultaNoConcedida } = await import('../../src/lib/comercio/incidencias.ts');
const { AliExpressConnector } = await import('../../src/lib/networks/connectors/aliexpress.ts');

const envio = (nombre, valor) => ({ shippingServiceCode: nombre, shippingCost: { value: valor, currency: 'EUR' }, shippingCostType: 'FIXED' });
/** Mismas claves y formas que la respuesta real de una variación; los valores comerciales son inventados. */
const REAL = { itemId: 'v1|100000000001|400000000001', title: 'Cargador ficticio', price: { value: '11.90', currency: 'EUR' }, condition: 'Nuevo', conditionId: '1000', color: 'Negro', seller: { username: 'tienda' },
  estimatedAvailabilities: [{ deliveryOptions: ['SHIP_TO_HOME'], estimatedAvailabilityStatus: 'IN_STOCK', estimatedAvailableQuantity: 5, estimatedSoldQuantity: 9, estimatedRemainingQuantity: 5 }],
  shippingOptions: [envio('Envío estándar a las islas Canarias', '0.00'), envio('Envío estándar a Ceuta/Melilla', '4.95')], shipToLocations: { regionIncluded: [{ regionName: 'España', regionType: 'COUNTRY', regionId: 'ES' }], regionExcluded: [] } };

test('eBay: un envío sólo a Canarias, Ceuta o Melilla no es «envío gratis»; si consta el de la península, vale ése', () => {
  assert.equal(costeEnvioPeninsular(REAL.shippingOptions), null);
  assert.equal(interpretar(REAL).envio, null);
  assert.equal(costeEnvioPeninsular([...REAL.shippingOptions, envio('Envío estándar (península)', '3.50')]), 3.5);
  assert.equal(costeEnvioPeninsular([envio('Correos 48/72', '0.00')]), 0);
  assert.deepEqual([costeEnvioPeninsular([{ shippingCost: {} }]), costeEnvioPeninsular(undefined), costeEnvioPeninsular([{ shippingServiceCode: 'x', shippingCost: { value: '3', currency: 'USD' } }])], [null, null, null]);
});

test('eBay: la respuesta real demuestra variante, existencias y estado; del envío, sólo el país', () => {
  const k = comprobarEbay({ precio: 11.9, moneda: 'EUR', mercado: 'ES' }, hechosDeArticulo(REAL), new Date('2026-12-27T20:00:00Z'));
  assert.deepEqual([k.variante.estado, k.variante.valor, k.existencias.valor, k.condicion.estado, k.envio.valor], ['probado', 'Negro', 'Con existencias (5)', 'probado', 'ES']);
  assert.equal(comprobarEbay({ precio: 11.99, moneda: 'EUR', mercado: 'ES' }, hechosDeArticulo(REAL)).variante.estado, 'ambiguo', 'con otro precio no se confirma la variante');
});

test('AliExpress: que no conceda las variantes no es una avería de la red ni de las claves', async () => {
  const salidas = [];
  const restore = mockFetch(async (u) => { salidas.push(String(u)); return new Response(JSON.stringify({ error_response: { type: 'ISV', code: 'InsufficientPermission', msg: 'App does not have permission to access this api' } })); });
  try {
    await assert.rejects(new AliExpressConnector().getSkuDetails('1005000000000001'), (e) => { assert.equal(consultaNoConcedida(e), true); return true; });
    assert.equal(consultaNoConcedida(new Error('AliExpress: Invalid app Key')), false);
    assert.equal(clasificarError(new Error('AliExpress: Invalid app Key')).tipo, 'autenticacion');
  } finally { restore(); }
});

test('AliExpress: con las variantes sin conceder, la reverificación termina igual y no queda como «permiso rechazado»', async () => {
  const { reverificar, vigilar, leerProveedores, leerVigilados } = await import('../../src/lib/comercio/reverificacion.ts');
  const { cargarPolitica } = await import('../../src/lib/abastecimiento/politica.ts');
  const politica = structuredClone(cargarPolitica().politica); politica.presupuestoApiDiario = 100; politica.descubrimiento.comprobacionesPorRonda = 4;
  const ids = [1, 2, 3, 4, 5].map((n) => `100500000000000${n}`);
  fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(ids.map((s) => ({ id: `ali-${s}`, title: `Ficha ${s}`, description: 'x', price: 5, image: 'https://x/y.jpg', category: 'c', merchant: 'AliExpress', network: 'aliexpress', currency: 'EUR', affiliateUrl: 'https://s.click.aliexpress.com/e/_x', sourceId: s, pros: [], cons: [] }))));
  for (const s of ids) vigilar({ productId: `ali-${s}`, red: 'aliexpress', sourceId: s, precio: 5, sku: '111', verificadoEn: null });
  const pedidas = [];
  const r = await reverificar({ politica, pausaMs: 0, ahora: new Date('2027-01-05T05:00:00Z'), detalleAliExpress: async (l) => new Map(l.map((s) => [s, { price: 5, currency: 'EUR', skuId: s === ids[0] ? '222' : '111', hostAfiliado: 's.click.aliexpress.com' }])), variantesAliExpress: async (id) => { pedidas.push(id); throw new Error('AliExpress: App does not have permission to access this api [api-sg.aliexpress.com]'); } });
  assert.equal(r.revisadas, 5); assert.deepEqual(pedidas, [ids[0]]); assert.equal(leerProveedores().aliexpress.ultimoError, null);
  assert.equal(leerVigilados()[`ali-${ids[0]}`].incidencia.tipo, 'variante_distinta', 'la incidencia se conserva');
});
