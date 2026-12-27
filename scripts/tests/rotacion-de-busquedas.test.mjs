// Rotación de páginas y términos, renovación por id y rendimiento por búsqueda. Conector REAL con credenciales ficticias y red simulada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-rotacion-');
Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'ficticia', ALIEXPRESS_APP_SECRET: 'ficticio', ALIEXPRESS_TRACKING_ID: 'ficticio', ALIEXPRESS_SERVER_URL: '', CATALOG_DISCOVERY_ENABLED: 'true', CATALOG_AUTOIMPORT_ENABLED: '' });

const DIA = 86_400_000;
const T0 = new Date('2026-12-27T03:00:00Z');
const dias = (n) => new Date(T0.getTime() + n * DIA);
const peticiones = [];
let precioDetalle = '11.50', sinRespuesta = new Set(), totalPorTermino = 200;
const idDe = (texto, i) => { let h = 7; for (const c of `${texto}#${i}`) h = (h * 31 + c.charCodeAt(0)) % 1_000_000_007; return `100500${String(h).padStart(10, '0')}`; };
const anuncio = (id, titulo, precio, tienda) => ({
  product_id: id, product_title: titulo, product_detail_url: `https://es.aliexpress.com/item/${id}.html`, promotion_link: `https://s.click.aliexpress.com/e/_${id}`,
  product_main_image_url: `https://ae01.alicdn.com/kf/${id}.jpg`, target_sale_price: precio, target_sale_price_currency: 'EUR', target_original_price: '19.50', commission_rate: '7.0%',
  shop_id: tienda, shop_name: `Tienda ${tienda}`, lastest_volume: 10, sku_id: '12000001', second_level_category_id: '200001', second_level_category_name: 'Categoría',
});
const restaurar = mockFetch(async (_destino, opciones) => {
  const q = new URLSearchParams(String(opciones?.body ?? ''));
  peticiones.push(Object.fromEntries(q));
  if (q.get('method') === 'aliexpress.affiliate.productdetail.get') {
    const product = q.get('product_ids').split(',').filter((id) => !sinRespuesta.has(id)).map((id) => anuncio(id, 'x', precioDetalle, '1'));
    return new Response(JSON.stringify({ aliexpress_affiliate_productdetail_get_response: { resp_result: { resp_code: 200, result: { products: { product } } } } }), { status: 200 });
  }
  const termino = q.get('keywords'), pag = Number(q.get('page_no')), n = Number(q.get('page_size'));
  const product = Array.from({ length: n }, (_, k) => (pag - 1) * n + k + 1).filter((i) => i <= totalPorTermino)
    .map((i) => anuncio(idDe(termino, i), `${termino} modelo ${['alfa', 'beta', 'gamma', 'delta'][i % 4]} serie ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + (i % 25))}${String.fromCharCode(97 + (i % 23))} version`, '11.50', String(i % 5)));
  return new Response(JSON.stringify({ aliexpress_affiliate_product_query_response: { resp_result: { resp_code: 200, result: { total_record_count: totalPorTermino, products: { product } } } } }), { status: 200 });
});
test.after(restaurar);

const lib = (r) => import(`../../src/lib/${r}`);
const R = await lib('abastecimiento/rotacion.ts');
const D = await lib('abastecimiento/descubrimiento.ts');
const { politicaPorDefecto, validarPolitica } = await lib('abastecimiento/politica.ts');
const { readAffiliateCatalog, renovarEnCatalogoAfiliados } = await lib('affiliateCatalog.ts');
const { filtrosAliExpress } = await lib('networks/connectors/aliexpress.ts');
const { getCategories } = await lib('categories.ts');
fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
getCategories();
const politica = (d = {}) => { const p = politicaPorDefecto(); Object.assign(p.descubrimiento, { activo: true, minimoPorRaiz: 1, refrescosPorRonda: 0 }, d); p.descubrimiento.consultasPorRonda.aliexpress = d.cupo ?? 7; delete p.descubrimiento.cupo; p.presupuestoApiDiario = 100; p.taxonomia.crearCategorias = true; return p; };
const pag = (o = {}) => ({ pagina: 1, tamano: 20, recibidos: 20, nuevos: 10, total: 500, ...o });

test('página: avanza por resultados vistos y cambiar el tamaño no salta ninguno', () => {
  let e = R.trasPagina(undefined, pag(), 'aliexpress', 5, T0);
  assert.deepEqual(R.paginaSiguiente(e, 'aliexpress', 20, dias(3)), { pagina: 2, tamano: 20, reinicio: false });
  e = R.trasPagina(e, pag({ pagina: 2 }), 'aliexpress', 5, dias(3));
  assert.equal(R.paginaSiguiente(e, 'aliexpress', 50, dias(6)).pagina, 1, 'con 40 vistos y páginas de 50, la 1 aún trae 10 sin ver');
  assert.equal(R.paginaSiguiente(e, 'aliexpress', 10, dias(6)).pagina, 5);
});

test('estado anterior a la rotación: sólo se vio la página 1, así que toca la 2', () => {
  assert.equal(R.paginaSiguiente({ ultima: T0.toISOString(), resultados: 20, nuevos: 0, sinNuevosSeguidos: 3 }, 'aliexpress', 20, dias(3)).pagina, 2);
  assert.equal(R.paginaSiguiente(undefined, 'aliexpress', 20, T0).pagina, 1);
});

test('descansos: final de resultados, repetición y límite de páginas; después vuelve a la página 1', () => {
  assert.equal(R.trasPagina(undefined, pag({ total: 20 }), 'aliexpress', 5, T0).motivoDescanso, 'final_de_resultados');
  assert.equal(R.trasPagina(undefined, pag({ recibidos: 0, nuevos: 0, total: null }), 'aliexpress', 5, T0).motivoDescanso, 'final_de_resultados');
  assert.equal(R.trasPagina(undefined, pag({ recibidos: 6, total: null }), 'aliexpress', 5, T0).motivoDescanso, 'final_de_resultados', 'sin total declarado, página corta');
  assert.equal(R.trasPagina(undefined, pag({ recibidos: 17, total: null }), 'aliexpress', 5, T0).motivoDescanso, undefined, 'faltan algunos por filtrado: no es el final');
  const una = R.trasPagina(undefined, pag({ nuevos: 1 }), 'aliexpress', 5, T0);
  assert.equal(una.motivoDescanso, undefined, 'una página repetida no basta: la siguiente puede ser nueva');
  const dos = R.trasPagina(una, pag({ pagina: 2, nuevos: 0 }), 'aliexpress', 5, dias(3));
  assert.equal(dos.motivoDescanso, 'resultados_repetidos');
  assert.equal(R.disponible(dos, 3, dias(10)), false);
  assert.equal(R.disponible(dos, 3, dias(25)), true);
  assert.deepEqual(R.paginaSiguiente(dos, 'aliexpress', 20, dias(25)), { pagina: 1, tamano: 20, reinicio: true });
  const vuelta = R.trasPagina(dos, pag(), 'aliexpress', 5, dias(25));
  assert.equal(vuelta.vueltas, 1); assert.equal(vuelta.descansaHasta, undefined);
  assert.equal(R.trasPagina(undefined, pag({ pagina: 5 }), 'aliexpress', 5, T0).motivoDescanso, 'limite_de_paginas');
});

test('red sin paginación: nunca pide la 2', () => {
  const e = R.trasPagina(undefined, pag(), 'desconocida', 5, T0);
  assert.equal(e.motivoDescanso, 'limite_de_paginas');
  assert.equal(R.paginaSiguiente(e, 'desconocida', 50, dias(1)).pagina, 1);
});

test('enfriamiento: si la última página rindió, la siguiente puede pedirse al día siguiente', () => {
  const buena = R.trasPagina(undefined, pag(), 'aliexpress', 5, T0), floja = R.trasPagina(undefined, pag({ nuevos: 3 }), 'aliexpress', 5, T0);
  assert.equal(R.disponible(buena, 3, dias(1)), true); assert.equal(R.disponible(buena, 3, dias(0.5)), false);
  assert.equal(R.disponible(floja, 3, dias(1)), false); assert.equal(R.disponible(floja, 3, dias(3)), true);
});

test('rendimiento: un término sin estrenar gana a uno que nunca trajo nada y pierde ante uno bueno', () => {
  const con = (admisibles, recibidos) => R.rendimientoUtil({ ultima: '', resultados: 0, nuevos: 0, sinNuevosSeguidos: 0, acumulado: { ...R.acumuladoVacio(), admisibles, recibidos } });
  assert.ok(con(0, 60) < R.rendimientoUtil(undefined)); assert.ok(con(12, 60) > R.rendimientoUtil(undefined));
});

test('filtros del proveedor: apagados por defecto, céntimos y sólo en el descubrimiento', () => {
  assert.equal(politicaPorDefecto().descubrimiento.filtrosProveedor, false);
  assert.deepEqual(filtrosAliExpress({ uso: 'descubrimiento', minPrice: 9.99, category: '200001' }), { min_sale_price: '999', category_ids: '200001' });
  assert.deepEqual(filtrosAliExpress({ minPrice: 9.99, category: '200001' }), {});
  assert.deepEqual(filtrosAliExpress({ uso: 'descubrimiento', category: 'hogar' }), {});
  const p = politicaPorDefecto(); p.descubrimiento.paginasMaximas = 0;
  assert.ok(validarPolitica(p).length > 0 || validarPolitica(p).errores?.length > 0);
});

test('ronda real simulada: la segunda pide la página 2 y apunta qué dio cada búsqueda', async () => {
  const a = await D.ejecutarRonda({ ahora: T0, politica: politica() });
  assert.equal(a.ejecutada, true, a.mensaje); assert.equal(a.ronda.error, undefined);
  assert.ok(peticiones.every((x) => x.page_no === '1' && !x.min_sale_price && !x.category_ids));
  const previas = new Set(peticiones.map((x) => x.keywords));
  assert.equal(a.ronda.rendimiento.length, 7);
  for (const f of a.ronda.rendimiento) { assert.equal(f.pagina, 1); assert.equal(f.nuevos, 20); assert.equal(f.nuncaVistos, 20); assert.equal(f.claves, undefined); }
  assert.ok(a.ronda.rendimiento.some((f) => f.admisibles > 0));
  assert.equal(a.ronda.rendimiento.reduce((s, f) => s + f.publicables, 0), 0, 'nadie los ha verificado: ninguno es publicable');
  const n = D.leerEstadoDescubrimiento().consultas[a.ronda.rendimiento[0].clave];
  assert.equal(n.desde, 20); assert.equal(n.total, 200); assert.equal(n.acumulado.recibidos, 20);
  // Con sólo esos términos libres (los demás, recién consultados), la ronda siguiente avanza de página.
  const ruta = path.join(DATOS, D.ARCHIVO_DESCUBRIMIENTO); const est = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  const { PLAN_BUSQUEDAS } = await lib('taxonomia/busquedas.ts');
  const prefijo = a.ronda.rendimiento[0].clave.split('|').slice(0, 2).join('|');
  for (const t of PLAN_BUSQUEDAS.flatMap((e) => e.aliexpress)) { const clave = `${prefijo}|${t}`; if (!est.consultas[clave]) est.consultas[clave] = { ultima: dias(1).toISOString(), resultados: 20, nuevos: 0, sinNuevosSeguidos: 1, desde: 20 }; }
  fs.writeFileSync(ruta, JSON.stringify(est));
  peticiones.length = 0;
  const b = await D.ejecutarRonda({ ahora: dias(1), politica: politica() });
  assert.equal(b.ejecutada, true, b.mensaje);
  assert.ok(peticiones.length > 0); assert.ok(peticiones.every((x) => previas.has(x.keywords) && x.page_no === '2'), JSON.stringify(peticiones.map((x) => [x.keywords, x.page_no])));
  assert.equal(b.ronda.metricas.nuevos, b.ronda.metricas.recibidos, 'ningún repetido');
  const vista = D.vistaDescubrimiento(dias(1)).busquedas;
  assert.equal(vista.dia, b.ronda.dia); assert.ok(vista.filas.every((f) => f.termino && f.red === 'aliexpress' && f.pagina === 2));
});

test('renovación por id: dentro del cupo, sin retirar a los ausentes y sin tocar la fecha de la búsqueda', async () => {
  const antes = readAffiliateCatalog().products; const ausente = antes[0].externalId;
  sinRespuesta = new Set(antes.map((p) => p.externalId).filter((id) => id.endsWith(ausente.slice(-1)))); precioDetalle = '12.75';
  peticiones.length = 0;
  const r = await D.ejecutarRonda({ ahora: dias(10), politica: politica({ refrescosPorRonda: 2, cupo: 5 }) });
  assert.equal(r.ejecutada, true, r.mensaje);
  assert.ok(r.ronda.refresco.peticiones >= 1 && r.ronda.refresco.renovados > 0, JSON.stringify(r.ronda.refresco));
  assert.ok(peticiones.length <= 5, `el cupo de la ronda no crece: ${peticiones.length}`);
  const despues = new Map(readAffiliateCatalog().products.map((p) => [p.externalId, p]));
  for (const p of antes) assert.ok(despues.has(p.externalId), 'no se retira nada');
  const renovado = [...despues.values()].find((p) => p.price === 12.75);
  assert.equal(renovado.syncedAt, dias(10).toISOString()); assert.ok(Date.parse(renovado.encontradoEn) < Date.parse(renovado.syncedAt) || antes.find((p) => p.externalId === renovado.externalId).syncedAt === renovado.encontradoEn);
});

test('renovación: el precio nuevo invalida la verificación; el mismo precio la conserva; pasados 30 días no se renueva', () => {
  const ruta = path.join(DATOS, 'affiliate-products.json');
  const lista = readAffiliateCatalog().products; const [a, b, c] = lista;
  const v = { fuente: 'revision_manual:x', verificadoEn: dias(9).toISOString() };
  Object.assign(a, { price: 10, verificacion: v }); Object.assign(b, { price: 10, verificacion: v }); Object.assign(c, { price: 10, encontradoEn: dias(-40).toISOString() });
  const archivo = fs.readdirSync(DATOS).find((f) => { try { return JSON.parse(fs.readFileSync(path.join(DATOS, f), 'utf8')).products?.length === lista.length; } catch { return false; } }) ?? path.basename(ruta);
  fs.writeFileSync(path.join(DATOS, archivo), JSON.stringify({ syncedAt: T0.toISOString(), products: lista }));
  const d = (precio) => ({ precio, moneda: 'EUR', precioOriginal: 20, comision: 7, enlaceAfiliado: 'https://s.click.aliexpress.com/e/_n' });
  const r = renovarEnCatalogoAfiliados('aliexpress', new Map([[a.externalId, d(10)], [b.externalId, d(12)], [c.externalId, d(10)]]), dias(11));
  assert.deepEqual([r.renovados, r.precioCambiado], [2, 1]);
  const m = new Map(readAffiliateCatalog().products.map((p) => [p.externalId, p]));
  assert.ok(m.get(a.externalId).verificacion); assert.equal(m.get(b.externalId).verificacion, undefined); assert.equal(m.get(b.externalId).price, 12);
  assert.equal(m.get(c.externalId).syncedAt, c.syncedAt, 'sin búsqueda reciente no hay evidencia de envío: caduca');
});

test('plan: primero las subcategorías sin candidatos suficientes, sin repetir término y dentro del cupo', () => {
  const p = politica({ minimoPorRaiz: 0 }); const cats = getCategories(); const existentes = new Set(cats.map((c) => c.id)); const subs = [...existentes].filter((id) => id.split('--').length === 2);
  assert.ok(subs.length >= 2, 'la ronda creó subcategorías');
  const reserva = Object.fromEntries(subs.map((id, i) => [id, i === 0 ? { distintos: 0, vendedores: 0, visible: false } : { distintos: 40, vendedores: 6, visible: true }]));
  const plan = D.planificarRonda(p, { consultas: {}, redes: {}, raicesSinValidos: {}, rondas: [], ronda: null }, {}, T0, {}, existentes, reserva);
  assert.equal(plan[0].subcategoriaId, subs[0]);
  assert.equal(plan.length, 7); assert.equal(new Set(plan.map((q) => q.clave)).size, 7);
  assert.equal(D.planificarRonda(p, { consultas: {}, redes: {}, raicesSinValidos: {}, rondas: [], ronda: null }, {}, T0, {}, existentes, reserva, { aliexpress: 2 }).length, 5);
});
