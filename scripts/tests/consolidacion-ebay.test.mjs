// CATALOGO-UNIFICADO-05 · F6: el actualizador de eBay (apagado por defecto) junto a la elegibilidad por enlace de salida. eBay simulado, sin red.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-consolidacion-ebay-');
const PROPIA = '5338000001', T0 = Date.parse('2026-12-27T10:00:00Z'), H = 3_600_000;
Object.assign(process.env, { EBAY_CLIENT_ID: 'cliente', EBAY_CLIENT_SECRET: 'x', EBAY_CAMPAIGN_ID: PROPIA, EBAY_REFRESH_ENABLED: 'true' });
const V = await import('../../src/lib/ebay/vigilancia.ts');
const C = await import('../../src/lib/ebay/cliente.ts');
const X = await import('../../src/lib/ebay/caducidad.ts');
const { evaluarElegibilidad } = await import('../../src/lib/comercial/elegibilidad.ts');
const { buildPurchaseUrl, falloDeSalida } = await import('../../src/lib/purchaseUrl.ts');
const { textoPrecio } = await import('../../src/lib/amazonCumplimiento.ts');

const RUTA = path.join(dir, 'products.json'), ESTADO = path.join(dir, 'ebay-vigilancia.json');
let t = T0; const reloj = () => new Date(t);
const ID = '327196281174', VAR = '466937760078';
const ficha = (x = {}) => ({ id: 'e1', slug: 'e1', network: 'ebay', sourceId: `v1|${ID}|${VAR}`, title: 'Cargador USB-C de 65 W', price: 24.9, originalPrice: 60, currency: 'EUR', image: 'https://img.example.com/e1.jpg', merchant: 'eBay', category_id: 'electronica-tecnologia',
  description: 'Cargador de pared USB-C de 65 vatios para portátil, con cable incluido y protección contra sobrecalentamiento.', affiliateUrl: `https://www.ebay.es/itm/${ID}?var=${VAR}`, inStock: true, rating: 4.9, reviewsCount: 12000, specs: { Vendedor: 'tienda-x', Potencia: '65 W' }, ...x });
const anuncio = (x = {}) => ({ itemId: `v1|${ID}|${VAR}`, title: 'Cargador USB-C de 65 W', price: { value: '22.50', currency: 'EUR' }, marketingPrice: { originalPrice: { value: '29.90', currency: 'EUR' } }, estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'IN_STOCK' }], shippingOptions: [{ shippingCost: { value: '3.50', currency: 'EUR' } }], seller: { username: 'tienda-x', feedbackPercentage: '99.1' }, condition: 'Nuevo', primaryItemGroup: { itemGroupId: ID }, ...x });
const ebay = (cuerpo) => async (url) => { const u = String(url), j = (b, status = 200) => new Response(JSON.stringify(b), { status });
  if (u.includes('oauth2')) return j({ access_token: 'p', expires_in: 7200 }); if (u.includes('rate_limit')) return j({}, 500);
  return typeof cuerpo === 'number' ? j({ errors: [{ errorId: cuerpo === 404 ? 11001 : 1 }] }, cuerpo) : j(cuerpo); };
const preparar = (f = ficha()) => { t = T0; C.olvidarPermiso(); for (const x of [ESTADO, `${ESTADO}.bak`]) fs.rmSync(x, { force: true }); fs.writeFileSync(RUTA, JSON.stringify([f])); };
const pasar = (cuerpo) => V.pasada({ modo: 'real', reloj, buscar: ebay(cuerpo), pausaMs: 0, todos: true });
const guardada = () => JSON.parse(fs.readFileSync(RUTA, 'utf8'))[0];
const publica = () => { const e = JSON.parse(fs.readFileSync(ESTADO, 'utf8')); return X.vistaEbay(guardada(), e.items.e1, t); };

describe('consolidación de eBay', { concurrency: 1 }, () => {
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('una lectura correcta actualiza precio, precio anterior, existencias y envío, y la ficha queda elegible con atribución propia', async () => {
  preparar(ficha({ lastPriceSync: undefined })); assert.deepEqual(evaluarElegibilidad(ficha({ lastPriceSync: undefined }), reloj()).motivos, ['precio_sin_verificar']);
  await pasar(anuncio()); const p = guardada();
  assert.deepEqual([p.price, p.originalPrice, p.inStock, p.freeShipping, p.shippingInfo], [22.5, 29.9, true, false, 'Envío: 3,50 €']);
  assert.deepEqual(evaluarElegibilidad(p, reloj()).motivos, []);
  const salida = new URL(buildPurchaseUrl(p)); assert.equal(salida.searchParams.get('campid'), PROPIA); assert.equal(salida.searchParams.get('var'), VAR); assert.equal(falloDeSalida(p), null);
});

test('la valoración del vendedor nunca se publica como valoración del producto', async () => {
  preparar(); await pasar(anuncio()); const v = publica();
  assert.equal(v.rating, undefined); assert.equal(v.reviewsCount, undefined); assert.ok(!('Vendedor' in v.specs)); assert.equal(v.specs.Potencia, '65 W');
  assert.equal(JSON.stringify(v).includes('99.1'), false);
});

test('precio caducado: a las 6 h no se muestra el importe y deja de ser elegible; se recupera con la siguiente lectura', async () => {
  preparar(); await pasar(anuncio()); t = T0 + 7 * H; let v = publica();
  assert.equal(textoPrecio(v, String), 'Ver precio en eBay'); assert.ok(evaluarElegibilidad(v, reloj()).motivos.includes('sin_precio')); assert.equal(v.inStock, undefined);
  await pasar(anuncio()); v = publica(); assert.equal(v.price, 22.5); assert.deepEqual(evaluarElegibilidad(v, reloj()).motivos, []);
});

test('otra variante, otro vendedor o el anuncio desaparecido: no se aplica nada de otro producto', async () => {
  preparar(); await pasar(anuncio()); t += 5 * H;
  await pasar(anuncio({ itemId: `v1|${ID}|999999999999`, price: { value: '9.00', currency: 'EUR' } })); assert.equal(guardada().price, 22.5, 'variante distinta: a revisión');
  await pasar(anuncio({ seller: { username: 'otra' }, price: { value: '9.00', currency: 'EUR' } })); assert.equal(guardada().price, 22.5);
  await pasar(404); assert.equal(guardada().retirado, undefined, 'una sola ausencia no retira'); t += H;
  await pasar(404); assert.equal(guardada().retirado.motivo, 'ebay_anuncio_no_encontrado');
  t += 25 * H; await pasar(anuncio()); assert.equal(guardada().retirado, undefined, 'recuperada'); assert.deepEqual(evaluarElegibilidad(guardada(), reloj()).motivos, []);
});

test('un alta oculta del panel no la publica el actualizador', async () => {
  const oculta = { motivo: 'alta_oculta', en: '2026-12-27T09:00:00Z' };
  preparar(ficha({ retirado: oculta })); await pasar(anuncio()); assert.deepEqual(guardada().retirado, oculta); assert.equal(guardada().price, 24.9);
});
test('las incidencias de eBay salen en el panel común con los mismos tipos y sin cambiar nada', async () => {
  const { filasEbay } = await import('../../src/lib/ebay/incidencias.ts');
  preparar(); assert.deepEqual(filasEbay(reloj()), [], 'sin lecturas todavía no hay incidencia');
  await pasar(anuncio()); assert.deepEqual(filasEbay(reloj()), []);
  const antes = fs.readFileSync(ESTADO, 'utf8'); t = T0 + 7 * H; const [caducada] = filasEbay(reloj());
  assert.deepEqual([caducada.red, caducada.tipo, caducada.persona, caducada.precioOculto], ['ebay', 'precio_caducado', false, true]); assert.equal(caducada.url, `https://www.ebay.es/itm/${ID}`);
  assert.equal(fs.readFileSync(ESTADO, 'utf8'), antes, 'sólo lee');
  await pasar(anuncio({ itemId: `v1|${ID}|999999999999` })); assert.deepEqual(filasEbay(reloj()).map((f) => [f.tipo, f.persona, f.aceptable]), [['variante_distinta', true, false]]);
  preparar(); await pasar(anuncio()); await pasar(404); assert.equal(filasEbay(reloj())[0].tipo, 'ausente_en_grupo'); t += H;
  await pasar(404); const [fuera] = filasEbay(reloj()); assert.equal(fuera.tipo, 'producto_eliminado'); assert.equal(fuera.retirada, 'ebay_anuncio_no_encontrado');
  process.env.EBAY_REFRESH_ENABLED = 'false'; try { assert.deepEqual(filasEbay(reloj()), [], 'apagado no cuenta nada'); } finally { process.env.EBAY_REFRESH_ENABLED = 'true'; }
});

});
