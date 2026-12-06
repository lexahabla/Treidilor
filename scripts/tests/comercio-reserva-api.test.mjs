// Reserva de llamadas: lo manual no puede dejar sin presupuesto al ciclo programado. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-reserva-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const E = await lib('abastecimiento/estado.ts');
const P = await lib('abastecimiento/politica.ts');
const M = await lib('comercio/motor.ts');
const { anunciantePorId } = await lib('comercio/anunciantes.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const DIA = (h, m = 30) => new Date(Date.UTC(2026, 11, 6, h, m));
const LIMITES = { presupuestoApiDiario: 100, reservaProgramadaApi: 70 };
const limpiar = (politica = { presupuestoApiDiario: 100, comercio: { modo: 'dry' } }) => {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify(politica));
};
const gasta = (n, origen, tarea = 'x', red = 'comercio', ahora = DIA(1)) => E.conOrigen(origen, tarea, () => E.registrarConsumoApi(red, n, { global: 100 }, ahora));
const consumo = (ahora = DIA(1)) => E.consumoApiDelDia(E.leerEstado().estado, ahora.toISOString().slice(0, 10));

test('el consumo se registra por origen, por tarea y por fuente; sin marca cuenta como manual', () => {
  limpiar();
  gasta(3, 'programado', 'feeds'); gasta(2, 'programado', 'fichas'); gasta(4, 'manual', 'fichas', 'aliexpress'); E.registrarConsumoApi('awin', 1, { global: 100 }, DIA(1));
  const c = consumo();
  assert.deepEqual(c.porOrigen, { programado: 5, manual: 5 });
  assert.deepEqual(c.porTarea, { 'programado:feeds': 3, 'programado:fichas': 2, 'manual:fichas': 4, 'manual:manual': 1 });
  assert.deepEqual(c.porRed, { comercio: 5, aliexpress: 4, awin: 1 });
  assert.equal(c.llamadas, 10);
  assert.equal(E.origenActual().origen, 'manual');
});

test('lo manual sólo puede usar lo que no está reservado; lo programado, todo', () => {
  limpiar();
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'manual'), 30);
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'programado'), 100);
  gasta(30, 'manual');
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'manual'), 0, 'agotada la parte manual');
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'programado'), 70, 'la reserva sigue entera');
  gasta(20, 'programado');
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'programado'), 50);
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'manual'), 0, 'lo programado no devuelve nada a lo manual mientras quede reserva');
  gasta(50, 'programado');
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'programado'), 0);
  assert.equal(E.hayPresupuestoPara(LIMITES, 1, DIA(1)), false);
  limpiar(); // otro día: todo vuelve
  assert.equal(E.restanteParaOrigen(LIMITES, DIA(1), 'manual'), 30);
  assert.equal(E.restanteParaOrigen({ presupuestoApiDiario: 100 }, DIA(1), 'manual'), 100, 'sin reserva configurada no hay protección');
});

test('la reserva es configurable y se valida; por defecto protege 70 de 100', () => {
  assert.equal(P.politicaPorDefecto().reservaProgramadaApi, 70);
  assert.deepEqual(P.validarPolitica({ reservaProgramadaApi: 50 }).errores, []);
  assert.equal(P.validarPolitica({ reservaProgramadaApi: 50 }).politica.reservaProgramadaApi, 50);
  assert.ok(P.validarPolitica({ reservaProgramadaApi: -1 }).errores.length);
  assert.ok(P.validarPolitica({ reservaProgramadaApi: 'mucho' }).errores.length);
  assert.equal(E.RESERVA_PROGRAMADA_POR_DEFECTO, 70);
});

// ── Con ciclos reales ──
const A = anunciantePorId('63006');
const DESC = 'Pilas alcalinas para dispositivos de uso diario: mandos, juguetes y linternas. Mantienen la energía hasta cinco años guardadas en su embalaje original a temperatura ambiente, según el fabricante.';
const fila = (n) => ({ merchant_id: '63006', merchant_name: A.nombre, aw_product_id: String(46000000000 + n), merchant_product_id: `LDES${n}`, ean: `500039414${String(1000 + n)}`, brand_name: ['Duracell', 'Tesa', 'Gillette', 'Pattex', 'Uhu', 'Philips', 'Varta'][n % 7], product_name: `Producto de prueba ${n} ${['alcalina', 'reforzada', 'universal', 'profesional'][n % 4]}`, merchant_product_category_path: 'Bricolaje > Bombillas y Pilas > Pilas', search_price: '24.90', currency: 'EUR', in_stock: '1', is_for_sale: '1', description: DESC, merchant_deep_link: `https://ladrogueria.com/pilas/${n}-producto.html`, aw_deep_link: `https://www.awin1.com/pclick.php?p=${n}&a=111&m=63006`, merchant_image_url: 'https://ladrogueria.com/img/a.jpg', large_image: 'https://ladrogueria.com/img/b.jpg', aw_image_url: 'https://images2.productserve.com/c.jpg' });
const FILAS = Array.from({ length: 40 }, (_, i) => fila(i + 1));
const pagina = (f) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: f.product_name, gtin13: f.ean, sku: '1', brand: { name: f.brand_name }, image: ['a', 'b', 'c'], aggregateRating: { ratingValue: 4.7, reviewCount: 80 }, offers: { '@type': 'Offer', priceCurrency: 'EUR', price: f.search_price, availability: 'https://schema.org/InStock', shippingDetails: { shippingDestination: { addressCountry: 'ES' } } } })}</script>`;
let busquedas = 0, peticiones = 0;
const fetchImpl = async (u) => { const s = String(u); peticiones++; if (s.includes('trends.google')) return new Response('<rss></rss>'); const f = FILAS.find((x) => s.startsWith(x.merchant_deep_link)); if (!f) return new Response('', { status: 404 }); const r = new Response(pagina(f)); Object.defineProperty(r, 'url', { value: s }); return r; };
const buscar = async () => { busquedas++; return { ok: true, results: [] }; };
const ciclo = (ahora, actor, extra = {}) => M.ejecutarCiclo({ ahora, actor, simular: true, filas: async () => FILAS, fetchImpl, buscar, pausaMs: 0, ...extra });

test('un ciclo manual no puede dejar sin presupuesto al ciclo programado de ese día', async () => {
  limpiar({ presupuestoApiDiario: 100, comercio: { modo: 'dry', fichasPorCiclo: 30 } });
  // Un operador lanza varios ciclos manuales a lo largo del día.
  for (const hora of [1, 8, 15]) await ciclo(DIA(hora), 'build');
  const tras = consumo();
  assert.ok(tras.porOrigen.manual <= 30, `lo manual gastó ${tras.porOrigen.manual}`);
  assert.equal(tras.porOrigen.programado, 0);
  assert.ok(M.leerEstadoMotor().ejecuciones.some((e) => e.errores.includes('presupuesto_api_agotado')), 'lo manual sí se quedó sin su parte');
  assert.equal(E.restanteParaOrigen(P.politicaPorDefecto() && { presupuestoApiDiario: 100, reservaProgramadaApi: 70 }, DIA(16), 'programado'), 100 - tras.llamadas);
  // El ciclo programado de la tarde dispone aún de, al menos, toda la reserva.
  assert.ok(100 - tras.llamadas >= 70);
  const p = await ciclo(DIA(21), 'programador');
  assert.equal(p.ejecutado, true, p.mensaje);
  assert.ok(!p.ejecucion.errores.includes('presupuesto_api_agotado') && !p.ejecucion.errores.some((e) => /presupuesto/.test(e)), JSON.stringify(p.ejecucion.errores));
  assert.ok(p.ejecucion.metricas.filas > 0 && p.ejecucion.metricas.enriquecidos > 0);
  assert.ok(consumo().porOrigen.programado > 0);
  assert.ok(Object.keys(consumo().porTarea).some((k) => k.startsWith('programado:fichas')) && Object.keys(consumo().porTarea).some((k) => k.startsWith('manual:fichas')));
});

test('el ciclo manual no hace búsquedas de investigación nuevas, salvo que se pidan; el programado sí', async () => {
  limpiar({ presupuestoApiDiario: 100, comercio: { modo: 'dry' } });
  busquedas = 0;
  await ciclo(DIA(2), 'api');
  assert.equal(busquedas, 0, 'lo manual usa sólo lo guardado');
  await ciclo(DIA(10), 'api', { permitirBusquedas: true });
  const conPermiso = busquedas;
  assert.ok(conPermiso > 0);
  limpiar({ presupuestoApiDiario: 100, comercio: { modo: 'dry' } });
  busquedas = 0;
  await ciclo(DIA(4), 'programador');
  assert.ok(busquedas > 0, 'lo programado investiga');
});

test('consultas repetidas: una ficha leída hace menos de 6 horas no se vuelve a pedir', async () => {
  limpiar({ presupuestoApiDiario: 100, comercio: { modo: 'dry', fichasPorCiclo: 5 } });
  peticiones = 0;
  await ciclo(DIA(3, 0), 'programador');
  const primeras = peticiones;
  assert.ok(primeras >= 5);
  const fichas = () => consumo().porTarea['programado:fichas'] ?? 0;
  const antes = fichas();
  assert.equal(antes, 5);
  await ciclo(DIA(5, 0), 'programador');
  assert.equal(fichas(), antes, 'dos horas después no se pide ninguna ficha más');
  await ciclo(DIA(10, 0), 'programador');
  assert.ok(fichas() > antes, 'pasadas 6 horas se vuelve a comprobar');
});
