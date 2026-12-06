// Fuentes nuevas (isinwheel, Cosori, Electrodepot, ieGeek): preparadas pero INACTIVAS hasta la adhesión y el permiso de contenido;
// clasificación de isinwheel por título; Mibro en español sigue sin existir en el código. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-fuentes-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
let llamadas = 0;
const restaurar = mockFetch(async () => { llamadas++; throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const P = await lib('abastecimiento/politica.ts');
const M = await lib('comercio/motor.ts');
const Au = await lib('comercio/autorizaciones.ts');
const Fe = await lib('comercio/feeds.ts');
const { ANUNCIANTES, anunciantePorId, clasificarPorTitulo } = await lib('comercio/anunciantes.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const ISIN = anunciantePorId('59763'), COSORI = anunciantePorId('125148'), ELECTRO = anunciantePorId('33871'), IEGEEK = anunciantePorId('129593'), MIBRO = anunciantePorId('131533');
const pol = (autorizaciones) => P.validarPolitica({ comercio: { modo: 'auto', ...(autorizaciones ? { autorizaciones } : {}) } });
const permiso = (referencia = 'Condiciones del feed aceptadas por escrito el 10/12/2026') => ({ en: '2026-12-10T09:00:00Z', referencia });

test('isinwheel: patinetes y bicicletas eléctricas de adulto van a Motor y movilidad; accesorios, recambios, servicios, packs e infantil, no', () => {
  const ok = ['isinwheel® S9Pro Patinete eléctrico 350W', 'isinwheel® M2 Patinete Eléctrico Todoterreno 800W', 'iX7 Pro Doble Motor 1000W Patinete Eléctrico Off-Road Certificado DGT', 'isinwheel U4 Bicicleta eléctrica plegable', 'isinwheel UCity Bicicleta eléctrica urbana'];
  for (const t of ok) { const r = clasificarPorTitulo(ISIN, t); assert.equal(r.raiz, 'motor-movilidad', t); assert.match(r.tipo, /Patinetes eléctricos|Bicicletas eléctricas/, t); }
  const no = { 'Servicio de Garantía Extendida': 'no_es_el_producto_principal', 'Reemplazo de batería de 15Ah patinete eléctrico todoterreno': 'no_es_el_producto_principal', 'Asiento ajustable isinwheel del Patinete Electrico GT2': 'no_es_el_producto_principal', 'Patinete Eléctrico R3 Con Casco Y Candado': 'no_es_el_producto_principal', 'Dos Patinetes Eléctricos Vienen Con Candados Y Descuentos': 'no_es_el_producto_principal', 'isinwheel GT2 Conjunto de patinete eléctrico homologado': 'no_es_el_producto_principal', 'Motor de scooter GT2': 'no_es_el_producto_principal', 'Ruedas con motor de 48 V, piezas de reparación para scooter': 'no_es_el_producto_principal', 'Batería para bicicleta eléctrica U2, 13 Ah': 'no_es_el_producto_principal', 'isinwheel Casco de Patinete Eléctrico o bicicleta+ Asiento ajustable': 'no_es_el_producto_principal', 'Mini Patinete Eléctrico Infantil 2 En 1': 'no_es_el_producto_principal', 'isinwheel S4 Patinete eléctrico para niños 200W': 'no_es_el_producto_principal', 'isinwheel A12 Motocicleta todoterreno eléctrica para niños': 'no_es_el_producto_principal', 'IX6 Motor 1000W (después de revisión)': 'no_es_el_producto_principal', 'Venta en conjunto de Isinwheel Comprar juntos más ventajoso': 'no_es_el_producto_principal' };
  for (const [t, motivo] of Object.entries(no)) { const r = clasificarPorTitulo(ISIN, t); assert.deepEqual([r.raiz, r.motivo], [null, motivo], t); }
  assert.equal(clasificarPorTitulo(ISIN, 'Potente bicicleta Fat Bike M60: neumáticos todoterreno').raiz, null, 'ciclismo no es movilidad eléctrica urbana');
  assert.equal(clasificarPorTitulo(MIBRO, 'Mibro GS Explorer S').motivo, 'sin_regla_de_clasificacion');
});

const fila = (extra = {}) => ({ merchant_id: '59763', aw_product_id: '46500000001', merchant_product_id: '5001', mpn: 'S9MAX', ean: '6938606789019', brand_name: 'isinwheel', product_name: 'isinwheel® S9Max Patinete eléctrico 500W', merchant_category: 'Fitness Equipment', category_name: 'Fitness Equipment', search_price: '319.99', currency: 'EUR', in_stock: '1', description: 'Patinete eléctrico plegable de 500 W con autonomía de 40 km, frenos de disco y ruedas neumáticas de 10 pulgadas para el uso diario en ciudad.', merchant_deep_link: 'https://isinwheel.es/products/s9max', aw_deep_link: 'https://www.awin1.com/pclick.php?p=1&a=2&m=59763', merchant_image_url: 'https://isinwheel.es/a.jpg', large_image: 'https://isinwheel.es/b.jpg', aw_image_url: 'https://x/c.jpg', ...extra });

test('«Fitness Equipment» no es una categoría: la clasificación sale del título y el motivo queda dicho', () => {
  const o = M.ofertaDeFila(fila());
  assert.equal(o.raiz, 'motor-movilidad'); assert.equal(o.tipo, 'Patinetes eléctricos'); assert.equal(o.clasificacion, 'clasificado_por_titulo');
  assert.deepEqual(M.motivosDeOferta(o), []);
  const accesorio = M.ofertaDeFila(fila({ product_name: 'Servicio de Garantía Extendida', ean: '' }));
  assert.equal(accesorio.raiz, null);
  assert.ok(M.motivosDeOferta(accesorio).includes('no_es_el_producto_principal'));
  assert.ok(!M.motivosDeOferta(accesorio).includes('categoria_sin_destino'));
  const nuevo = M.ofertaDeFila(fila({ product_name: 'Cosa rara sin tipo claro', merchant_category: 'Fitness Equipment' }));
  assert.ok(M.motivosDeOferta(nuevo).includes('clasificacion_no_concluyente'));
});

test('las afirmaciones de homologación o certificación DGT/VPM no se pueden verificar: bloquean la publicación automática', () => {
  assert.ok(M.motivosDeOferta(M.ofertaDeFila(fila({ product_name: 'isinwheel® GT2 Patinete Eléctrico Certificado VPM/DGT' }))).includes('afirmacion_regulatoria_sin_verificar'));
  assert.ok(M.motivosDeOferta(M.ofertaDeFila(fila({ description: `${fila().description} Modelo homologado para circular por vías urbanas.` }))).includes('afirmacion_regulatoria_sin_verificar'));
  assert.ok(!M.motivosDeOferta(M.ofertaDeFila(fila())).includes('afirmacion_regulatoria_sin_verificar'));
});

test('isinwheel, Cosori, Electrodepot e ieGeek están preparados pero inactivos por defecto', () => {
  const { politica } = pol();
  assert.deepEqual(Au.anunciantesActivos(politica).map((a) => a.id), ['63006', '131533']);
  for (const a of [ISIN, COSORI, ELECTRO, IEGEEK]) { assert.equal(a.requiereAutorizacion, true, a.nombre); assert.equal(Au.anuncianteActivo(a, politica), false); assert.ok(a.evidencias.length >= 2 && a.evidencias.every((e) => /^https:\/\//.test(e.url) && e.consultado)); assert.ok(a.comisionEstandar > 0); }
  assert.equal(ELECTRO.envioDeclarado, undefined, 'la cobertura de envío de Electrodepot no está declarada');
});

test('activarlos exige adhesión aprobada y permiso de contenido con su referencia; un registro defectuoso no activa nada', () => {
  const activo = (x) => Au.anuncianteActivo(ISIN, pol([{ anunciante: '59763', ...x }]).politica);
  assert.equal(activo({ adhesion: '2026-12-12T00:00:00Z' }), false);
  assert.equal(activo({ contenido: permiso() }), false);
  assert.equal(activo({ adhesion: '2026-12-12T00:00:00Z', contenido: permiso() }), true);
  for (const malo of [[{ anunciante: '59763', adhesion: 'ayer', contenido: permiso() }], [{ anunciante: '59763', adhesion: '2026-12-12', contenido: { en: '2026-12-12', referencia: 'ok' } }], [{ anunciante: 'isinwheel' }], 'sí']) {
    const r = pol(malo); assert.ok(r.errores.length, JSON.stringify(malo)); assert.equal(Au.anuncianteActivo(ISIN, r.politica), false);
  }
  const cosori = pol([{ anunciante: '125148', adhesion: '2026-12-12T00:00:00Z', contenido: permiso(), feedId: '123456' }]).politica;
  assert.equal(Au.anunciantesActivos(cosori).find((a) => a.id === '125148').feedId, '123456');
  assert.equal(COSORI.feedId, '', 'el valor del código no cambia');
  assert.equal(Au.contenidoAutorizado(ISIN, pol([{ anunciante: '59763', adhesion: '2026-12-12T00:00:00Z', contenido: permiso() }]).politica), true);
  assert.equal(Au.contenidoAutorizado(MIBRO, pol([{ anunciante: '131533', adhesion: '2026-12-12T00:00:00Z', contenido: permiso() }]).politica), false);
});

test('sin feed declarado el anunciante activo no descarga nada y lo dice; los inactivos no se tocan', async () => {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  llamadas = 0;
  const activos = Au.anunciantesActivos(pol([{ anunciante: '125148', adhesion: '2026-12-12T00:00:00Z', contenido: permiso() }]).politica).filter((a) => a.id === '125148');
  const r = await Fe.filasDeAnunciantes({ ahora: new Date(), anunciantes: activos, urlBase: 'https://productdata.awin.com/datafeed/download/apikey/clave/language/es/fid/1/format/csv/' });
  assert.deepEqual([r.filas.length, r.descargas, llamadas], [0, 0, 0]);
  assert.match(r.avisos[0], /sin feed declarado/);
});

test('un ciclo ignora las ofertas de anunciantes inactivos aunque lleguen en el feed', async () => {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'dry' } }));
  const r = await M.ejecutarCiclo({ ahora: new Date('2026-12-06T04:00:00Z'), simular: true, filas: async () => [fila()], fetchImpl: async () => new Response('', { status: 404 }), buscar: async () => ({ ok: true, results: [] }), pausaMs: 0 });
  assert.equal(r.ejecutado, true, r.mensaje);
  assert.equal(r.ejecucion.metricas.descubiertos, 0, 'ninguna oferta de isinwheel entra');
  assert.deepEqual(Object.keys(M.leerProductosComerciales()), []);
});

test('Mibro en español sigue sin existir: ni lectura de /es/ ni permiso de «contenido localizado» en el código', () => {
  const lee = (r) => fs.readFileSync(path.resolve(import.meta.dirname, '../../src/lib', r), 'utf8');
  for (const r of ['comercio/fichaComercio.ts', 'comercio/autorizaciones.ts', 'comercio/anunciantes.ts', 'comercio/motor.ts', 'abastecimiento/politica.ts']) assert.doesNotMatch(lee(r), /fichaLocalizada|contenidoLocalizado|descripcionLocalizada/, r);
  assert.equal(MIBRO.fichaLocalizada, undefined);
  assert.equal(fs.existsSync(path.resolve(import.meta.dirname, '../../src/lib/comercio/traduccion.ts')), false, 'la traducción local no está en esta rama desplegable');
});
