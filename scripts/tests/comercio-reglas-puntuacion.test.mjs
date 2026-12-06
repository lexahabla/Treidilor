// Reglas de puntuación p2: tope a las estimaciones, comisión estándar, confianza, trazabilidad y casos Mibro GS Explorer S / GS Pro2.
// Las evidencias reproducen la estructura de las reales (opiniones, sitios, extractos); los totales se CALCULAN, no se dan por supuestos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-reglas-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const S = await lib('comercio/puntuacion.ts');
const I = await lib('comercio/investigacion.ts');
const M = await lib('comercio/motor.ts');
const { anunciantePorId, ANUNCIANTES } = await lib('comercio/anunciantes.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const A = anunciantePorId('131533');
const TIPO = 'Relojes inteligentes';
const ahora = new Date().toISOString();
const fuente = (d, titulo, extracto) => ({ titulo, extracto, url: `https://${d}.example/p`, fecha: null });
const EXPLORER_S = { titulo: 'Mibro GS Explorer S - Black', marca: 'Mibro', tipo: TIPO, raiz: 'electronica-tecnologia', precio: 139.99, descripcion: 'x'.repeat(695), imagenes: 3, gtin: '6976367680756' };
const PRO2 = { titulo: 'Mibro GS Pro2 - Dark Gray', marca: 'Mibro', tipo: TIPO, raiz: 'electronica-tecnologia', precio: 89.99, descripcion: 'x'.repeat(915), imagenes: 3, gtin: '6976367681111' };
const ficha = (p, opiniones) => ({ url: 'https://www.mibrofit.com/x', nombre: p.titulo, gtin: p.gtin, sku: 'x', marca: 'Mibro', precio: p.precio, moneda: 'EUR', disponibilidad: 'in_stock', enviaA: [], costeEnvio: null, imagenes: 3, valoracion: 4.6, opiniones, devolucionDias: null, consultadoEn: ahora });

/** Demanda y tendencia como las de producción: 3+ sitios del tipo, 1 de la marca y 2 que hablan de tendencia. */
function investigacion(p, competencia = {}) {
  const inv = I.investigacionVacia();
  inv.consultas.d = { clave: `demanda|tipo|${TIPO}`, tipo: 'demanda', ambito: TIPO, fuentes: ['a', 'b', 'c'].map((d, i) => fuente(d, 'Los relojes inteligentes más vendidos', i === 0 ? 'relojes inteligentes populares: Mibro' : 'relojes inteligentes populares')), consultadoEn: ahora };
  inv.consultas.t = { clave: `tendencia|tipo|${TIPO}`, tipo: 'tendencia', ambito: TIPO, fuentes: ['d', 'e'].map((d) => fuente(d, 'Relojes inteligentes en tendencia', 'tendencia y novedad en relojes inteligentes')), consultadoEn: ahora };
  const k = `competencia|${p.gtin}`;
  inv.consultas[k] = { clave: k, tipo: 'competencia', ambito: 'x', fuentes: (competencia.extractos ?? []).map(([d, precio]) => fuente(d, p.titulo.split(' - ')[0], `por ${precio.toFixed(2).replace('.', ',')} €`)), consultadoEn: ahora,
    precios: (competencia.directas ?? []).map(([d, precio]) => ({ url: `https://${d}.example/p`, dominio: `${d}.example`, precio, nombre: p.titulo.split(' - ')[0], identidad: 'gtin', consultadoEn: ahora })) };
  return inv;
}
const puntuar = (p, opiniones, competencia) => S.puntuar(p, A, investigacion(p, competencia), ficha(p, opiniones), { visitas: 0, salidas: 0 });

test('GS Explorer S sin clics propios: extractos de otras tiendas valen como máximo 9 y la confianza no es alta', () => {
  const p = puntuar(EXPLORER_S, 367, { extractos: [['pccomponentes', 143.99], ['ksixmobile', 159.99]] });
  assert.equal(p.dimensiones.competitividad, 9, 'con la regla anterior serían 15');
  assert.equal(p.senales.find((x) => x.dimension === 'competitividad').naturaleza, 'estimado');
  assert.deepEqual(p.competencia, { directas: 0, extractos: 2, estimada: true });
  assert.equal(p.dimensiones.demanda, 32);
  assert.equal(p.confianza, 'media');
  assert.ok(p.total < 80, `total ${p.total}`);
  assert.notEqual(S.decidir(p, 80), 'seleccionado');
  assert.equal(p.reglas, S.REGLAS);
});

test('GS Explorer S con dos lecturas directas: competitividad completa y confianza alta, y entonces sí supera el umbral', () => {
  const p = puntuar(EXPLORER_S, 367, { directas: [['a', 151.99], ['b', 160]] });
  assert.equal(p.dimensiones.competitividad, 15);
  assert.equal(p.senales.find((x) => x.dimension === 'competitividad').naturaleza, 'observado');
  assert.deepEqual(p.competencia, { directas: 2, extractos: 0, estimada: false });
  assert.equal(p.indirectos, 0);
  assert.equal(p.confianza, 'alta');
  assert.ok(p.total >= 80, `total ${p.total}`);
  assert.equal(S.decidir(p, 80), 'seleccionado');
});

test('GS Pro2: sin precios de competencia no llega; sólo con lecturas directas favorables supera el umbral', () => {
  const sin = puntuar(PRO2, 261);
  assert.equal(sin.dimensiones.competitividad, 0);
  assert.ok(sin.sinDatos.includes('competitividad'));
  assert.ok(sin.total < 80 && sin.confianza === 'media');
  const extractos = puntuar(PRO2, 261, { extractos: [['a', 99], ['b', 109]] });
  assert.equal(extractos.dimensiones.competitividad, 9);
  assert.ok(extractos.total < 80, `total ${extractos.total}`);
  assert.notEqual(S.decidir(extractos, 80), 'seleccionado');
  const directas = puntuar(PRO2, 261, { directas: [['a', 99], ['b', 109]] });
  assert.equal(directas.dimensiones.competitividad, 15);
  assert.equal(S.decidir(directas, 80), 'seleccionado');
  const caro = puntuar(PRO2, 261, { directas: [['a', 60], ['b', 65]] });
  assert.equal(caro.dimensiones.competitividad, 3);
  assert.notEqual(S.decidir(caro, 80), 'seleccionado', 'más de un 15 % por encima de lecturas directas');
});

test('una lectura directa más un extracto sigue siendo estimación (tope 9)', () => {
  const p = puntuar(PRO2, 261, { directas: [['a', 99]], extractos: [['b', 109]] });
  assert.equal(p.dimensiones.competitividad, 9);
  assert.equal(p.competencia.estimada, true);
  assert.deepEqual([p.competencia.directas, p.competencia.extractos], [1, 1]);
});

test('rentabilidad: puntúa la comisión ESTÁNDAR, nunca la máxima promocional', () => {
  const programa = (estandar, maxima) => ({ ...A, comisionEstandar: estandar, comisionMaxima: maxima });
  const r = (a) => S.puntuar(PRO2, a, investigacion(PRO2), ficha(PRO2, 261)).senales.find((x) => x.dimension === 'rentabilidad');
  const estandar = r(programa(0.03, 0.10));       // 2,70 € por unidad
  assert.equal(estandar.puntos, 16);
  assert.equal(estandar.naturaleza, 'declarado');
  assert.match(estandar.texto, /estándar.*3 %/);
  assert.equal(r(programa(0.03, undefined)).puntos, 16, 'sin techo publicado, igual');
  assert.equal(r(programa(0.10, 0.10)).puntos, 20);
  assert.ok(ANUNCIANTES.every((a) => a.comisionEstandar > 0 && a.comisionEstandar <= 0.2));
  assert.equal(anunciantePorId('63006').comisionEstandar, 0.05);
  assert.equal(A.comisionEstandar, 0.12);
});

test('la comisión declarada no cuenta como dato indirecto, pero la competitividad estimada sí', () => {
  const p = puntuar(PRO2, 261, { extractos: [['a', 99], ['b', 109]] });
  assert.equal(p.indirectos, 9);
  assert.equal(S.INDIRECTOS_MATERIALES, 5);
  const poca = puntuar(PRO2, 261, { extractos: [['a', 50], ['b', 55]] });  // más caro que el mercado: 3 puntos estimados
  assert.equal(poca.dimensiones.competitividad, 3);
  assert.equal(poca.indirectos, 3, 'por debajo del umbral de materialidad');
});

test('trazabilidad: al cambiar las reglas la puntuación anterior pasa al historial y la nueva la sustituye; lo publicado no se reescribe', async () => {
  const fs2 = fs;
  for (const f of fs2.readdirSync(DATOS)) fs2.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs2.writeFileSync(path.join(DATOS, 'products.json'), '[]');
  fs2.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs2.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'dry' } }));
  const anterior = { total: 84, dimensiones: { demanda: 35, tendencia: 6, competitividad: 15, rentabilidad: 20, calidad: 8 }, confianza: 'alta', senales: [], sinDatos: [] };
  const base = { clave: 'awin:46000000009:ES', estado: 'RESEARCHED', titulo: 'Mibro GS Explorer S - Black', marca: 'Mibro', gtin: EXPLORER_S.gtin, sku: '77', tipo: TIPO, raiz: 'electronica-tecnologia', precio: 139.99, anuncianteId: '131533', comercio: 'Mibro', urlComercio: 'https://www.mibrofit.com/products/x', razones: [], descubiertoEn: ahora, actualizadoEn: ahora };
  const publicado = { ...base, clave: 'awin:1:ES', estado: 'PUBLISHED', productId: 'p-1', puntuacion: anterior, anotaciones: [{ tipo: 'recalculo' }] };
  fs2.writeFileSync(path.join(DATOS, 'comercio-productos.json'), JSON.stringify({ items: { [base.clave]: { ...base, puntuacion: anterior, decision: 'seleccionado' }, [publicado.clave]: publicado } }));
  const fila = { merchant_id: '131533', aw_product_id: '46000000009', merchant_product_id: '77', mpn: 'MI-S', ean: EXPLORER_S.gtin, brand_name: 'Mibro', product_name: EXPLORER_S.titulo, merchant_category: 'Smart Watch', search_price: '139.99', currency: 'EUR', in_stock: '1', description: 'Reloj inteligente deportivo con GPS, pantalla AMOLED y resistencia al agua para entrenar y para el uso diario según el fabricante. '.repeat(2), merchant_deep_link: 'https://www.mibrofit.com/products/x', aw_deep_link: 'https://www.awin1.com/pclick.php?p=1&a=2&m=131533', merchant_image_url: 'https://x/a.jpg', large_image: 'https://x/b.jpg', aw_image_url: 'https://x/c.jpg' };
  await M.ejecutarCiclo({ filas: async () => [fila], fetchImpl: async () => new Response('', { status: 404 }), buscar: async () => ({ ok: true, results: [] }), pausaMs: 0 });
  const items = M.leerProductosComerciales();
  const r = items[base.clave];
  assert.equal(r.puntuacion.reglas, S.REGLAS);
  assert.equal(r.historial.length, 1);
  assert.equal(r.historial[0].reglas, 'p1');
  assert.equal(r.historial[0].total, 84);
  assert.equal(r.historial[0].decision, 'seleccionado');
  assert.deepEqual(items['awin:1:ES'].puntuacion, anterior, 'lo ya publicado conserva su puntuación original');
  assert.deepEqual(items['awin:1:ES'].anotaciones, [{ tipo: 'recalculo' }]);
});
