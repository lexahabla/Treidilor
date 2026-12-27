// CATALOGO-UNIFICADO-03 · F4/F6/F7: clases A/B/C/D, selección para abrir subcategorías y bandeja de verificación. Datos AISLADOS, sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie, apiRequest } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-triaje-');
const AHORA = new Date();
const lib = (f) => import(`../../src/lib/abastecimiento/${f}`);
const { construirCandidatos } = await lib('candidatos.ts');
const { clasificarProducto } = await import('../../src/lib/taxonomia/clasificar.ts');
const { politicaPorDefecto, evaluarCandidato, motivosPublicacion } = await lib('politica.ts');
const T = await lib('triaje.ts');
const { seleccionarParaCobertura } = await lib('seleccionCobertura.ts');
const M = await lib('memoria.ts');
const V = await lib('verificacion.ts');
const B = await lib('bandeja.ts');
const { calcularCandidatos } = await lib('lotes.ts');
const ruta = await import('../../src/pages/api/admin/abastecimiento/verificar-candidato.ts');

const politica = politicaPorDefecto();
const DESCRIPCION = 'Consola portátil retro con pantalla de cuatro pulgadas, batería recargable y mandos integrados para jugar a títulos clásicos.';
const producto = (n, title, price = 39.9, over = {}) => ({
  network: 'aliexpress', externalId: `10050090000${String(n).padStart(5, '0')}`, affiliateUrl: `https://s.click.aliexpress.com/e/_${n}`, title, price, currency: 'EUR',
  mainImage: `https://ae01.alicdn.com/kf/foto${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`, merchantId: `t${n}`, category: 'Consolas', syncedAt: AHORA.toISOString(), mercado: 'ES', availability: 'unknown', inStock: true, sales: 100 * n, ...over,
});
const clave = (n) => `aliexpress:10050090000${String(n).padStart(5, '0')}:ES`;
const deCache = (productos, opts = {}) => construirCandidatos(productos, [], { clasificar: (x) => clasificarProducto(x), ...opts }).candidatos;
const uno = (over = {}, titulo = 'Consola de videojuegos retro portátil 4 pulgadas') => deCache([producto(1, titulo, 39.9, over)])[0];
const verificacion = (over = {}) => ({ varianteId: '1', varianteNombre: 'Negra', precio: 39.9, moneda: 'EUR', disponibilidad: 'in_stock', descripcion: DESCRIPCION, fuente: 'revision_manual:admin:x', verificadoEn: AHORA.toISOString(), condicion: 'nuevo', ...over });
const triar = (c, dup = null) => T.triar(c, politica, AHORA, dup);
const req = (t, id) => t.requisitos.find((r) => r.id === id).estado;

test('D: un candidato sin dudas al que sólo le falta la comprobación externa; lo desconocido se dice, no se supone', () => {
  const t = triar(uno());
  assert.equal(t.clase, 'pendiente_actualizacion');
  assert.deepEqual(t.motivos, ['sin_verificacion_comercial']);
  for (const id of ['variante', 'disponibilidad', 'descripcion', 'condicion', 'marca', 'modelo', 'gtin']) assert.equal(req(t, id), 'sin_dato', id);
  for (const id of ['identidad', 'vendedor', 'enlace', 'precio', 'moneda', 'envio', 'categoria', 'duplicado', 'retirado', 'antiguedad']) assert.equal(req(t, id), 'probado', id);
  assert.equal(T.soloFaltaVerificar(t), true);
});

test('tener una descripción en la fuente no prueba identidad ni existencias', () => {
  const t = triar(uno({ description: DESCRIPCION }));
  assert.equal(req(t, 'descripcion'), 'sin_dato'); assert.equal(req(t, 'disponibilidad'), 'sin_dato'); assert.equal(t.clase, 'pendiente_actualizacion');
});

test('A equivale a admisible con la puerta de publicación superada', () => {
  const c = { ...uno(), verificacion: verificacion() };
  assert.equal(triar(c).clase, 'verificado');
  assert.equal(evaluarCandidato(politica, c, AHORA).admitido, true); assert.deepEqual(motivosPublicacion(politica, c, AHORA), []);
  assert.ok(triar(c).requisitos.filter((r) => r.obligatorio).every((r) => r.estado === 'probado'));
});

test('verificación caducada o precio cambiado vuelven a D; agotado comprobado es C', () => {
  const con = (over) => triar({ ...uno(), verificacion: verificacion(over) });
  const hace3 = new Date(AHORA.getTime() - 3 * 86_400_000).toISOString();
  assert.equal(con({ verificadoEn: hace3 }).clase, 'pendiente_actualizacion'); assert.equal(req(con({ verificadoEn: hace3 }), 'disponibilidad'), 'caducado');
  assert.equal(con({ precio: 35 }).clase, 'pendiente_actualizacion');
  assert.deepEqual([con({ disponibilidad: 'out_of_stock' }).clase, con({ disponibilidad: 'out_of_stock' }).motivos], ['rechazado', ['agotado_comprobado']]);
  assert.equal(con({ disponibilidad: 'out_of_stock', verificadoEn: hace3 }).clase, 'pendiente_actualizacion', 'un agotado antiguo hay que volver a mirarlo');
});

test('B: ambigüedades que decide una persona', () => {
  assert.equal(triar(uno({}, 'Consola retro portátil 1/2/4 piezas')).clase, 'revision_humana');
  assert.equal(triar(uno({ price: 9.5, category: 'Electrodomésticos' }, 'Rejilla para freidora de aire A20M, cesta doble')).clase, 'revision_humana');
  const dup = triar(uno(), 'ficha-7');
  assert.deepEqual([dup.clase, dup.motivos, T.soloFaltaVerificar(dup)], ['revision_humana', ['posible_duplicado_de_una_ficha'], false]);
  assert.equal(triar({ ...uno(), verificacion: verificacion({ descartaDuplicado: true }) }, 'ficha-7').clase, 'verificado');
  assert.equal(triar({ ...uno(), verificacion: verificacion() }, 'ficha-7').clase, 'revision_humana', 'verificar sin descartar el parecido no basta');
});

test('C: incumplimiento demostrado; D: dato antiguo o envío sin comprobar', () => {
  assert.equal(triar(uno({ price: 2 })).clase, 'rechazado');
  assert.equal(triar(uno({ inStock: false })).clase, 'rechazado');
  assert.equal(triar(uno({ syncedAt: new Date(AHORA.getTime() - 60 * 86_400_000).toISOString() })).clase, 'pendiente_actualizacion');
  assert.equal(triar({ ...uno(), estado: 'publicado' }).clase, null);
});

test('mismo producto: por foto, por GTIN y por título casi idéntico en el mismo ámbito; la foto genérica de eBay no une', () => {
  const g = T.agruparMismoProducto([
    { id: 'a', titulo: 'uno', imagen: 'https://x.com/kf/S1.jpg_640x640.jpg' }, { id: 'b', titulo: 'otra cosa', imagen: 'https://y.com/kf/S1.jpg' },
    { id: 'c', titulo: 'x', gtin: '123' }, { id: 'd', titulo: 'y', gtin: '123' },
    { id: 'e', titulo: 'Lámpara de mesa plegable con batería recargable', ambito: 's' }, { id: 'f', titulo: 'Lámpara de mesa plegable con batería recargable USB', ambito: 's' }, { id: 'g', titulo: 'Lámpara de mesa plegable con batería recargable', ambito: 'otro' },
    { id: 'h', titulo: 'p', imagen: 'https://i.ebayimg.com/images/g/AAA/s-l500.jpg' }, { id: 'i', titulo: 'q', imagen: 'https://i.ebayimg.com/images/g/BBB/s-l500.jpg' },
  ]);
  assert.equal(g.get('a'), g.get('b')); assert.equal(g.get('c'), g.get('d')); assert.equal(g.get('e'), g.get('f'));
  assert.notEqual(g.get('e'), g.get('g')); assert.notEqual(g.get('h'), g.get('i'));
});

test('posibles duplicados: avisa de la ficha activa parecida y no de una retirada', () => {
  const c = uno(); const ficha = (over) => ({ id: 'f1', title: c.titulo, image: 'https://otra.com/z.jpg', ...over });
  assert.equal(T.posiblesDuplicados([c], [ficha()]).get(c.clave), 'f1');
  assert.equal(T.posiblesDuplicados([c], [ficha({ retirado: true })]).size, 0);
  assert.equal(T.posiblesDuplicados([c], [ficha({ title: 'Silla de oficina ergonómica' })]).size, 0);
});

const SUB = 'electronica-tecnologia--consolas-y-videojuegos', OTRA = 'deportes-outdoor--camping';
const cand = (n, sub, comercio, over = {}) => ({ ...uno(), clave: clave(n), titulo: `Producto ${n}`, comercio, clasificacion: { categoriaId: sub.split('--')[0], subcategoriaId: sub, familiaId: null, confianza: 'segura', motivo: 'x' }, ...over });
const fila = (id, over = {}) => ({ id, nombre: id, existe: true, visible: false, validos: 0, vendedores: 0, nombresVendedores: [], ...over });
const seleccionar = (filas, candidatos, over = {}) => seleccionarParaCobertura({ filas, candidatos, apto: () => true, grupo: new Map(), senales: new Map(), ...over });

test('selección: sólo lo que falta para 3 productos de 2 vendedores, primero lo que está más cerca', () => {
  const r = seleccionar([fila(SUB), fila(OTRA, { validos: 2, vendedores: 1, nombresVendedores: ['a'] })], [cand(1, SUB, 'A'), cand(2, SUB, 'A'), cand(3, SUB, 'B'), cand(4, OTRA, 'A'), cand(5, OTRA, 'C')], { suplentes: 0 });
  assert.equal(r.abre, 2); assert.equal(r.necesarios, 4);
  assert.deepEqual([r.elegidos[0].subcategoriaId, r.elegidos[0].clave], [OTRA, clave(5)], 'la otra tienda: la A ya vende ahí');
});

test('selección: un solo vendedor, copias del mismo producto o subcategoría ya visible o inexistente no abren nada', () => {
  assert.equal(seleccionar([fila(SUB)], [1, 2, 3].map((n) => cand(n, SUB, 'A'))).abre, 0);
  const copia = new Map([[clave(1), 'g'], [clave(2), 'g'], [clave(3), clave(3)]]);
  assert.equal(seleccionar([fila(SUB)], [cand(1, SUB, 'A'), cand(2, SUB, 'B'), cand(3, SUB, 'C')], { grupo: copia }).abre, 0);
  const tres = [cand(1, SUB, 'A'), cand(2, SUB, 'B'), cand(3, SUB, 'C')];
  assert.equal(seleccionar([fila(SUB, { visible: true })], tres).aperturas.length, 0); assert.equal(seleccionar([fila(SUB, { existe: false })], tres).aperturas.length, 0);
  assert.equal(seleccionar([fila(SUB)], tres, { apto: (c) => c.clave !== clave(3) }).abre, 0);
});

/* ───────── bandeja y decisiones ───────── */
const CONSOLAS = [1, 2, 3, 4].map((n) => producto(n, ['Consola de videojuegos retro portátil 4 pulgadas', 'Consola de videojuegos para televisor con dos mandos', 'Consola de videojuegos plegable con pantalla doble', 'Consola de videojuegos de sobremesa compacta'][n - 1]));
const RECAMBIO = producto(9, 'Rejilla para freidora de aire A20M, cesta doble', 9.5, { category: 'Electrodomésticos' });
async function ronda() {
  const { candidatos } = await calcularCandidatos({ clasificar: (x) => clasificarProducto(x), ahora: AHORA });
  fs.writeFileSync(path.join(dir, 'abastecimiento-candidatos.json'), JSON.stringify({ generadoEn: AHORA.toISOString(), candidatos }));
  return candidatos;
}
fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: AHORA.toISOString(), products: [...CONSOLAS, RECAMBIO] }));
fs.writeFileSync(path.join(dir, 'products.json'), '[]');
const raicesWeb = [['electronica-tecnologia', 'Electrónica'], ['electrodomesticos', 'Electrodomésticos']];
fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify([...raicesWeb.map(([id, name]) => ({ id, slug: id, name, parentId: null })),
  { id: SUB, slug: SUB, name: 'Consolas y videojuegos', parentId: 'electronica-tecnologia' }, { id: 'electrodomesticos--freidoras-de-aire', slug: 'electrodomesticos--freidoras-de-aire', name: 'Freidoras de aire', parentId: 'electrodomesticos' }]));
await ronda();
const ver = (q = '') => B.bandeja({ filas: [fila(SUB)], filtros: B.leerFiltros(new URLSearchParams(q)), politica, ahora: AHORA });

test('bandeja: empieza por el lote prioritario y filtra por clase, motivo, subcategoría y texto', () => {
  const v = ver();
  assert.equal(v.filtros.vista, 'prioritarios'); assert.equal(v.apertura.abre, 1); assert.equal(v.apertura.necesarios, 3);
  assert.deepEqual(v.filas.map((f) => f.puesto), [1, 2, 3, 4]); assert.equal(v.filas[3].suplente, true);
  assert.deepEqual(ver('vclase=revision_humana').filas.map((f) => f.clave), [clave(9)]);
  assert.deepEqual(ver('vmotivo=clasificacion_dudosa').filas.map((f) => f.clave), [clave(9)]);
  assert.equal(ver(`vsub=${SUB}`).coincidencias, 4); assert.equal(ver('vtexto=tienda%202').coincidencias, 1);
  assert.equal(ver('vclase=<script>').filtros.clase, ''); assert.equal(ver('vvista=todos&vpag=999').filtros.pagina, 1);
});

test('rechazar en lote: exige motivo, se ve al momento, no se puede verificar, sobrevive a la ronda y se puede deshacer', async () => {
  assert.equal(B.decidirEnLote({ accion: 'rechazar', claves: [clave(1)] }, 'admin:x').ok, false);
  const r = B.decidirEnLote({ accion: 'rechazar', claves: [clave(1), clave(2), 'aliexpress:404:ES'], motivo: 'Calidad insuficiente' }, 'admin:x');
  assert.deepEqual([r.aplicados.length, r.fallos.length], [2, 1]);
  const f = ver('vclase=rechazado').filas.find((x) => x.clave === clave(1));
  assert.deepEqual([f.rechazo.motivo, f.rechazo.actor, f.verificable], ['Calidad insuficiente', 'admin:x', false]);
  assert.equal(V.verificarCandidato({ clave: clave(1), varianteNombre: 'x', precio: 39.9, disponibilidad: 'in_stock', descripcion: DESCRIPCION, confirmo: true, nuevo: true }, 'admin:x', AHORA, politica).ok, false);
  assert.ok((await ronda()).find((c) => c.clave === clave(1)).motivos.includes('rechazado_por_el_administrador'));
  assert.equal(B.decidirEnLote({ accion: 'restaurar', claves: [clave(1), clave(2)] }, 'admin:x').aplicados.length, 2);
  assert.equal((await ronda()).find((c) => c.clave === clave(1)).estado, 'valido');
});

test('corregir la subcategoría: sólo a una existente, sin tocar la taxonomía, se mantiene en la ronda y se puede quitar', async () => {
  const antes = fs.readFileSync(path.join(dir, 'categories.json'), 'utf8');
  assert.equal(B.decidirEnLote({ accion: 'corregir', claves: [clave(9)], subcategoriaId: 'inventada--sub' }, 'admin:x').ok, false);
  assert.equal(B.decidirEnLote({ accion: 'corregir', claves: [clave(9)], subcategoriaId: OTRA }, 'admin:x').ok, false, 'del árbol, pero no existe en administración');
  assert.equal(B.decidirEnLote({ accion: 'corregir', claves: [clave(9)], subcategoriaId: SUB }, 'admin:x').ok, true);
  assert.equal(ver(`vsub=${SUB}`).coincidencias, 5);
  const c = (await ronda()).find((x) => x.clave === clave(9));
  assert.deepEqual([c.clasificacion.subcategoriaId, c.clasificacion.confianza], [SUB, 'segura']); assert.match(c.clasificacion.motivo, /^correccion_manual:admin:x; el clasificador decía electrodomesticos--/);
  assert.equal(B.decidirEnLote({ accion: 'quitar_correccion', claves: [clave(9)] }, 'admin:x').ok, true);
  assert.notEqual((await ronda()).find((x) => x.clave === clave(9)).clasificacion.subcategoriaId, SUB);
  assert.equal(fs.readFileSync(path.join(dir, 'categories.json'), 'utf8'), antes);
});

test('una corrección no rescata un tema excluido de la tienda', async () => {
  const { conCorreccion } = await lib('candidatos.ts');
  const fuera = { categoriaId: null, subcategoriaId: null, familiaId: null, confianza: 'sin_clasificar', motivo: 'fuera_de_taxonomia:armas' };
  assert.equal(conCorreccion({ subcategoriaId: SUB, anterior: null, motivo: '', actor: 'x', en: '' }, fuera), fuera);
});

test('verificar guarda lo escrito para la próxima vez y exige descartar el parecido con una ficha', () => {
  const entrada = { clave: clave(3), varianteNombre: 'Azul', sku: 'AZ-1', precio: 39.9, disponibilidad: 'in_stock', descripcion: DESCRIPCION, confirmo: true, nuevo: true };
  fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify([{ id: 'ya', title: CONSOLAS[2].title, image: 'https://otra.com/1.jpg', price: 5 }]));
  const sin = V.verificarCandidato(entrada, 'admin:x', AHORA, politica);
  assert.equal(sin.ok, false); assert.match(sin.mensaje, /Se parece a la ficha publicada/);
  assert.equal(V.verificarCandidato({ ...entrada, noEsDuplicado: true }, 'admin:x', AHORA, politica).publicable, true);
  const f = ver('vclase=verificado').filas[0];
  assert.deepEqual([f.clave, f.anterior.varianteNombre, f.anterior.sku, f.anterior.descripcion], [clave(3), 'Azul', 'AZ-1', DESCRIPCION]);
  assert.equal(V.anularVerificacion(clave(3), 'admin:x').ok, true);
  assert.equal(V.verificacionesAnteriores()[clave(3)].varianteNombre, 'Azul', 'quitarla no borra lo escrito');
  assert.ok(V.historialVerificacion(1000).some((h) => h.accion === 'rechazar') && V.historialVerificacion(1000).some((h) => h.accion === 'corregir'));
});

test('API de lotes: sólo una persona con sesión y desde el propio sitio; límite de 50', async () => {
  const pedir = async (cuerpo, opciones) => ruta.POST({ request: apiRequest('/api/admin/abastecimiento/verificar-candidato', { body: cuerpo, ...opciones }) });
  const cuerpo = { accion: 'rechazar', claves: [clave(4)], motivo: 'Calidad insuficiente' };
  assert.equal((await pedir(cuerpo, { token: true })).status, 401); assert.equal(M.leerRechazados()[clave(4)], undefined);
  const cookie = await adminCookie();
  assert.equal((await pedir({ ...cuerpo, claves: Array.from({ length: 51 }, (_, i) => clave(i)) }, { cookie })).status, 422);
  assert.equal((await pedir({ ...cuerpo, claves: 'x' }, { cookie })).status, 422);
  assert.equal((await pedir(cuerpo, { cookie })).status, 200); assert.ok(M.leerRechazados()[clave(4)]);
  assert.equal((await pedir({ accion: 'borrar_todo' }, { cookie })).status, 400);
});
