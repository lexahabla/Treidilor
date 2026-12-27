// Descubrimiento recurrente y taxonomía dinámica. Conector REAL de AliExpress con credenciales ficticias y red simulada: nada sale del equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie, apiRequest, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-descubrimiento-');
Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'ficticia', ALIEXPRESS_APP_SECRET: 'ficticio', ALIEXPRESS_TRACKING_ID: 'ficticio', ALIEXPRESS_SERVER_URL: '', CATALOG_DISCOVERY_ENABLED: '', CATALOG_AUTOIMPORT_ENABLED: '' });

/* ── Red simulada: la API de AliExpress devuelve 3 anuncios de 3 vendedores cuyo título es el término buscado ── */
const peticiones = [];
let modo = 'ok';
const idDe = (texto, i) => { let h = 7; for (const c of `${texto}#${i}`) h = (h * 31 + c.charCodeAt(0)) % 1_000_000_007; return `100500${String(h).padStart(10, '0')}`; };
const restaurar = mockFetch(async (destino, opciones) => {
  const cuerpo = new URLSearchParams(String(opciones?.body ?? ''));
  const termino = cuerpo.get('keywords') ?? '';
  peticiones.push({ host: new URL(String(destino)).host, termino });
  if (modo === 'error') return new Response(JSON.stringify({ error_response: { code: 15, msg: 'fallo simulado' } }), { status: 200 });
  const product = [1, 2, 3].map((i) => ({
    product_id: idDe(termino, i), product_title: `${termino} modelo ${['alfa', 'beta', 'gamma'][i - 1]}`,
    product_detail_url: `https://es.aliexpress.com/item/${idDe(termino, i)}.html`, promotion_link: `https://s.click.aliexpress.com/e/_${idDe(termino, i)}`,
    product_main_image_url: 'https://ae01.alicdn.com/kf/imagen.jpg', target_sale_price: `${10 + i}.50`, target_original_price: `${12 + i}.50`, commission_rate: '7.0%',
    shop_id: `${termino.length}${i}`, shop_name: `Tienda ${i} ${termino}`, lastest_volume: 10,
  }));
  return new Response(JSON.stringify({ aliexpress_affiliate_product_query_response: { resp_result: { resp_code: 200, result: { products: { product } } } } }), { status: 200 });
});
test.after(restaurar);

const lib = (r) => import(`../../src/lib/${r}`);
const D = await lib('abastecimiento/descubrimiento.ts');
const { politicaPorDefecto, validarPolitica, motivosCalidad, variantesAmbiguas } = await lib('abastecimiento/politica.ts');
const { leerEstado, detener, reanudar } = await lib('abastecimiento/estado.ts');
const { getCategories } = await lib('categories.ts');
const { categoriasVisibles } = await lib('categoriasComerciales.ts');
const { RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');
const { PLAN_BUSQUEDAS } = await lib('taxonomia/busquedas.ts');
const { clasificarProducto } = await lib('taxonomia/clasificar.ts');
const { calcularCandidatos } = await lib('abastecimiento/lotes.ts');
const { rechazar, restaurar: restaurarRechazo, leerHistorial } = await lib('abastecimiento/memoria.ts');
const { fusionarEnCatalogoAfiliados, readAffiliateCatalog } = await lib('affiliateCatalog.ts');
const { validarPlan } = await import('../cobertura-lib.mjs');

const leerArchivo = (f) => { try { return fs.readFileSync(path.join(DATOS, f), 'utf8'); } catch { return null; } };
fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
getCategories();

function politica(cambios = {}) {
  const p = politicaPorDefecto();
  p.descubrimiento.activo = true;
  p.presupuestoApiDiario = 100;
  p.descubrimiento.consultasPorRonda.aliexpress = 21;
  p.taxonomia.crearCategorias = true;
  return Object.assign(p, cambios);
}
const DIA = 86_400_000;
const AHORA = new Date();

test('búsquedas: cada término clasifica en su subcategoría y las 7 raíces tienen al menos 5', () => {
  assert.deepEqual(validarPlan(PLAN_BUSQUEDAS), []);
  for (const raiz of RAICES_APROBADAS) assert.ok(PLAN_BUSQUEDAS.filter((e) => e.sub.startsWith(`${raiz}--`)).flatMap((e) => e.aliexpress).length >= 5, raiz);
});

test('exclusiones: alimentación fuera, sin atrapar cafeteras ni tabletas', () => {
  for (const titulo of ['Chocolate negro tableta', 'Aceite de oliva virgen extra 5L', 'Café molido natural 1kg', 'Pienso para perro 15kg', 'Biberón anticólicos para bebé']) {
    const r = clasificarProducto({ titulo });
    assert.equal(r.categoriaId, null, titulo);
    assert.match(r.motivo, /fuera_de_taxonomia/, titulo);
  }
  assert.equal(clasificarProducto({ titulo: 'Cafetera de cápsulas para café molido' }).categoriaId, 'electrodomesticos');
  assert.equal(clasificarProducto({ titulo: 'Tablet 10 pulgadas' }).categoriaId, 'electronica-tecnologia');
});

test('apagado por defecto: sin las tres llaves no hay ronda ni peticiones', async () => {
  const sinNada = await D.ejecutarRonda({ ahora: AHORA, politica: politica() });
  assert.equal(sinNada.ejecutada, false);
  assert.ok(sinNada.motivos.includes('interruptor_global_apagado:CATALOG_DISCOVERY_ENABLED'));
  process.env.CATALOG_DISCOVERY_ENABLED = 'true';
  assert.ok((await D.ejecutarRonda({ ahora: AHORA, politica: politicaPorDefecto() })).motivos.includes('descubrimiento_desactivado_en_politica'));
  assert.ok((await D.ejecutarRonda({ ahora: AHORA, politica: politica({ presupuestoApiDiario: 0 }) })).motivos.includes('presupuesto_api_cero'));
  assert.equal(peticiones.length, 0);
});

test('plan de ronda: reparte entre las 7 raíces y no incluye eBay sin campaña confirmada', () => {
  const p = politica();
  p.descubrimiento.redes.ebay = true;
  const plan = D.planificarRonda(p, D.leerEstadoDescubrimiento(), { 'electronica-tecnologia': 500 }, AHORA);
  assert.equal(plan.length, 21);
  assert.equal(plan.filter((c) => c.red === 'ebay').length, 0);
  const porRaiz = Object.fromEntries(RAICES_APROBADAS.map((r) => [r, plan.filter((c) => c.raizId === r).length]));
  assert.ok(Object.values(porRaiz).every((n) => n === 3), JSON.stringify(porRaiz));
  p.ebayCampanaValidada = true;
  assert.ok(D.planificarRonda(p, D.leerEstadoDescubrimiento(), {}, AHORA).some((c) => c.red === 'ebay'));
});

test('ronda: descubre, guarda candidatos, crea categorías por agrupación real y NO importa', async () => {
  const productosAntes = leerArchivo('products.json');
  const r = await D.ejecutarRonda({ ahora: AHORA, politica: politica() });
  assert.equal(r.ejecutada, true, r.mensaje);
  assert.equal(r.ronda.error, undefined);
  assert.equal(r.ronda.metricas.consultas, 21);
  assert.equal(r.ronda.metricas.peticiones, 21);
  assert.equal(peticiones.length, 21);
  assert.equal(r.ronda.metricas.nuevos, 63);
  assert.equal(readAffiliateCatalog().products.length, 63);
  assert.ok(r.ronda.veredictos.admisible > 0, JSON.stringify(r.ronda.veredictos));
  assert.equal(leerArchivo('products.json'), productosAntes, 'el descubrimiento no toca el catálogo público');
  assert.equal(leerArchivo('abastecimiento-lotes.json'), null);
  const ids = getCategories().map((c) => c.id);
  for (const raiz of RAICES_APROBADAS) assert.ok(ids.includes(raiz), raiz);
  const subs = r.ronda.categoriasCreadas.filter((id) => id.includes('--'));
  assert.ok(subs.length > 0);
  assert.equal(new Set(ids).size, ids.length, 'sin ids duplicados');
  assert.equal(leerEstado().estado.consumoApi.llamadas, 21);
  assert.equal(leerEstado().estado.parada.activa, false);
  assert.ok(Object.keys(leerHistorial()).length >= 63);
  assert.ok((await D.ejecutarRonda({ ahora: AHORA, politica: politica() })).motivos.includes('ronda_del_dia_terminada'));
});

test('categorías vacías: creadas pero no visibles; con una ficha aparece la raíz y la subcategoría sólo con 3 válidos de 2 vendedores', () => {
  const categorias = getCategories();
  assert.equal(categoriasVisibles(categorias, []).length, 0);
  const sub = categorias.find((c) => c.parentId === 'electrodomesticos');
  const ficha = (id) => ({ id, category_id: 'electrodomesticos', subcategory_id: sub.id, category: 'Electrodomésticos' });
  const valida = (id, tienda) => ({ ...ficha(id), title: 'Producto ' + id, image: 'https://example.com/a.jpg', price: 20, merchant: tienda, sourceId: '10050000000' + id, description: 'Producto de prueba con una descripción completa en español para que cumpla el criterio comercial de la tienda.', affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', lastPriceSync: new Date().toISOString() });
  const una = categoriasVisibles(categorias, [ficha('x')]).map((c) => c.id);
  assert.ok(una.includes('electrodomesticos') && !una.includes(sub.id), 'con una ficha la raíz se ve y la subcategoría es sólo candidata interna');
  assert.ok(!categoriasVisibles(categorias, [ficha('x'), ficha('y'), ficha('z')]).some((c) => c.id === sub.id), 'tres fichas cualesquiera no bastan');
  const tres = categoriasVisibles(categorias, [valida('1', 'A'), valida('2', 'B'), valida('3', 'A')]).map((c) => c.id);
  assert.ok(tres.includes('electrodomesticos') && tres.includes(sub.id), tres.join(','));
  assert.ok(!tres.includes('motor-movilidad'));
});

test('umbral: una subcategoría no nace de un producto aislado y repetir no crea nada', async () => {
  const { planTaxonomia, aplicarPlanTaxonomia } = await lib('abastecimiento/taxonomiaDinamica.ts');
  const { candidatos } = await calcularCandidatos({ ahora: AHORA });
  const p = politica();
  assert.deepEqual(aplicarPlanTaxonomia(planTaxonomia(candidatos, p, AHORA)).creadas, []);
  p.taxonomia.minimoCandidatos = 50;
  const plan = planTaxonomia(candidatos, p, AHORA, []);
  assert.deepEqual(plan.crear.map((c) => c.id), [...RAICES_APROBADAS]);
  assert.ok(plan.cercanas.length > 0);
  assert.ok(validarPolitica({ taxonomia: { minimoCandidatos: 1 } }).errores.length > 0);
});

test('no repite búsquedas dentro del enfriamiento', async () => {
  const hechas = new Set(peticiones.map((x) => x.termino));
  peticiones.length = 0;
  const r = await D.ejecutarRonda({ ahora: new Date(AHORA.getTime() + DIA), politica: politica() });
  assert.equal(r.ejecutada, true, r.mensaje);
  assert.ok(peticiones.length > 0);
  assert.deepEqual(peticiones.filter((x) => hechas.has(x.termino)), []);
});

test('presupuesto: nunca se supera, incluidas las puertas alternativas, y no dispara la parada', async () => {
  peticiones.length = 0;
  modo = 'error';
  const p = politica({ presupuestoApiDiario: 5 });
  const r = await D.ejecutarRonda({ ahora: new Date(AHORA.getTime() + 2 * DIA), politica: p });
  modo = 'ok';
  assert.equal(peticiones.length, 5);
  assert.equal(r.ronda.metricas.peticiones, 5);
  assert.equal(r.ronda.metricas.sinPresupuesto, true);
  assert.equal(leerEstado().estado.parada.activa, false);
});

test('errores: tres seguidos pausan la red 24 h; no hay reintento en la misma ronda', async () => {
  // La prueba anterior dejó errores consecutivos (se arrastran entre rondas): se parte de cero.
  const ruta = path.join(DATOS, D.ARCHIVO_DESCUBRIMIENTO);
  fs.writeFileSync(ruta, JSON.stringify({ ...JSON.parse(fs.readFileSync(ruta, 'utf8')), redes: {} }));
  peticiones.length = 0;
  modo = 'error';
  const ahora = new Date(AHORA.getTime() + 12 * DIA);
  const r = await D.ejecutarRonda({ ahora, politica: politica() });
  modo = 'ok';
  // Los candidatos de hace 12 días se renuevan por id antes de buscar: ese primer fallo también cuenta para la pausa.
  assert.equal(r.ronda.metricas.consultas, 2);
  assert.equal(r.ronda.metricas.errores.length, 3);
  assert.equal(peticiones.length, 6, 'dos puertas por petición');
  assert.equal(new Set(peticiones.map((x) => x.termino)).size, 3);
  const red = D.leerEstadoDescubrimiento().redes.aliexpress;
  assert.equal(Date.parse(red.pausadaHasta) - ahora.getTime(), DIA);
  assert.equal(D.reanudarRed('aliexpress').ok, true);
});

test('interrupción: la ronda continúa donde quedó, sin repetir búsquedas', async () => {
  const { getConnector } = await lib('networks/index.ts');
  const ahora = new Date(AHORA.getTime() + 20 * DIA);
  let llamadas = 0;
  const conector = (red) => ({ networkId: red, searchCanonical: async (q) => { llamadas += 1; if (llamadas === 4) detener([{ codigo: 'integridad', detalle: 'corte simulado' }]); return getConnector(red).searchCanonical(q); } });
  peticiones.length = 0;
  const primera = await D.ejecutarRonda({ ahora, politica: politica(), conector });
  assert.ok(primera.motivos.includes('parada_automatica_activa'));
  assert.equal(primera.ronda.terminada, null);
  const antes = peticiones.map((x) => x.termino);
  assert.equal(reanudar('prueba').ok, true);
  peticiones.length = 0;
  const segunda = await D.ejecutarRonda({ ahora, politica: politica() });
  assert.equal(segunda.ronda.metricas.consultas, 21);
  assert.equal(antes.length + peticiones.length, 21);
  assert.deepEqual(peticiones.filter((x) => antes.includes(x.termino)), []);
});

test('rechazados: no vuelven a proponerse hasta restaurarlos', async () => {
  const antes = (await calcularCandidatos({ ahora: AHORA })).candidatos.find((c) => c.estado === 'valido');
  assert.equal(rechazar(antes.clave, 'no interesa', 'prueba').ok, true);
  const despues = (await calcularCandidatos({ ahora: AHORA })).candidatos.find((c) => c.clave === antes.clave);
  assert.equal(despues.estado, 'descartado');
  assert.ok(despues.motivos.includes('rechazado_por_el_administrador'));
  restaurarRechazo(antes.clave);
  assert.equal((await calcularCandidatos({ ahora: AHORA })).candidatos.find((c) => c.clave === antes.clave).estado, 'valido');
  assert.equal(rechazar('../etc', 'x', 'prueba').ok, false);
});

test('calidad: variantes ambiguas, descuentos increíbles y saltos de precio van a revisión', () => {
  const p = politicaPorDefecto();
  const base = { red: 'aliexpress', titulo: 'Lámpara LED de escritorio', precio: 20, moneda: 'EUR' };
  assert.deepEqual(motivosCalidad(p, base), []);
  for (const t of ['Bombillas LED 1/2/4 piezas', 'Correas 2/5pcs para reloj', 'Funda en varios modelos']) assert.ok(variantesAmbiguas(t), t);
  for (const t of ['Cargador USB C 20W 1/2 pulgada', 'Taladro 2 en 1', 'Disco 3/4 de acero']) assert.ok(!variantesAmbiguas(t), t);
  assert.ok(motivosCalidad(p, { ...base, precioOriginal: 200 }).includes('precio_no_fiable:descuento'));
  assert.ok(motivosCalidad(p, { ...base, atributos: { precioAnterior: '50' } }).includes('precio_no_fiable:variacion'));
});

test('caché: una caché ilegible no se sobrescribe', () => {
  const ruta = path.join(DATOS, 'affiliate-catalog.json');
  const bueno = fs.readFileSync(ruta, 'utf8');
  fs.writeFileSync(ruta, '{roto');
  const r = fusionarEnCatalogoAfiliados([{ network: 'aliexpress', externalId: '1', title: 't' }]);
  assert.equal(r.guardado, false);
  assert.equal(fs.readFileSync(ruta, 'utf8'), '{roto');
  fs.writeFileSync(ruta, bueno);
});

test('API: sin credenciales 401, otro origen 403, y el paquete para el importador JSON no importa', async () => {
  const { GET, POST } = await import('../../src/pages/api/admin/abastecimiento/descubrimiento.ts');
  const { guardarPolitica } = await lib('abastecimiento/politica.ts');
  assert.equal(guardarPolitica(politica()).ok, true);
  const pedir = (consulta, opciones) => { const request = apiRequest(`/api/admin/abastecimiento/descubrimiento${consulta}`, { method: 'GET', ...opciones }); return GET({ request, url: new URL(request.url) }); };
  assert.equal((await pedir('')).status, 401);
  assert.equal((await pedir('?formato=importacion')).status, 401);
  const vista = await (await pedir('', { token: true })).json();
  assert.equal(vista.descubrimiento.cobertura.length, 7);
  const antes = leerArchivo('products.json');
  const { paquete } = await (await pedir('?formato=importacion', { token: true })).json();
  assert.equal(paquete.formato, 'json-import');
  assert.ok(paquete.grupos.length > 0 && paquete.grupos.every((g) => g.target.categoryId && g.records.length));
  const { POST: importar } = await import('../../src/pages/api/admin/json-import/index.ts');
  const grupo = paquete.grupos[0];
  const request = apiRequest('/api/admin/json-import', { method: 'POST', token: true, body: { batchId: 'descubrimiento-prueba', records: grupo.records, target: grupo.target, dryRun: true, onlyNew: true } });
  const simulado = await (await importar({ request })).json();
  assert.equal(simulado.success, true, JSON.stringify(simulado).slice(0, 300));
  assert.ok(simulado.results.every((x) => x.outcome === 'created'), JSON.stringify(simulado.results).slice(0, 300));
  assert.equal(leerArchivo('products.json'), antes, 'la simulación del importador existente no escribe');

  const enviar = async (cabeceras, cuerpo) => POST({ request: apiRequest('/api/admin/abastecimiento/descubrimiento', { method: 'POST', body: cuerpo, ...cabeceras }) });
  const clave = vista.descubrimiento.revision.muestra[0]?.clave ?? 'aliexpress:1005000000000000:ES';
  assert.equal((await enviar({}, { accion: 'rechazar', clave })).status, 401);
  const cookie = await adminCookie();
  const ajeno = new Request('http://localhost/api/admin/abastecimiento/descubrimiento', { method: 'POST', headers: { cookie, origin: 'https://atacante.example', 'sec-fetch-site': 'cross-site' }, body: JSON.stringify({ accion: 'rechazar', clave }) });
  assert.equal((await POST({ request: ajeno })).status, 403);
  assert.equal((await enviar({ token: true }, { accion: 'rechazar', clave, motivo: 'prueba' })).status, 200);
  assert.equal((await enviar({ token: true }, { accion: 'otra' })).status, 400);
});

test('programador: basta el interruptor de descubrimiento para crear el temporizador', async () => {
  const programador = await lib('abastecimiento/programador.ts');
  process.env.CATALOG_DISCOVERY_ENABLED = '';
  programador.startAbastecimientoScheduler();
  assert.equal(programador.programadorIniciado(), false);
  process.env.CATALOG_DISCOVERY_ENABLED = 'true';
  programador.startAbastecimientoScheduler();
  assert.equal(programador.programadorIniciado(), true);
  process.env.CATALOG_DISCOVERY_ENABLED = '';
});
