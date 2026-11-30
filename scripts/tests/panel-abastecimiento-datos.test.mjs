// Panel «Abastecimiento»: cargador de datos (sólo lectura) con datos SINTÉTICOS en una carpeta temporal.
// Comprueba estados vacíos explícitos (null = «sin datos», nunca ceros inventados), el embudo desde
// candidatos o, sin ellos, desde la caché y el catálogo, la autopublicación DESACTIVADA salvo `true`
// expreso, lotes y reversión, cobertura por categoría aprobada/país, fallos de proveedores, trabajos
// bloqueados y el marcado (autenticación, bloques plegables, límite de 10 filas en todas las tablas).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-abast-panel-'));
process.env.TRADYLOR_DATA_DIR = DIR;
const D = await import('../../src/components/admin/abastecimiento/datos.ts');

const AHORA = new Date('2026-11-30T12:00:00.000Z');
const escribir = (nombre, datos) => fs.writeFileSync(path.join(DIR, nombre), typeof datos === 'string' ? datos : JSON.stringify(datos));
const limpiar = () => { for (const f of fs.readdirSync(DIR)) fs.rmSync(path.join(DIR, f), { force: true }); };
const leer = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const candidato = (i, extra = {}) => ({
  clave: `ebay:${i}:ES`, red: i % 2 ? 'ebay' : 'awin', mercado: i % 3 ? 'es' : 'pt', moneda: 'EUR', comercio: `Tienda ${i % 7}`,
  sourceId: String(i), titulo: `Producto ${i}`, precio: 10, enlaceAfiliado: null, imagen: null,
  origen: { archivo: 'x.json', sincronizadoEn: `2026-11-${String(10 + (i % 5)).padStart(2, '0')}T10:00:00.000Z` },
  estado: 'descubierto', motivos: [], ...extra,
});

test('sin ningún archivo: estados vacíos explícitos, totales «sin datos» y autopublicación DESACTIVADA', () => {
  limpiar();
  const r = D.leerDatosAbastecimiento({ ahora: AHORA });
  assert.equal(r.origenEmbudo, 'ninguno');
  assert.deepEqual(r.totales, { descubiertos: null, validos: null, importados: null, publicados: null, descartados: null, revision: null });
  for (const v of Object.values(r.fuentes)) assert.equal(v, 'ausente');
  assert.equal(r.autopublicacion.activa, false);
  assert.equal(r.autopublicacion.origen, 'defecto');
  assert.equal(r.coberturaCategorias.length, 7);
  assert.deepEqual(r.coberturaCategorias.map((c) => c.id), ['electronica-tecnologia', 'electrodomesticos', 'hogar-cocina', 'jardin-bricolaje-herramientas', 'deportes-outdoor', 'motor-movilidad', 'belleza-salud-cuidado-personal']);
  assert.ok(r.coberturaCategorias.every((c) => c.candidatos === 0 && c.importados === 0));
  assert.deepEqual([r.desglose, r.lotes, r.revision, r.proveedores, r.trabajos], [[], [], [], [], []]);
  assert.equal(r.catalogoTotal, null);
  assert.equal(D.formatoNumero(null), 'sin datos');
});

test('archivos dañados: se marcan «danado», no se usan y la política dañada deja la autopublicación desactivada', () => {
  limpiar();
  escribir('abastecimiento-politica.json', '{ "autopublicacion": tr');
  escribir('abastecimiento-candidatos.json', '[{');
  const r = D.leerDatosAbastecimiento({ ahora: AHORA });
  assert.equal(r.fuentes.politica, 'danado');
  assert.equal(r.fuentes.candidatos, 'danado');
  assert.equal(r.autopublicacion.activa, false);
  assert.match(r.autopublicacion.detalle, /dañado/);
  assert.equal(r.totales.descubiertos, null);
});

test('política: sólo `true` expreso activa; reglas que la activan en su ámbito se listan como aviso', () => {
  const ok = { ...Object.fromEntries(Object.keys(D.ARCHIVOS).map((k) => [k, 'ausente'])), politica: 'ok' };
  assert.equal(D.leerAutopublicacion({ autopublicacion: 'true' }, 'ok').activa, false);
  assert.equal(D.leerAutopublicacion({ autopublicacion: 1 }, 'ok').activa, false);
  assert.equal(D.leerAutopublicacion({}, 'ok').activa, false);
  assert.equal(D.leerAutopublicacion({ autopublicacion: true }, 'ok').activa, true);
  assert.equal(D.leerAutopublicacion({ autopublicacion: { activa: true } }, 'ok').activa, true);
  const conReglas = D.leerAutopublicacion({ autopublicacion: false, reglas: [{ red: 'ebay', mercado: 'ES', autopublicacion: true }, { red: 'awin', autopublicacion: false }], categorias: { 'hogar-cocina': { autopublicacion: true } } }, 'ok');
  assert.equal(conReglas.activa, false);
  assert.deepEqual(conReglas.excepciones, ['red: ebay · mercado: ES', 'categoria: hogar-cocina']);
  const r = D.construirResumen({ fuentes: ok, politica: { autopublicacion: true } }, { ahora: AHORA });
  assert.equal(r.autopublicacion.activa, true);
});

test('sin candidatos: descubiertos desde la caché, importados/publicados desde el catálogo, sin borrados; válidos y descartados «sin datos»', () => {
  limpiar();
  escribir('affiliate-catalog.json', { syncedAt: '2026-11-27T18:00:00.000Z', products: [
    { network: 'ebay', merchantName: 'a', syncedAt: '2026-11-05T10:00:00.000Z', firstSeenAt: '2026-10-28T10:00:00.000Z' },
    { network: 'ebay', merchantName: 'b', syncedAt: '2026-11-07T10:00:00.000Z', firstSeenAt: '2026-11-01T10:00:00.000Z' },
    { network: 'awin', merchantName: 'c', syncedAt: '2026-11-02T10:00:00.000Z', firstSeenAt: '2026-11-01T10:00:00.000Z' },
  ] });
  escribir('products.json', [
    { id: 'p1', category_id: 'informatica' }, { id: 'p2', category_id: 'hogar-cocina--menaje' },
    { id: 'p3' }, { id: 'borrado', category_id: 'hogar-cocina' },
  ]);
  escribir('deleted-product-ids.json', ['borrado']);
  escribir('import-review.json', [{ id: 'r1', status: 'pending', title: 'Pendiente', offerKey: 'temu:1', reasons: ['moneda_no_euro:USD'], createdAt: '2026-11-06T00:00:00.000Z' }, { id: 'r2', status: 'approved' }]);
  const r = D.leerDatosAbastecimiento({ ahora: AHORA });
  assert.equal(r.origenEmbudo, 'cache');
  assert.deepEqual(r.totales, { descubiertos: 3, validos: null, importados: 3, publicados: 2, descartados: null, revision: 1 });
  assert.equal(r.catalogoTotal, 3);
  assert.equal(r.proveedores[0].red, 'ebay');
  assert.equal(r.proveedores[0].ultimaSync, '2026-11-07T10:00:00.000Z');
  assert.equal(r.revision[0].origen, 'cola');
  assert.equal(r.revision[0].red, 'temu');
  // Cobertura: sin taxonomía, «informatica» (heredada) no se asigna a ninguna aprobada.
  assert.equal(r.coberturaCategorias.find((c) => c.id === 'hogar-cocina').importados, 1);
  assert.equal(r.sinCategoriaAprobada.importados, 2);
  assert.deepEqual(r.sinCategoriaAprobada.legados.map((l) => l.id).sort(), ['(sin categoría)', 'informatica']);
  // Con la taxonomía del Grupo 1 (legado declarado), sí se asigna.
  const tax = [{ id: 'electronica-tecnologia', padre: null, nivel: 1 }, { id: 'electronica-tecnologia--informatica', padre: 'electronica-tecnologia', nivel: 2, legado: ['informatica'] }];
  const r2 = D.leerDatosAbastecimiento({ ahora: AHORA, taxonomia: tax });
  assert.equal(r2.coberturaCategorias.find((c) => c.id === 'electronica-tecnologia').importados, 1);
  assert.equal(r2.sinCategoriaAprobada.importados, 1);
  // Evolución: descubiertos por mes de primera aparición (octubre 1, noviembre 2).
  assert.equal(r.evolucion.length, 12);
  assert.equal(r.evolucion.at(-1).mes, '2026-11');
  assert.equal(r.evolucion.at(-1).descubiertos, 2);
  assert.equal(r.evolucion.at(-2).descubiertos, 1);
});

test('con candidatos: embudo por estado, motivos de descarte, revisión, mercados y fallos de sincronización', () => {
  limpiar();
  const cands = Array.from({ length: 30 }, (_, i) => candidato(i));
  cands[0].estado = 'valido';
  cands[1].estado = 'importado';
  cands[2].estado = 'publicado';
  cands[2].clasificacion = { categoriaId: 'motor-movilidad', subcategoriaId: null, familiaId: null, confianza: 'segura', motivo: '' };
  cands[3].estado = 'descartado'; cands[3].motivos = ['sin_envio_al_mercado', 'sin_imagen'];
  cands[4].estado = 'descartado'; cands[4].motivos = ['sin_imagen'];
  cands[5].estado = 'descartado';
  cands[6].estado = 'revision'; cands[6].motivos = ['clasificacion_dudosa'];
  escribir('abastecimiento-candidatos.json', { version: 1, candidatos: cands, sincronizaciones: [
    { red: 'ebay', mercado: 'pt', inicio: '2026-11-29T08:00:00.000Z', fin: '2026-11-29T08:05:00.000Z', estado: 'error', error: 'HTTP 429' },
    { red: 'awin', mercado: 'es', inicio: '2026-11-29T09:00:00.000Z', fin: '2026-11-29T09:01:00.000Z', estado: 'ok' },
  ] });
  escribir('import-review.json', [{ id: 'r1', status: 'pending', title: 'Cola', offerKey: 'temu:1', reasons: [], createdAt: '2026-11-01T00:00:00.000Z' }]);
  const r = D.leerDatosAbastecimiento({ ahora: AHORA });
  assert.equal(r.origenEmbudo, 'candidatos');
  assert.deepEqual(r.totales, { descubiertos: 30, validos: 3, importados: 2, publicados: 1, descartados: 3, revision: 2 });
  assert.deepEqual(r.motivosDescarte, [{ motivo: 'sin_imagen', total: 2 }, { motivo: 'sin_envio_al_mercado', total: 1 }, { motivo: 'sin motivo registrado', total: 1 }]);
  assert.equal(r.revision.length, 2);
  assert.equal(r.revision[0].origen, 'candidatos'); // más reciente primero
  assert.equal(r.coberturaCategorias.find((c) => c.id === 'motor-movilidad').candidatos, 1);
  assert.equal(r.sinCategoriaAprobada.candidatos, 29);
  assert.deepEqual(r.coberturaPaises.map((p) => p.mercado).sort(), ['ES', 'PT']);
  assert.equal(r.coberturaPaises.reduce((s, p) => s + p.candidatos, 0), 30);
  const ebay = r.proveedores.find((p) => p.red === 'ebay');
  assert.equal(ebay.fallos.length, 1);
  assert.match(ebay.fallos[0], /PT: HTTP 429/);
  assert.equal(r.proveedores.find((p) => p.red === 'awin').fallos.length, 0);
  assert.ok(r.desglose.length > 10, 'el desglose supera 10 filas: el panel debe limitarlas');
  assert.equal(r.desglose.reduce((s, f) => s + f.descubiertos, 0), 30);
});

test('lotes: estado de reversión (disponible / revertido / sin reversión), orden por fecha y evolución mensual', () => {
  limpiar();
  escribir('abastecimiento-lotes.json', { lotes: [
    { id: 'L1', creadoEn: '2026-10-05T10:00:00.000Z', red: 'ebay', mercado: 'es', estado: 'aplicado', productos: [{ id: 'a', antes: null, despues: {} }, { id: 'b', antes: null }] },
    { id: 'L2', creadoEn: '2026-11-20T10:00:00.000Z', red: 'awin', estado: 'revertido', revertidoEn: '2026-11-21T10:00:00.000Z', productos: 3 },
    { id: 'L3', creadoEn: '2026-11-25T10:00:00.000Z', red: 'awin', estado: 'aplicado', reversible: false, productos: [{ id: 'c' }] },
  ] });
  const r = D.leerDatosAbastecimiento({ ahora: AHORA });
  assert.deepEqual(r.lotes.map((l) => [l.id, l.reversion, l.productos]), [['L3', 'no_disponible', 1], ['L2', 'revertido', 3], ['L1', 'disponible', 2]]);
  assert.equal(r.lotes[2].mercado, 'ES');
  const nov = r.evolucion.find((m) => m.mes === '2026-11');
  const oct = r.evolucion.find((m) => m.mes === '2026-10');
  assert.deepEqual([nov.importados, nov.revertidos, oct.importados], [4, 3, 2]);
});

test('trabajos de importación: «running» desde hace más de 6 h se marca como posible bloqueo', () => {
  limpiar();
  escribir('build-catalog-job.json', { status: 'running', startedAt: '2026-11-01T00:51:20.478Z', finishedAt: null, processed: 8, crossMerchantGroups: 253, errors: [], message: 'Procesados 8 de 253' });
  escribir('pipeline-job.json', { status: 'done', startedAt: '2026-11-30T10:00:00.000Z', finishedAt: '2026-11-30T10:30:00.000Z', processed: 5, total: 5, errors: ['x'] });
  const r = D.leerDatosAbastecimiento({ ahora: AHORA });
  assert.equal(r.trabajos.length, 2);
  assert.deepEqual([r.trabajos[0].posibleBloqueo, r.trabajos[0].procesados, r.trabajos[0].total], [true, 8, 253]);
  assert.deepEqual([r.trabajos[1].posibleBloqueo, r.trabajos[1].errores], [false, 1]);
});

test('el cargador nunca escribe en la carpeta de datos', () => {
  limpiar();
  escribir('products.json', [{ id: 'p1', category_id: 'hogar-cocina' }]);
  const antes = fs.readdirSync(DIR).sort();
  D.leerDatosAbastecimiento({ ahora: AHORA });
  assert.deepEqual(fs.readdirSync(DIR).sort(), antes);
});

test('marcado: autenticación de administrador, entrada del menú, bloques plegables y límite de 10 filas en TODAS las tablas', () => {
  const pagina = leer('src/pages/upayp1b4/abastecimiento/index.astro');
  assert.match(pagina, /getSessionUser\(Astro\.request\)/);
  assert.match(pagina, /if \(!sessionUser\) return Astro\.redirect\('\/upayp1b4'\)/);
  assert.match(pagina, /sessionUser\.role !== 'admin'/);
  assert.match(pagina, /prerender = false/);
  assert.match(leer('src/components/AdminNav.astro'), /\{ id: 'abastecimiento', label: 'Abastecimiento', href: '\/upayp1b4\/abastecimiento' \}/);
  const panel = leer('src/components/admin/abastecimiento/PanelAbastecimiento.astro');
  const tbodies = panel.match(/<tbody[^>]*>/g) || [];
  assert.ok(tbodies.length >= 8);
  for (const tb of tbodies) assert.match(tb, /data-limite-filas/);
  assert.ok((panel.match(/<BloquePlegable /g) || []).length >= 9);
  // Ids de bloques únicos (cada plegable es independiente y recuerda su estado).
  const ids = [...panel.matchAll(/<BloquePlegable id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  // Estado de autopublicación visible con texto (no sólo color).
  assert.match(panel, /'ACTIVADA' : 'DESACTIVADA'/);
  // Nunca datos de ejemplo.
  assert.doesNotMatch(panel.split("---")[2], /datos? de ejemplo|demo|mock|Math.random/i);
});
