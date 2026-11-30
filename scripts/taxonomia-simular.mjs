#!/usr/bin/env node
/**
 * TREIDILOR — SIMULACIÓN DE LA TAXONOMÍA (Grupo 1). Solo lectura de COPIAS: no escribe en el repositorio
 * ni en la carpeta de datos de la web, no llama a ninguna red ni IA.
 *
 * Uso:
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/taxonomia-simular.mjs \
 *        --datos <carpeta con products.json, affiliate-catalog.json y categories.json> [--salida <carpeta>]
 *   (también admite la variable TAI_TAXONOMIA_DATOS en lugar de --datos)
 *
 * Hace:
 *   1. COPIA los JSON de entrada a una carpeta temporal propia (os.tmpdir) y trabaja SOLO sobre la copia.
 *   2. Clasifica los descubiertos (affiliate-catalog.json) y las fichas (products.json) con clasificarProducto().
 *   3. Matriz categoría → subcategoría → red → nº con desglose segura/probable/dudosa/sin_clasificar,
 *      familias vacías, explicación de los productos sin categoría por origen.
 *   4. Plan de reclasificación de las fichas existentes, compatible con la ruta del agente 06
 *      (crear_categoria → POST /api/automation/v1/categories, asignar_categorias → POST …/categories/assign).
 *      Es DATO: no se ejecuta nada.
 * Salida: <salida>/taxonomia-simulacion.json, <salida>/taxonomia-plan-reclasificacion.json y <salida>/taxonomia-resumen.txt.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { TAXONOMIA, RAICES_APROBADAS, CATEGORIAS_LEGADO, nodoPorId, nodoPorLegado, idWebSiSeCreaPorNombre } = await import('../src/lib/taxonomia/arbol.ts');
const { clasificarProducto } = await import('../src/lib/taxonomia/clasificar.ts');

/* ───────────── argumentos ───────────── */
const args = process.argv.slice(2);
const arg = (nombre) => { const i = args.indexOf(nombre); return i >= 0 ? args[i + 1] : undefined; };
const origenDatos = arg('--datos') ?? process.env.TAI_TAXONOMIA_DATOS;
if (!origenDatos) { console.error('Falta --datos <carpeta> (o TAI_TAXONOMIA_DATOS).'); process.exit(2); }
const sello = new Date().toISOString().replace(/[:.]/g, '-');
const trabajo = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-taxonomia-'));
const salida = path.resolve(arg('--salida') ?? trabajo);
fs.mkdirSync(salida, { recursive: true });

/* ───────────── 1 · copias de trabajo (los originales no se tocan) ───────────── */
const copiar = (nombre) => {
  const desde = path.join(origenDatos, nombre);
  if (!fs.existsSync(desde)) return null;
  const hasta = path.join(trabajo, nombre);
  fs.copyFileSync(desde, hasta);
  return JSON.parse(fs.readFileSync(hasta, 'utf8'));
};
const productosRaw = copiar('products.json');
const afiliadosRaw = copiar('affiliate-catalog.json');
const categoriasRaw = copiar('categories.json');
const productos = Array.isArray(productosRaw) ? productosRaw : (productosRaw?.products ?? []);
const descubiertos = Array.isArray(afiliadosRaw) ? afiliadosRaw : (afiliadosRaw?.products ?? []);
const categoriasActuales = Array.isArray(categoriasRaw) ? categoriasRaw : (categoriasRaw?.categories ?? []);

const nombreDe = (id) => (id ? nodoPorId(id)?.nombre ?? id : null);
const CONF = ['segura', 'probable', 'dudosa', 'sin_clasificar'];
const vacio = () => Object.fromEntries(CONF.map((c) => [c, 0]));

/* ───────────── 2 · clasificación ───────────── */
const clasDescubiertos = descubiertos.map((x) => ({
  clave: `${x.network}:${x.externalId}`,
  red: x.network,
  titulo: x.title,
  categoriaOrigen: x.category ?? null,
  subcategoriaOrigen: x.subCategory ?? null,
  r: clasificarProducto({ titulo: x.title ?? '', categoriaOrigen: x.category ?? null, subcategoriaOrigen: x.subCategory ?? null, red: x.network ?? null, marca: x.brand ?? null }),
}));
const clasFichas = productos.map((p) => ({
  id: String(p.id),
  red: p.network ?? null,
  titulo: p.title,
  categoriaTexto: p.category ?? '',
  categoryId: p.category_id ?? null,
  subcategoryId: p.subcategory_id ?? null,
  r: clasificarProducto({ titulo: p.title ?? '', categoriaOrigen: p.category ?? null, categoryId: p.subcategory_id || p.category_id || null, red: p.network ?? null, marca: p.brand ?? null }),
}));

/* ───────────── 3 · matriz y explicaciones ───────────── */
function matriz(lista) {
  const m = {};
  const porRed = {};
  for (const x of lista) {
    const cat = x.r.categoriaId ?? '(sin categoría)';
    const sub = x.r.subcategoriaId ?? '(sin subcategoría)';
    const red = x.red ?? '(sin red)';
    m[cat] ??= { total: 0, ...vacio(), subcategorias: {} };
    m[cat].total += 1; m[cat][x.r.confianza] += 1;
    const s = (m[cat].subcategorias[sub] ??= { total: 0, ...vacio(), redes: {} });
    s.total += 1; s[x.r.confianza] += 1;
    const r = (s.redes[red] ??= { total: 0, ...vacio() });
    r.total += 1; r[x.r.confianza] += 1;
    porRed[red] ??= { total: 0, ...vacio() }; porRed[red].total += 1; porRed[red][x.r.confianza] += 1;
  }
  return { porCategoria: m, porRed };
}

const matrizDescubiertos = matriz(clasDescubiertos);
const matrizFichas = matriz(clasFichas);
const todos = [...clasDescubiertos, ...clasFichas];

// familias / subcategorías sin ningún producto (descubiertos + fichas)
const usados = new Set();
for (const x of todos) for (const id of [x.r.categoriaId, x.r.subcategoriaId, x.r.familiaId]) if (id) usados.add(id);
const vacias = TAXONOMIA.filter((n) => !usados.has(n.id)).map((n) => ({ id: n.id, nombre: n.nombre, nivel: n.nivel }));

// sin asignar y dudosos de los descubiertos, agrupados por red y categoría de origen (con el motivo)
function agrupar(lista, filtro) {
  const g = {};
  for (const x of lista.filter(filtro)) {
    const k = `${x.red} | ${x.categoriaOrigen ?? x.categoriaTexto ?? ''}`;
    g[k] ??= { red: x.red, origen: x.categoriaOrigen ?? x.categoriaTexto ?? '', n: 0, motivos: {}, ejemplos: [] };
    g[k].n += 1;
    const motivoCorto = x.r.motivo.split(/[:[]/)[0].trim() + (x.r.motivo.startsWith('fuera_de_taxonomia') ? `:${x.r.motivo.split(':')[1].split('[')[0].trim()}` : '');
    g[k].motivos[motivoCorto] = (g[k].motivos[motivoCorto] ?? 0) + 1;
    if (g[k].ejemplos.length < 3) g[k].ejemplos.push(String(x.titulo ?? '').slice(0, 90));
  }
  return Object.values(g).sort((a, b) => b.n - a.n);
}
const sinClasificarDescubiertos = agrupar(clasDescubiertos, (x) => x.r.confianza === 'sin_clasificar');
const dudososDescubiertos = agrupar(clasDescubiertos, (x) => x.r.confianza === 'dudosa');

// orígenes señalados por la estimación previa (96 sin asignar: AliExpress 3, eBay 74, Awin 19)
const ORIGENES_ESTIMACION_PREVIA = ['Teclados y keypads', 'Keyboards & Keypads', 'Antivirus', 'Staubsauger', 'Otros', 'Utilidades', 'Tastaturen & Keypads'];
const explicacionEstimacionPrevia = ORIGENES_ESTIMACION_PREVIA.map((origen) => {
  const items = clasDescubiertos.filter((x) => x.categoriaOrigen === origen);
  const dist = {};
  for (const x of items) {
    const k = x.r.categoriaId ? `${x.r.categoriaId} › ${x.r.subcategoriaId ?? '—'} (${x.r.confianza})` : `${x.r.confianza}: ${x.r.motivo.split('[')[0].trim()}`;
    dist[k] = (dist[k] ?? 0) + 1;
  }
  return { origen, n: items.length, redes: [...new Set(items.map((x) => x.red))], resultado: dist };
});

/* ───────────── 4 · plan de reclasificación de las fichas ───────────── */
const PROPONIBLES = new Set(['segura', 'probable']);
const propuestas = clasFichas.map((x) => ({
  productId: x.id,
  titulo: String(x.titulo ?? '').slice(0, 100),
  red: x.red,
  actual: { category: x.categoriaTexto, category_id: x.categoryId, subcategory_id: x.subcategoryId },
  nueva: { categoryId: x.r.categoriaId, subcategoryId: x.r.subcategoriaId, familiaId: x.r.familiaId, categoria: nombreDe(x.r.categoriaId), subcategoria: nombreDe(x.r.subcategoriaId), familia: nombreDe(x.r.familiaId) },
  confianza: x.r.confianza,
  motivo: x.r.motivo,
  accion: PROPONIBLES.has(x.r.confianza) && x.r.categoriaId ? 'asignar' : 'revision',
}));
const aAsignar = propuestas.filter((p) => p.accion === 'asignar');

// Regla «no crear categorías públicas vacías»: solo se crean raíces y subcategorías con ≥1 ficha asignada.
// Las familias (nivel 3) NO se crean: la web admite un único nivel de subcategoría.
const existentes = new Set(categoriasActuales.map((c) => c.id));
const raicesUsadas = [...new Set(aAsignar.map((p) => p.nueva.categoryId))];
const subsUsadas = [...new Set(aAsignar.map((p) => p.nueva.subcategoryId).filter(Boolean))];
const crear = [
  ...raicesUsadas.filter((id) => !existentes.has(id)).map((id) => {
    const n = nodoPorId(id);
    const idWeb = idWebSiSeCreaPorNombre(n);
    return { operacion: 'crear_categoria', nombre: n.nombre, padre: null, idTaxonomia: id, idQueDariaLaApiHoy: idWeb, coincide: idWeb === id, fichas: aAsignar.filter((p) => p.nueva.categoryId === id).length };
  }),
  ...subsUsadas.filter((id) => !existentes.has(id)).map((id) => {
    const n = nodoPorId(id);
    return { operacion: 'crear_categoria', nombre: n.nombre, padre: n.padre, idTaxonomia: id, idQueDariaLaApiHoy: idWebSiSeCreaPorNombre(n), coincide: idWebSiSeCreaPorNombre(n) === id, fichas: aAsignar.filter((p) => p.nueva.subcategoryId === id).length };
  }),
];
const LOTE = 200; // LIMITES_ESCRITURA.asignacionesPorLote de automationCatalogWrite.ts
const asignaciones = aAsignar.map((p) => ({ productId: p.productId, categoryId: p.nueva.categoryId, subcategoryId: p.nueva.subcategoryId ?? null, antes: { category_id: p.actual.category_id ?? null } }));
const lotes = [];
for (let i = 0; i < asignaciones.length; i += LOTE) lotes.push({ operacion: 'asignar_categorias', asignaciones: asignaciones.slice(i, i + LOTE) });

const legadoMapa = CATEGORIAS_LEGADO.map((id) => {
  const n = nodoPorLegado(id);
  const fichas = productos.filter((p) => p.category_id === id || p.subcategory_id === id).length;
  return { legado: id, destino: n?.id ?? null, nombreDestino: n?.nombre ?? null, fichasActuales: fichas, accion: 'conservar y redirigir (301) a destino; no borrar' };
});

const plan = {
  schema: 'treidilor-taxonomia-plan-reclasificacion/1',
  generadoEn: new Date().toISOString(),
  ejecutado: false,
  nota: 'Propuesta para la ruta del agente 06 (crear_categoria + asignar_categorias, con aprobación del propietario). NO se ha ejecutado. Las fichas «dudosa»/«sin_clasificar» quedan para revisión y no se tocan.',
  requisitoPrevio: crear.some((c) => !c.coincide) ? 'La API de creación deriva el id del nombre (createCategory): para obtener los ids del contrato hace falta admitir un id explícito o crearlas con otro nombre. Ver «coincide:false».' : null,
  totales: { fichas: propuestas.length, asignar: aAsignar.length, revision: propuestas.length - aAsignar.length, porConfianza: propuestas.reduce((a, p) => ({ ...a, [p.confianza]: (a[p.confianza] ?? 0) + 1 }), {}) },
  crear,
  lotes,
  legado: legadoMapa,
  propuestas,
};

/* ───────────── salida ───────────── */
const simulacion = {
  schema: 'treidilor-taxonomia-simulacion/1',
  generadoEn: new Date().toISOString(),
  entradas: { descubiertos: descubiertos.length, fichas: productos.length, categoriasActuales: categoriasActuales.length, copiaDeTrabajo: trabajo },
  arbol: { nodos: TAXONOMIA.length, porNivel: [1, 2, 3].map((n) => TAXONOMIA.filter((x) => x.nivel === n).length), raices: RAICES_APROBADAS },
  descubiertos: { ...matrizDescubiertos, sinClasificar: sinClasificarDescubiertos, dudosos: dudososDescubiertos, estimacionPrevia: explicacionEstimacionPrevia },
  fichas: matrizFichas,
  nodosVacios: vacias,
  detalleDescubiertos: clasDescubiertos.map((x) => ({ clave: x.clave, red: x.red, origen: [x.categoriaOrigen, x.subcategoriaOrigen].filter(Boolean).join(' > '), titulo: String(x.titulo ?? '').slice(0, 100), ...x.r })),
};
fs.writeFileSync(path.join(salida, 'taxonomia-simulacion.json'), JSON.stringify(simulacion, null, 2));
fs.writeFileSync(path.join(salida, 'taxonomia-plan-reclasificacion.json'), JSON.stringify(plan, null, 2));

/* resumen legible */
const L = [];
const fila = (o) => CONF.map((c) => `${c.slice(0, 3)} ${o[c]}`).join(' · ');
L.push(`TAXONOMÍA · SIMULACIÓN ${sello}`);
L.push(`Árbol: ${TAXONOMIA.length} nodos (niveles 1/2/3: ${simulacion.arbol.porNivel.join('/')})`);
L.push(`Entradas: ${descubiertos.length} descubiertos, ${productos.length} fichas, ${categoriasActuales.length} categorías actuales (copias en ${trabajo})`);
for (const [titulo, mx] of [['DESCUBIERTOS (affiliate-catalog)', matrizDescubiertos], ['FICHAS (products)', matrizFichas]]) {
  L.push('', `== ${titulo} ==`);
  for (const [red, o] of Object.entries(mx.porRed)) L.push(`  red ${red}: ${o.total} → ${fila(o)}`);
  for (const [cat, o] of Object.entries(mx.porCategoria).sort((a, b) => b[1].total - a[1].total)) {
    L.push(`  ${cat} (${o.total}) → ${fila(o)}`);
    for (const [sub, s] of Object.entries(o.subcategorias).sort((a, b) => b[1].total - a[1].total)) {
      L.push(`     ${sub.replace(`${cat}--`, '')} (${s.total}) ${Object.entries(s.redes).map(([r, v]) => `${r}:${v.total}`).join(' ')} · ${fila(s)}`);
    }
  }
}
L.push('', '== DESCUBIERTOS SIN CLASIFICAR (por red | origen) ==');
for (const g of sinClasificarDescubiertos) L.push(`  ${g.n} ${g.red} | ${g.origen} → ${JSON.stringify(g.motivos)} · ej.: ${g.ejemplos[0]}`);
L.push('', '== DESCUBIERTOS DUDOSOS (por red | origen) ==');
for (const g of dudososDescubiertos) L.push(`  ${g.n} ${g.red} | ${g.origen} · ej.: ${g.ejemplos.join(' / ')}`);
L.push('', '== ORÍGENES DE LA ESTIMACIÓN PREVIA ==');
for (const e of explicacionEstimacionPrevia) L.push(`  ${e.origen} (${e.n}, ${e.redes.join(',')}): ${JSON.stringify(e.resultado)}`);
L.push('', `== NODOS VACÍOS (${vacias.length}) ==`);
for (const n of vacias) L.push(`  N${n.nivel} ${n.id}`);
L.push('', '== PLAN DE RECLASIFICACIÓN DE FICHAS (no ejecutado) ==');
L.push(`  ${JSON.stringify(plan.totales)}`);
for (const c of crear) L.push(`  crear «${c.nombre}»${c.padre ? ` en ${c.padre}` : ''} (${c.fichas} fichas) id ${c.idTaxonomia}${c.coincide ? '' : ` ⚠ la API daría ${c.idQueDariaLaApiHoy}`}`);
for (const p of propuestas.filter((x) => x.accion === 'revision')) L.push(`  revisión: ${p.productId} «${p.titulo.slice(0, 60)}» ${p.confianza} — ${p.motivo.slice(0, 160)}`);
fs.writeFileSync(path.join(salida, 'taxonomia-resumen.txt'), L.join('\n'));
console.log(L.join('\n'));
console.log(`\nSalida: ${salida}`);
