// CATALOGO-UNIFICADO-05 · F1: cada incidencia se trata por lo que es. Proveedor simulado, sin red real.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, setupIsolatedData } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-incidencias-');
const lib = (f) => import(`../../src/lib/${f}`);
const N = await lib('comercio/incidencias.ts');
const R = await lib('comercio/reverificacion.ts');
const O = await lib('comercio/ofertaEnDuda.ts');
const P = await lib('abastecimiento/politica.ts');
const { evaluarElegibilidad } = await lib('comercial/elegibilidad.ts');
const { getCatalogProducts, findCatalogProduct, invalidateCatalogCache } = await lib('catalog.ts');
const { recordPricePoint } = await lib('priceHistory.ts');
const { leerEstado } = await lib('abastecimiento/estado.ts');

const politica = { ...P.politicaPorDefecto(), presupuestoApiDiario: 100 };
const T0 = new Date(); T0.setUTCHours(4, 0, 0, 0); // hoy: el catálogo público caduca precios con el reloj real
const dia = (n) => new Date(T0.getTime() + n * 86_400_000);
const RUTA = path.join(DATOS, 'products.json');
const productos = () => JSON.parse(fs.readFileSync(RUTA, 'utf8'));
const de = (id) => productos().find((p) => p.id === id);
const vig = (id) => R.leerVigilados()[id];
const ficha = (n, x = {}) => ({ id: `p${n}`, title: `Producto de prueba ${n}`, price: 20 + n, image: `https://ae-pic-a1.aliexpress-media.com/kf/${n}.jpg`, affiliateUrl: `https://s.click.aliexpress.com/e/_p${n}`, network: 'aliexpress', sourceId: String(1005006000000000 + n), category_id: 'electronica-tecnologia', merchant: 'AliExpress',
  description: 'Descripción de prueba en español, con la longitud suficiente para pasar el criterio comercial de la tienda sin problemas.', lastPriceSync: dia(-1).toISOString(), ...x });
function reset(lista) {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(RUTA, JSON.stringify(lista)); invalidateCatalogCache();
  R.guardarVigilados(Object.fromEntries(lista.map((p) => [p.id, { productId: p.id, red: 'aliexpress', sourceId: p.sourceId, sku: `sku-${p.id}`, verificadoEn: dia(-1).toISOString(), precio: p.price, fallos: 0, historial: [] }])));
}
const fichas = (n) => Array.from({ length: n }, (_, i) => ficha(i + 1));
/** Proveedor simulado: `cambios[id]` = campos distintos, null = no lo devuelve, función = decide según el grupo. */
function proveedor(cambios = {}) {
  const c = { llamadas: [], consultar: async (ids) => {
    c.llamadas.push(ids);
    if (typeof c.error === 'function') { const e = c.error(c.llamadas.length, ids); if (e) throw new Error(e); }
    const P2 = productos(); const out = new Map();
    for (const id of ids) { const p = P2.find((x) => x.sourceId === id); if (!p) continue; let k = cambios[p.id]; if (typeof k === 'function') k = k(ids); if (k === null) continue;
      out.set(id, { price: vig(p.id).precio, currency: 'EUR', skuId: vig(p.id).sku, hostAfiliado: 's.click.aliexpress.com', ...k }); }
    return out;
  } };
  return c;
}
const pasar = (c, cuando = T0, x = {}) => R.reverificar({ ahora: cuando, politica, pausaMs: 0, detalleAliExpress: c.consultar, ...x });

describe('incidencias de la oferta', { concurrency: 1 }, () => {
test.after(() => fs.rmSync(DATOS, { recursive: true, force: true }));

test('si el catálogo no se puede guardar, la vigilancia tampoco avanza y la noche siguiente se aplica entero', async () => {
  reset(fichas(8));
  const c = proveedor({ p1: { skuId: 'otra', price: 9 }, p2: { price: 22.5 } });
  fs.mkdirSync(`${RUTA}.tmp`); // el archivo temporal no se puede escribir
  const antes = JSON.stringify(R.leerVigilados()), error = console.error; console.error = () => {};
  let r; try { r = await pasar(c); } finally { console.error = error; fs.rmSync(`${RUTA}.tmp`, { recursive: true }); }
  assert.equal(r.errores[0], 'catalogo_no_guardado');
  assert.deepEqual([r.actualizadas, r.ocultadas, r.retiradas, r.repuestas], [0, 0, 0, 0]);
  assert.equal(JSON.stringify(R.leerVigilados()), antes);
  assert.equal(de('p2').price, 22);
  const s = await pasar(c, dia(1));
  assert.deepEqual([s.ocultadas, s.actualizadas, de('p2').price, de('p1').ofertaEnDuda?.motivo], [1, 1, 22.5, 'variante_distinta']);
});

test('los errores del proveedor se distinguen entre sí', () => {
  const t = (m) => { const e = N.clasificarError(new Error(m)); return [e.tipo, e.esperarMs]; };
  assert.deepEqual(t('AliExpress: Api access frequency exceeds the limit. this ban will last 1 seconds [api-sg.aliexpress.com]'), ['temporal_proveedor', 1000]);
  assert.deepEqual(t('Api access frequency exceeds the limit. this ban will last 43200 seconds'), ['cuota_agotada', 43_200_000]);
  for (const m of ['fetch failed', 'The operation was aborted due to timeout', 'AliExpress no respondió.']) assert.equal(t(m)[0], 'conexion', m);
  for (const m of ['Incomplete signature', 'Invalid app Key', 'Faltan ALIEXPRESS_APP_KEY o ALIEXPRESS_APP_SECRET.', 'Browse API HTTP 401: x']) assert.equal(t(m)[0], 'autenticacion', m);
  assert.equal(t('Browse API HTTP 429: too many')[0], 'cuota_agotada');
  assert.equal(t('AliExpress devolvió una respuesta que no es JSON.')[0], 'temporal_proveedor');
  for (const k of Object.keys(N.INCIDENCIAS)) assert.ok(N.INCIDENCIAS[k].explicacion.length > 20, k);
});

test('un fallo del proveedor no toca ninguna ficha; con permiso rechazado o cuota agotada no se insiste', async () => {
  for (const [mensaje, llamadas, tipo] of [['fetch failed', 3, 'conexion'], ['Invalid app Key', 1, 'autenticacion'], ['frequency exceeds the limit. this ban will last 7200 seconds', 1, 'cuota_agotada']]) {
    reset(fichas(5)); const antes = fs.readFileSync(RUTA, 'utf8'); const c = proveedor(); c.error = () => mensaje;
    const r = await pasar(c);
    assert.equal(c.llamadas.length, llamadas, mensaje); assert.equal(r.grupos[0].tipoError, tipo);
    assert.equal(fs.readFileSync(RUTA, 'utf8'), antes); assert.deepEqual(r.incidencias, {});
    assert.equal(R.leerProveedores().aliexpress.ultimoError.tipo, tipo);
  }
});

test('un grupo rechazado se repesca al final si los demás respondieron', async () => {
  reset(fichas(45)); const c = proveedor(); c.error = (n) => (n >= 2 && n <= 4 ? 'frequency exceeds the limit. this ban will last 1 seconds' : null);
  const r = await pasar(c);
  assert.deepEqual(r.grupos.map((g) => [g.anuncios, g.intentos, g.respondio]), [[20, 1, true], [20, 3, false], [5, 1, true], [20, 1, true]]);
  assert.deepEqual(r.errores, []); assert.equal(R.leerProveedores().aliexpress.ultimoError, null);
  assert.ok(productos().every((p) => p.lastPriceSync === T0.toISOString()));
});

test('ausente en el grupo pero presente al preguntar sólo por él: no hay incidencia', async () => {
  reset(fichas(6)); const c = proveedor({ p3: (ids) => (ids.length > 1 ? null : {}) });
  const r = await pasar(c);
  assert.equal(r.confirmaciones, 1); assert.deepEqual(r.incidencias, {}); assert.equal(de('p3').lastPriceSync, T0.toISOString());
});

test('ausencia sin poder confirmarla: el primer día no cambia nada', async () => {
  reset(fichas(6)); const c = proveedor({ p3: null }); c.error = (n, ids) => (ids.length === 1 ? 'fetch failed' : null);
  let r = await pasar(c);
  assert.equal(vig('p3').incidencia.tipo, 'ausente_en_grupo'); assert.equal(de('p3').ofertaEnDuda, undefined); assert.equal(r.ocultadas, 0);
  r = await pasar(c, dia(1)); assert.equal(r.retiradas, 0); assert.equal(de('p3').ofertaEnDuda.motivo, 'ausente_en_grupo', 'dos días sin noticias: ya no se enseña el precio');
});

test('oferta en duda: el texto de la ficha tampoco afirma precio, descuento ni comprobación', () => {
  const p = { ...fichas(1)[0], description: 'Cargador de 120 W con cable. Precio, opción y existencias comprobados en AliExpress el 05/12/2026, con IVA incluido según la tienda. El precio corresponde a la opción «Negro»; las demás tienen otro. Confirma precio, opción elegida y envío antes de comprar.', verdict: 'Práctico para viajar. Con el descuento que tiene, es un buen momento si lo estabas vigilando.', pros: ['Precio de oferta de 3,59 €', 'Relación calidad-precio competitiva', 'Cable incluido'], cons: [] };
  const v = O.vistaEnDuda(p);
  assert.equal(v.description, 'Cargador de 120 W con cable. Confirma precio, opción elegida y envío antes de comprar.');
  assert.equal(v.verdict, 'Práctico para viajar.'); assert.deepEqual(v.pros, ['Relación calidad-precio competitiva', 'Cable incluido']);
  assert.match(p.description, /comprobados/, 'la ficha guardada no cambia');
});

test('ausencia confirmada en dos días → retirada reversible, con evidencias; al volver se repone sola', async () => {
  reset(fichas(6)); const cambios = { p3: null }; const c = proveedor(cambios);
  let r = await pasar(c); assert.deepEqual([r.ocultadas, r.retiradas], [1, 0]); invalidateCatalogCache();
  assert.equal(findCatalogProduct('p3').precioOculto, true, 'la ficha sigue visible, sin precio');
  assert.ok(evaluarElegibilidad(de('p3')).motivos.includes('oferta_en_duda'));
  r = await pasar(c, dia(1)); assert.equal(r.retiradas, 1); assert.equal(de('p3').retirado.motivo, 'ausencia_confirmada');
  assert.equal(vig('p3').incidencia.evidencias.length, 2); assert.match(vig('p3').incidencia.evidencias[0].fuente, /individual/);
  assert.equal(productos().length, 6, 'no se borra nada');
  delete cambios.p3; r = await pasar(c, dia(4)); assert.equal(r.repuestas, 1);
  assert.equal(de('p3').retirado, undefined); assert.equal(de('p3').ofertaEnDuda, undefined); assert.equal(vig('p3').incidencia, null); assert.equal(vig('p3').incidencias.at(-1).resultado, 'recuperado');
});

test('otra variante: se busca la publicada; si aparece se usa su precio, si la lista completa no la trae consta como no ofrecida', async () => {
  const v = (id, precio) => ({ id, nombre: id, precio, moneda: 'EUR', envio: null, diasEntrega: null });
  const lista = fichas(6); lista[1].id = 'p2'; reset(lista);
  const items = R.leerVigilados(); items.p2.sku = '12000033634868848'; items.p3.sku = '12000032451536748'; items.p4.sku = '12000034922887860'; R.guardarVigilados(items);
  const c = proveedor({ p2: { skuId: '1', price: 9 }, p3: { skuId: '1', price: 9 }, p4: { skuId: '1', price: 9 } });
  const variantesAliExpress = async (id) => (id.endsWith('2') ? [v('1', 9), v('12000033634868848', 22.5)] : id.endsWith('3') ? [v('1', 9), v('2', 8)] : []);
  const r = await pasar(c, T0, { variantesAliExpress });
  assert.equal(de('p2').price, 22.5); assert.equal(vig('p2').incidencia ?? null, null);
  assert.equal(vig('p3').incidencia.tipo, 'variante_no_ofrecida'); assert.equal(vig('p4').incidencia.tipo, 'variante_distinta', 'una respuesta sin variantes no demuestra nada');
  for (const id of ['p3', 'p4']) { assert.ok(de(id).ofertaEnDuda); assert.notEqual(de(id).price, 9, 'el precio de otra variante no se aplica nunca'); assert.equal(de(id).retirado, undefined); }
  assert.equal(r.confirmaciones, 3);
});

test('sin permiso para la API de variantes no se consulta', async () => {
  reset(fichas(5)); const c = proveedor({ p2: { skuId: 'otra' } }); await pasar(c);
  assert.equal(c.llamadas.length, 1); assert.equal(vig('p2').incidencia.persona, true);
});

test('precio contradictorio: no se aplica, deja de mostrarse y sólo una persona puede aceptarlo; aun así hace falta releerlo', async () => {
  reset(fichas(5)); const cambios = { p1: { price: 99 } }; const c = proveedor(cambios); await pasar(c);
  assert.deepEqual([de('p1').price, de('p1').ofertaEnDuda.motivo], [21, 'informacion_contradictoria']);
  assert.equal(R.decidirIncidencia('p2', 'aceptar').ok, false); assert.equal(R.decidirIncidencia('p1', 'aceptar', T0).ok, true);
  assert.equal(de('p1').price, 21, 'aceptar no publica'); assert.ok(de('p1').ofertaEnDuda);
  await pasar(c, dia(1)); assert.deepEqual([de('p1').price, de('p1').ofertaEnDuda], [99, undefined]);
  // Aceptado un precio, otro distinto vuelve a ser una incidencia.
  reset(fichas(5)); const d = proveedor(cambios); await pasar(d); R.decidirIncidencia('p1', 'aceptar', T0); cambios.p1.price = 300; await pasar(d, dia(1)); assert.equal(de('p1').ofertaEnDuda.motivo, 'informacion_contradictoria');
});

test('sin resolver en el plazo de vigencia, la ficha se retira por falta de verificación', async () => {
  reset(fichas(5)); const c = proveedor({ p2: { skuId: 'otra' } });
  for (const n of [0, 1, 3, 7]) { await pasar(c, dia(n)); assert.equal(de('p2').retirado, undefined, `día ${n}`); }
  await pasar(c, dia(15)); assert.equal(de('p2').retirado.motivo, 'sin_verificacion_reciente');
});

test('sin enlace de afiliado: se retira en el acto', async () => {
  reset(fichas(5)); await pasar(proveedor({ p2: { hostAfiliado: 'www.aliexpress.com' } })); assert.equal(de('p2').retirado.motivo, 'sin_enlace_de_afiliado');
});

test('fallo general: si faltan la mayoría de las fichas sanas no se toca ninguna ni se gastan confirmaciones', async () => {
  reset(fichas(12)); const c = proveedor(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i + 1}`, null])));
  const r = await pasar(c, dia(5)); assert.deepEqual([r.ocultadas, r.retiradas, r.confirmaciones], [0, 0, 0]); assert.ok(r.errores.includes('retirada_masiva_aplazada:8/12'));
  assert.ok(productos().every((p) => !p.retirado && !p.ofertaEnDuda));
});

test('las ya retiradas no cuentan otra vez: la protección no se bloquea a sí misma (caso real del 13 al 27/12)', async () => {
  const lista = fichas(50); reset(lista);
  const items = R.leerVigilados(); const P2 = productos();
  // Estado heredado: 10 retiradas por la versión anterior, sin campo `incidencia`.
  for (let n = 1; n <= 10; n++) { const p = P2.find((x) => x.id === `p${n}`); p.retirado = { motivo: 'la_api_no_devuelve_el_anuncio', en: dia(-16).toISOString() }; items[p.id].retirado = p.retirado; items[p.id].verificadoEn = null; }
  fs.writeFileSync(RUTA, JSON.stringify(P2)); R.guardarVigilados(items);
  const c = proveedor(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`p${i + 1}`, null])));
  let r = await pasar(c); assert.ok(!r.errores.some((e) => /masiva/.test(e))); assert.equal(r.ocultadas, 5); assert.equal(r.confirmaciones, 8, 'primero las visibles');
  assert.ok(vig('p11').incidencia.tipo === 'ausente_confirmada');
  r = await pasar(c, dia(1)); assert.equal(r.retiradas, 5);
});

test('tope de retiradas nuevas por pasada: el resto espera, ya sin precio', async () => {
  reset(fichas(20)); const c = proveedor(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i + 1}`, { hostAfiliado: '' }])));
  const r = await pasar(c); assert.equal(r.retiradas, 5); assert.equal(r.errores.filter((e) => /aplazada_por_tope/.test(e)).length, 3);
  assert.equal(productos().filter((p) => p.ofertaEnDuda).length, 8);
  assert.equal((await pasar(c, dia(1))).retiradas, 3);
});

test('varias fichas del mismo anuncio se consultan una sola vez', async () => {
  const lista = fichas(5); lista[1].sourceId = lista[2].sourceId = lista[0].sourceId; reset(lista);
  const c = { n: 0, consultar: async (ids) => { c.n++; assert.equal(new Set(ids).size, ids.length); return new Map(ids.filter((x) => x !== lista[0].sourceId).map((id) => { const p = productos().find((q) => q.sourceId === id); return [id, { price: p.price, currency: 'EUR', skuId: `sku-${p.id}`, hostAfiliado: 's.click.aliexpress.com' }]; })); } };
  R.guardarVigilados(Object.fromEntries([...Object.entries(R.leerVigilados()), ...fichas(9).slice(5).map((p) => [p.id, { productId: p.id, red: 'aliexpress', sourceId: p.sourceId, sku: `sku-${p.id}`, verificadoEn: null, precio: p.price, fallos: 0, historial: [] }])]));
  fs.writeFileSync(RUTA, JSON.stringify([...lista, ...fichas(9).slice(5)]));
  const r = await pasar(c); assert.equal(r.confirmaciones, 1); assert.deepEqual(['p1', 'p2', 'p3'].map((id) => vig(id).incidencia.tipo), Array(3).fill('ausente_confirmada'));
});

test('capacidad: 50 por ciclo con pocas fichas; con muchas, lotes de hasta 50 y nunca más consultas que el tope', async () => {
  const v = (n, x = {}) => Array.from({ length: n }, (_, i) => ({ productId: `x${i}`, red: 'aliexpress', sourceId: String(i), verificadoEn: new Date(i * 1000).toISOString(), precio: 1, fallos: 0, historial: [], ...x }));
  const plan = (n) => { const g = R.planDeConsulta(v(n), T0).grupos; return [g.length, Math.max(...g.map((x) => x.length)), g.flat().length]; };
  assert.deepEqual(plan(93), [3, 20, 50]); assert.deepEqual(plan(700), [15, 24, 350]); assert.deepEqual(plan(1830), [17, 50, 850]); assert.deepEqual(plan(10_000), [17, 50, 850]);
  assert.equal(R.planDeConsulta(v(1830), T0).grupos[0][0], '0', 'la más antigua primero');
  reset(fichas(5)); const c = proveedor(); c.error = () => 'fetch failed'; await pasar(c); assert.equal(leerEstado().estado.consumoApi.porTarea['manual:reverificacion'], 3, 'los intentos fallidos también se cuentan');
});

test('una incidencia espera cada vez más, pero aprovecha los huecos del último grupo', async () => {
  reset(fichas(5)); const c = proveedor({ p2: { skuId: 'otra' } }); await pasar(c);
  assert.equal(N.tocaComprobar(vig('p2').incidencia, new Date(T0.getTime() + 3_600_000)), false); assert.equal(N.tocaComprobar(vig('p2').incidencia, dia(1)), true);
  await pasar(c, dia(1)); assert.equal(N.tocaComprobar(vig('p2').incidencia, dia(2)), false); assert.equal(N.tocaComprobar(vig('p2').incidencia, dia(3)), true);
  const plan = R.planDeConsulta(Object.values(R.leerVigilados()), dia(2)); assert.equal(plan.grupos.length, 1); assert.deepEqual([...plan.deRelleno], [de('p2').sourceId]);
});

test('una ficha oculta por una persona no se publica por tener el precio bien', async () => {
  reset(fichas(5)); const l = productos(); l[0].retirado = { motivo: 'alta_oculta', en: dia(-1).toISOString() }; fs.writeFileSync(RUTA, JSON.stringify(l));
  const r = await pasar(proveedor()); assert.equal(r.repuestas, 0); assert.equal(de('p1').retirado.motivo, 'alta_oculta');
});

test('lo que una persona decide mientras se consulta no se pisa', async () => {
  reset(fichas(5)); const c = proveedor({ p1: { skuId: 'nueva', price: 25 } }); await pasar(c);
  const d = { consultar: async (ids) => { R.decidirIncidencia('p1', 'aceptar', dia(1)); return proveedor({ p1: { skuId: 'nueva', price: 25 } }).consultar(ids); } };
  await pasar(d, dia(1)); assert.equal(vig('p1').sku, 'nueva'); assert.ok(de('p1').ofertaEnDuda, 'todavía sin releer'); await pasar(c, dia(2)); assert.equal(de('p1').price, 25);
});

test('precio de AliExpress con más de 14 días: deja de publicarse aunque el ciclo esté parado; otras redes no cambian', () => {
  const vieja = { lastPriceSync: dia(-16).toISOString() };
  reset([ficha(1, vieja), ficha(2), ficha(3, { lastPriceSync: undefined }), ficha(4, { ...vieja, network: 'temu', affiliateUrl: 'https://temu.to/x' })]); invalidateCatalogCache();
  const v = Object.fromEntries(getCatalogProducts().map((p) => [p.id, [p.price, Boolean(p.precioOculto)]]));
  assert.deepEqual([v.p1, v.p2, v.p3, v.p4], [[0, true], [22, false], [23, false], [24, false]]);
  assert.equal(O.dudaDe(de('p1')).motivo, 'precio_caducado'); assert.equal(de('p1').price, 21, 'lo guardado no cambia');
  assert.equal(recordPricePoint('p1', 21), false, 'una visita no anota como de hoy un precio caducado'); assert.equal(recordPricePoint('p2', 22), true);
});

test('API del panel: sólo administrador y desde el propio sitio; una ficha cada vez', async () => {
  reset(fichas(5)); await pasar(proveedor({ p2: { skuId: 'otra', price: 30 } }));
  const A = await import('../../src/pages/api/admin/abastecimiento/incidencias.ts'), U = 'http://localhost/api/admin/abastecimiento/incidencias', cookie = await adminCookie();
  const post = (b, h = {}) => A.POST({ request: new Request(U, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', host: 'localhost', ...h }, body: JSON.stringify(b) }) });
  assert.equal((await A.GET({ request: new Request(U) })).status, 401); assert.equal((await post({ accion: 'aceptar', id: 'p2' })).status, 401);
  assert.equal((await post({ accion: 'aceptar', id: 'p2' }, { cookie, Origin: 'https://otro.example' })).status, 403);
  const v = await (await A.GET({ request: new Request(U, { headers: { cookie } }) })).json(); assert.deepEqual([v.filas.length, v.filas[0].tipo, v.filas[0].aceptable, v.filas[0].precioOculto], [1, 'variante_distinta', true, true]);
  for (const b of [{ accion: 'aceptar' }, { accion: 'aceptar', id: ['p2'] }, { accion: 'borrar', id: 'p2' }]) assert.equal((await post(b, { cookie })).status, 400);
  assert.equal((await post({ accion: 'aceptar', id: 'p1' }, { cookie })).status, 409); assert.equal((await post({ accion: 'aceptar', id: 'p2' }, { cookie })).status, 200); assert.equal(vig('p2').sku, 'otra');
});

test('la vista pública sin oferta no filtra importes', () => {
  const v = O.vistaEnDuda(ficha(1, { price: 77.77, originalPrice: 155.55, priceHistory: [{ date: '2026-12-01', price: 77.77 }], badge: '-50 %', shippingInfo: 'Envío 3,99', ofertaEnDuda: { motivo: 'variante_distinta', desde: 'x' }, pricing: { price: 77.77, currentPrice: 77.77, originalPrice: 155.55 }, extra: { priceReading: { price: 77.77 }, Material: 'aluminio' } }));
  assert.doesNotMatch(JSON.stringify(v), /77\.77|155\.55|50 %|3,99|ofertaEnDuda/); assert.equal(v.extra.Material, 'aluminio'); assert.equal(v.precioOcultoTienda, 'AliExpress');
});
});
