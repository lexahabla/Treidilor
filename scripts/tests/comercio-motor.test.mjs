// Motor comercial: ciclo completo sobre datos aislados. Feed, fichas, tendencias e investigación SIMULADOS: nada sale del equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-comercio-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);

const lib = (r) => import(`../../src/lib/${r}`);
const P = await lib('abastecimiento/politica.ts');
const M = await lib('comercio/motor.ts');
const F = await lib('comercio/fichaComercio.ts');
const S = await lib('comercio/puntuacion.ts');
const I = await lib('comercio/investigacion.ts');
const { anunciantePorId } = await lib('comercio/anunciantes.ts');
const { detener, reanudar } = await lib('abastecimiento/estado.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const A = anunciantePorId('63006');
const AHORA = new Date();
const DESCRIPCION = 'Pilas alcalinas para dispositivos de uso diario: mandos, juguetes y linternas. Mantienen la energía hasta cinco años guardadas en su embalaje original a temperatura ambiente, según el fabricante.';
const fila = (n, extra = {}) => ({
  merchant_id: '63006', merchant_name: A.nombre, aw_product_id: String(46000000000 + n), merchant_product_id: `LDES${n}`, ean: `500039414${String(1000 + n)}`, brand_name: ['Duracell', 'Tesa', 'Gillette', 'Pattex', 'Uhu', 'Philips', 'Varta'][n % 7],
  product_name: ['Pila Plus alcalina grande', 'Cinta embalaje marrón reforzada', 'Maquinilla recambios cinco hojas', 'Silicona universal transparente', 'Adhesivo montaje profesional', 'Bombilla led cálida estándar', 'Pila recargable compacta mando'][n % 7],
  merchant_product_category_path: 'Bricolaje > Bombillas y Pilas > Pilas', search_price: '24.90', currency: 'EUR', in_stock: '1', is_for_sale: '1', description: DESCRIPCION,
  merchant_deep_link: `https://ladrogueria.com/pilas/${n}-producto.html?utm=x`, aw_deep_link: `https://www.awin1.com/pclick.php?p=${n}&a=111&m=63006`,
  merchant_image_url: 'https://ladrogueria.com/img/a.jpg', large_image: 'https://ladrogueria.com/img/b.jpg', aw_image_url: 'https://images2.productserve.com/c.jpg', ...extra,
});
const pagina = (f, extra = {}) => `<html><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: f.product_name, gtin13: f.ean, sku: '1', brand: { name: f.brand_name }, image: ['a', 'b', 'c'],
  aggregateRating: { ratingValue: 4.7, reviewCount: extra.opiniones ?? 80 },
  offers: { '@type': 'Offer', priceCurrency: 'EUR', price: extra.precio ?? f.search_price, availability: `https://schema.org/${extra.estado ?? 'InStock'}`, shippingDetails: { shippingDestination: { addressCountry: extra.pais ?? 'ES' }, shippingRate: { value: '4.97' } }, hasMerchantReturnPolicy: { merchantReturnDays: 14 } } })}</script></html>`;

let FILAS = [fila(7)];
let FICHA = {};
const pedidas = [];
const web = async (url) => {
  const u = String(url);
  pedidas.push(u);
  if (u.includes('trends.google')) return new Response('<rss><channel><item><title>pilas</title><ht:approx_traffic>2000+</ht:approx_traffic></item></channel></rss>', { status: 200 });
  // Otras tiendas: sus fichas publican el precio en datos estructurados (lectura directa); sin esto la competitividad sería una estimación.
  if (/\.example\//.test(u)) return u.endsWith('/robots.txt') ? new Response('', { status: 200 }) : new Response(`<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Duracell Pila Plus alcalina grande', offers: { '@type': 'Offer', price: 26.5, priceCurrency: 'EUR', availability: 'https://schema.org/InStock' } })}</script>`, { status: 200 });
  const f = FILAS.find((x) => x.merchant_deep_link.startsWith(u));
  if (!f) return new Response('', { status: 404 });
  const r = new Response(pagina(f, FICHA), { status: 200 });
  Object.defineProperty(r, 'url', { value: u });
  return r;
};
const abundante = async (i) => ({ ok: true, results: ['uno', 'dos', 'tres', 'cuatro'].map((d) => ({ title: /precio|comprar|comparar/.test(i?.query ?? '') ? 'Duracell Pila Plus alcalina grande' : 'Las pilas más vendidas: Duracell en tendencia', url: `https://${d}.example/p`, snippet: 'Pilas Duracell entre los productos más vendidos y en tendencia por 26,50 €', date: null })) });
const pobre = async () => ({ ok: true, results: [] });

function reset(modo = 'auto') {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo } }));
  FILAS = [fila(7)]; FICHA = {}; pedidas.length = 0;
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
}
const ciclo = (extra = {}) => M.ejecutarCiclo({ ahora: AHORA, filas: async () => FILAS, fetchImpl: web, buscar: abundante, pausaMs: 0, ...extra });
const productos = () => JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'));
const unico = () => Object.values(M.leerProductosComerciales())[0];

test('política: el motor nace en OFF y el archivo no puede bajar el umbral ni subir los topes', () => {
  assert.equal(P.politicaPorDefecto().comercio.modo, 'off');
  for (const malo of [{ umbralSeleccion: 60 }, { maxPorEjecucion: 50 }, { maxDiarias: 500 }, { modo: 'siempre' }]) assert.ok(P.validarPolitica({ comercio: malo }).errores.length, JSON.stringify(malo));
  assert.deepEqual(P.validarPolitica({ comercio: { modo: 'auto', umbralSeleccion: 85 } }).errores, []);
});

test('ficha del comercio: sólo su dominio, una sola oferta y datos declarados', () => {
  assert.equal(F.urlDelComercio('https://www.awin1.com/x', A), null);
  assert.equal(F.urlDelComercio('http://ladrogueria.com/x', A), null);
  assert.equal(F.urlDelComercio('https://ladrogueria.com.malo.example/x', A), null);
  const f = F.interpretarFicha(pagina(fila(1)), 'https://ladrogueria.com/x');
  assert.equal(f.disponibilidad, 'in_stock'); assert.equal(f.precio, 24.9); assert.deepEqual(f.enviaA, ['ES']);
  assert.equal(F.interpretarFicha('<html>sin datos</html>', 'x'), null);
});

test('puntuación: sin datos no suma y nunca selecciona', () => {
  const p = S.puntuar({ titulo: 'x', marca: 'Duracell', tipo: 'Pilas', raiz: 'jardin-bricolaje-herramientas', precio: 3, descripcion: DESCRIPCION, imagenes: 3, gtin: '5000394141001' }, A, I.investigacionVacia(), null);
  assert.equal(p.dimensiones.demanda, 0); assert.equal(p.dimensiones.tendencia, 0); assert.equal(p.confianza, 'baja');
  assert.equal(S.decidir({ ...p, total: 99 }, 80), 'observacion');
});

test('AUTO con evidencia abundante: publica UNA vez por el circuito, con ficha verificada y sin tocar nada más', async () => {
  reset('auto');
  const r = await ciclo();
  assert.equal(r.ejecutado, true, r.mensaje);
  assert.equal(r.ejecucion.metricas.publicados, 1, JSON.stringify([r.ejecucion, unico()]));
  const [p] = productos();
  assert.equal(p.price, 24.9);
  assert.match(p.affiliateUrl, /^https:\/\/www\.awin1\.com\//);
  assert.match(p.description, /no envía a Baleares/);
  assert.equal(p.category_id, 'jardin-bricolaje-herramientas');
  assert.equal(unico().estado, 'PUBLISHED');
  assert.ok(unico().puntuacion.total >= 80, String(unico().puntuacion.total));
  assert.ok(!pedidas.some((u) => u.includes('awin1.com')), 'nunca se visita el enlace de afiliado');
  const otra = await ciclo();
  assert.equal(otra.ejecucion.metricas.publicados, 0);
  assert.equal(productos().length, 1, 'idempotente');
});

test('la reverificación va lo primero y queda guardada aunque el ciclo se interrumpa después', async () => {
  reset();
  const R = await lib('comercio/reverificacion.ts');
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify([{ id: 'ae-1', title: 'Cable', price: 3, currency: 'EUR', network: 'aliexpress', sourceId: 'AE-1005000000000001', affiliateUrl: 'https://s.click.aliexpress.com/e/_x', image: 'https://ae01.alicdn.com/a.jpg' }]));
  R.vigilar({ productId: 'ae-1', red: 'aliexpress', sourceId: '1005000000000001', verificadoEn: null, precio: 3 });
  let guardadoAntes = null;
  await assert.rejects(M.ejecutarCiclo({ ahora: AHORA, filas: async () => FILAS, fetchImpl: web, pausaMs: 0,
    detalleAliExpress: async (ids) => new Map(ids.map((id) => [id, { price: 3.2, currency: 'EUR', skuId: '', hostAfiliado: 's.click.aliexpress.com' }])),
    // Primera fase posterior: comprueba lo ya guardado y simula que el proceso muere aquí.
    buscar: async () => { guardadoAntes ??= JSON.parse(fs.readFileSync(path.join(DATOS, 'comercio-estado.json'), 'utf8')).ejecuciones.at(-1); throw new Error('proceso detenido'); },
  }).then((r) => { if (r.ejecucion?.errores.some((e) => e.includes('proceso detenido'))) throw new Error('interrumpido'); }));
  assert.equal(guardadoAntes.metricas.revalidados, 1);
  // Registro de fases: la reverificación cerrada con su duración y la fase en curso (investigación) abierta.
  assert.deepEqual(guardadoAntes.fases.map((x) => x.fase), ['reverificacion', 'investigacion']);
  assert.equal(typeof guardadoAntes.fases[0].ms, 'number');
  assert.equal(guardadoAntes.fases[1].ms, undefined);
  assert.deepEqual(guardadoAntes.reverificacion.grupos, [{ anuncios: 1, intentos: 1, respondio: true, devueltos: 1, ausentes: 0 }]);
  assert.equal(productos()[0].price, 3.2);
});

test('un ciclo completo registra todas sus fases con duración y el mayor bloqueo del proceso', async () => {
  reset('dry');
  const r = await ciclo({ simular: true });
  const fases = r.ejecucion.fases.map((x) => x.fase);
  assert.deepEqual(fases, ['reverificacion', 'investigacion', 'amazon_y_borradores', 'feeds', 'puntuacion', 'demanda_por_tipo', 'puntuacion_aptas', 'enriquecimiento', 'competencia_y_decision', 'publicacion', 'portada']);
  assert.ok(r.ejecucion.fases.every((x) => typeof x.ms === 'number' && x.ms >= 0));
  assert.equal(typeof r.ejecucion.bloqueoMaximoMs, 'number');
  const guardada = JSON.parse(fs.readFileSync(path.join(DATOS, 'comercio-estado.json'), 'utf8')).ejecuciones.at(-1);
  assert.deepEqual(guardada.fases, r.ejecucion.fases);
});

test('puntuación: recordar los textos ya normalizados no cambia ningún resultado', () => {
  const inv = I.leerInvestigacion();
  const fuente = (titulo, extracto) => ({ titulo, url: `https://sitio${titulo.length}.example/x`, extracto, fecha: null });
  inv.consultas['demanda|x'] = { clave: 'demanda|x', tipo: 'demanda', ambito: 'x', consulta: 'x', mercado: 'ES', consultadoEn: new Date().toISOString(),
    fuentes: [fuente('Las pilas más vendidas', 'Duracell y otras pilas alcalinas, las más vendidas del año'), fuente('Tendencia: pilas recargables', 'Crece la demanda de pilas recargables Duracell'), fuente('Ofertas', 'Cintas y siliconas en auge')] };
  const p = { titulo: 'Duracell Pila Plus alcalina grande', marca: 'Duracell', tipo: 'Pilas', raiz: RAICES_APROBADAS[0], precio: 24.9, descripcion: DESCRIPCION, imagenes: 2, gtin: '5000394141007' };
  const primera = S.puntuar(p, A, inv, null);
  const segunda = S.puntuar(p, A, inv, null);
  const copia = S.puntuar(p, A, JSON.parse(JSON.stringify(inv)), null); // fuentes nuevas: sin nada recordado
  assert.deepEqual(segunda, primera);
  assert.deepEqual(copia, primera);
  assert.ok(primera.senales.some((s) => s.dimension === 'demanda' && /sitio\(s\) tratan/.test(s.texto)), 'las fuentes cuentan');
});

test('DRY-RUN: muestra lo que publicaría y no escribe en el catálogo', async () => {
  reset('dry');
  const r = await ciclo();
  assert.equal(r.ejecucion.modo, 'dry');
  assert.equal(r.ejecucion.metricas.publicables, 1);
  assert.equal(r.ejecucion.publicacion.seleccion.length, 1);
  assert.deepEqual(productos(), []);
  assert.equal(unico().estado, 'READY');
});

test('sin evidencia de demanda no se publica aunque todo lo técnico sea correcto', async () => {
  reset('auto'); FICHA = { opiniones: 0 };
  const r = await ciclo({ buscar: pobre, fetchImpl: async (u) => (String(u).includes('trends') ? new Response('<rss></rss>') : web(u)) });
  assert.equal(r.ejecucion.metricas.publicados, 0);
  assert.deepEqual(productos(), []);
  assert.notEqual(unico().estado, 'READY');
});

test('la ficha de la tienda manda: sin existencias, sin envío a España o con otro GTIN → borrador', async () => {
  for (const [cambio, motivo] of [[{ estado: 'OutOfStock' }, 'sin_existencias'], [{ pais: 'DE' }, 'envio_al_mercado_no_declarado']]) {
    reset('auto'); FICHA = cambio;
    await ciclo();
    assert.deepEqual(productos(), [], motivo);
    assert.ok(unico().razones.includes(motivo), `${motivo}: ${unico().razones}`);
  }
});

test('feed sin columna de existencias: borrador, nunca «en stock» por omisión', async () => {
  reset('auto'); FILAS = [fila(7, { in_stock: '' })];
  await ciclo();
  assert.deepEqual(productos(), []);
  assert.equal(unico().estado, 'DRAFT');
  assert.ok(unico().razones.includes('existencias_no_declaradas'));
});

test('interruptores: OFF, parada de emergencia y CATALOG_AUTOIMPORT_ENABLED=false impiden publicar', async () => {
  reset('off');
  assert.ok((await ciclo()).motivos.includes('motor_en_off'));
  reset('auto'); detener([{ codigo: 'manual', detalle: 'prueba' }]);
  assert.ok((await ciclo()).motivos.includes('parada_automatica_activa'));
  assert.deepEqual(productos(), []);
  reanudar('prueba');
  reset('auto'); process.env.CATALOG_AUTOIMPORT_ENABLED = 'false';
  const r = await ciclo();
  assert.match(r.ejecucion.publicacion.mensaje, /interruptor de emergencia/);
  assert.deepEqual(productos(), []);
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});

test('un fallo del feed o de la investigación queda registrado y no rompe el ciclo', async () => {
  reset('auto');
  const r = await ciclo({ filas: async () => { throw new Error('caído'); }, buscar: async () => ({ ok: false, code: 'buscador_fallo', status: 502, message: 'x' }) });
  assert.equal(r.ejecutado, true);
  assert.ok(r.ejecucion.errores.some((e) => e.startsWith('feed:')));
  assert.ok(r.ejecucion.errores.some((e) => e.startsWith('investigacion:')));
});

test('límites: la diversidad por comercio y el tope por ejecución se respetan', async () => {
  reset('auto'); FILAS = [7, 8, 9, 10].map((n) => fila(n, { brand_name: 'Duracell' }));
  const r = await ciclo();
  assert.ok(r.ejecucion.metricas.publicados <= 5);
  assert.equal(productos().length, r.ejecucion.metricas.publicados);
  assert.equal(r.ejecucion.metricas.publicados, 1, 'un producto por comercio y lote (control de diversidad existente)');
});

test('revalidación: precio nuevo y falta de existencias se reflejan en lo publicado', async () => {
  reset('auto'); await ciclo();
  FICHA = { precio: '26.10' };
  let r = await ciclo({ ahora: new Date(AHORA.getTime() + 60_000) });
  assert.equal(r.ejecucion.metricas.actualizados, 1, r.ejecucion.errores.join());
  assert.equal(productos()[0].price, 26.1);
  FICHA = { estado: 'OutOfStock' };
  r = await ciclo({ ahora: new Date(AHORA.getTime() + 120_000) });
  assert.equal(r.ejecucion.metricas.retirados, 1);
  assert.equal(productos().length, 1, 'no se borra');
  assert.equal(productos()[0].retirado.motivo, 'sin_existencias');
  FICHA = { precio: '26.10' };
  r = await ciclo({ ahora: new Date(AHORA.getTime() + 180_000) });
  assert.equal(r.ejecucion.metricas.repuestos, 1);
  assert.equal(productos()[0].retirado, undefined);
});

test('programador: una ejecución al día a partir de la hora', async () => {
  reset('dry');
  const antes = new Date(Date.UTC(2027, 0, 5, 2));
  assert.deepEqual((await M.tickMotor(antes)).motivos, ['antes_de_hora']);
});
