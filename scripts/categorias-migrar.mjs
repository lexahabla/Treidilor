#!/usr/bin/env node
/**
 * ==============================================================================
 * TREIDILOR — MIGRACIÓN V2 A LAS 7 CATEGORÍAS (simulación por defecto; reversible)
 * ==============================================================================
 * Reutiliza SOLO lo existente: clasificador de la taxonomía (`clasificarProducto`), creación de categorías con id ESTABLE
 * (`crearCategoriaAutomatizada` → `createCategory({ id })`) y asignación optimista y atómica (`asignarCategoriasAutomatizado`, que
 * no pisa un cambio ajeno y deja registro en `automation-writes.jsonl`). No borra nada.
 *
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/categorias-migrar.mjs --datos <carpeta> [--aplicar] [--salida <carpeta>]
 *   node … scripts/categorias-migrar.mjs --datos <carpeta> --revertir <reversion.json> [--retirar-vacias]
 *
 * Plan: cada ficha se clasifica; solo `segura`/`probable` con categoría se trasladan (raíz + subcategoría de nivel 2; la web admite un
 * nivel de subcategoría). `dudosa` y `sin_clasificar` NO se tocan. Se crean solo las categorías que recibirán ≥ 1 ficha.
 * Redirecciones: `categorias-redirecciones.json` con las 11 antiguas → su nodo; ACTIVA solo si la antigua queda vacía y el destino tiene
 * fichas (la redirección real la decide además el middleware en cada petición).
 * Reversión: restaura los campos de categoría SOLO de las fichas que siguen exactamente como las dejó la migración (conserva cambios
 * legítimos posteriores), desactiva las redirecciones y, con `--retirar-vacias`, retira las categorías creadas por la migración que estén vacías.
 * En producción se ejecuta DENTRO del contenedor de la web con `-u 1000:1000` (nunca como root) y con copia previa.
 * ==============================================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const flag = (n) => process.argv.includes(`--${n}`);
const datos = arg('datos'); if (!datos || !fs.existsSync(path.join(datos, 'products.json'))) { console.error('Uso: --datos <carpeta con products.json y categories.json>'); process.exit(2); }
process.env.TRADYLOR_DATA_DIR = path.resolve(datos);
const salida = path.resolve(arg('salida') ?? path.join(datos, 'migracion-categorias'));
const ahora = new Date().toISOString(); const marca = ahora.replace(/[-:]/g, '').slice(0, 15);

const { clasificarProducto } = await import('../src/lib/taxonomia/clasificar.ts');
const { TAXONOMIA, nodoPorId } = await import('../src/lib/taxonomia/arbol.ts');
const { getCategories, getCategoryById, writeCategories, invalidateCategoriesCache } = await import('../src/lib/categories.ts');
const { crearCategoriaAutomatizada, asignarCategoriasAutomatizado } = await import('../src/lib/automationCatalogWrite.ts');
const { ARCHIVO_REDIRECCIONES } = await import('../src/lib/taxonomia/redirecciones.ts');
const leerProductos = () => JSON.parse(fs.readFileSync(path.join(datos, 'products.json'), 'utf8'));
const escribirAtomico = (f, texto) => { const tmp = `${f}.tmp-${process.pid}`; fs.writeFileSync(tmp, texto); fs.renameSync(tmp, f); };
const CLIENTE = 'migracion-categorias-v2';
const CAMPOS = (p) => ({ category: p.category ?? '', category_id: p.category_id ?? null, subcategory_id: p.subcategory_id ?? null });
const AUSENTE = '__ausente__';
/** Valor ORIGINAL exacto de los campos de categoría, incluida la ausencia de la clave (para una reversión byte a byte). */
const ORIGINAL = (p) => Object.fromEntries(['category', 'category_id', 'subcategory_id'].map((k) => [k, k in p ? p[k] : AUSENTE]));
const nivel2 = (id) => { let n = id ? nodoPorId(id) : null; while (n && n.nivel > 2) n = nodoPorId(n.padre); return n && n.nivel === 2 ? n : null; };

/* ── REVERSIÓN ─────────────────────────────────────────────────────────────── */
const rev = arg('revertir');
if (rev) {
  const R = JSON.parse(fs.readFileSync(rev, 'utf8')); const P = leerProductos(); let restauradas = 0; const conservadas = [];
  const porId = new Map(R.fichas.map((x) => [x.productId, x]));
  const Q = P.map((p) => { const x = porId.get(String(p.id)); if (!x) return p;
    if (JSON.stringify(CAMPOS(p)) !== JSON.stringify(x.despues)) { conservadas.push(p.id); return p; } // cambiada después: se conserva
    restauradas += 1; const q = { ...p }; for (const [k, v] of Object.entries(x.original)) { if (v === AUSENTE) delete q[k]; else q[k] = v; } return q; });
  escribirAtomico(path.join(datos, 'products.json'), JSON.stringify(Q, null, 2));
  const fr = path.join(datos, ARCHIVO_REDIRECCIONES); if (fs.existsSync(fr)) { const m = JSON.parse(fs.readFileSync(fr, 'utf8')); for (const e of m.entradas ?? []) e.activa = false; m.actualizadoEn = ahora; escribirAtomico(fr, JSON.stringify(m, null, 2)); }
  let retiradas = 0;
  if (flag('retirar-vacias')) { invalidateCategoriesCache(); const usadas = new Set(Q.flatMap((p) => [p.category_id, p.subcategory_id]).filter(Boolean)); const cats = getCategories();
    const fuera = new Set(R.categoriasCreadas.filter((id) => !usadas.has(id) && !cats.some((c) => c.parentId === id && usadas.has(c.id))));
    if (fuera.size) { writeCategories(cats.filter((c) => !fuera.has(c.id))); retiradas = fuera.size; } }
  console.log(`REVERSION_OK fichas restauradas ${restauradas} · conservadas por cambios posteriores ${conservadas.length} · redirecciones desactivadas · categorías vacías retiradas ${retiradas}`);
  process.exit(0);
}

/* ── PLAN ──────────────────────────────────────────────────────────────────── */
const P = leerProductos();
const plan = []; const sinCambio = [];
for (const p of P) {
  const r = clasificarProducto({ titulo: String(p.title ?? ''), categoriaOrigen: p.category ?? null, subcategoriaOrigen: null, categoryId: p.subcategory_id || p.category_id || null, red: p.network ?? null, marca: p.brand ?? null, atributos: p.specs ?? undefined });
  const sub = nivel2(r.subcategoriaId ?? r.familiaId);
  if ((r.confianza === 'segura' || r.confianza === 'probable') && r.categoriaId) plan.push({ productId: String(p.id), titulo: String(p.title ?? '').slice(0, 80), confianza: r.confianza, categoryId: r.categoriaId, subcategoryId: sub?.id ?? null, antes: CAMPOS(p) });
  else sinCambio.push({ productId: String(p.id), titulo: String(p.title ?? '').slice(0, 80), confianza: r.confianza, motivo: r.motivo.slice(0, 120) });
}
const necesarias = new Set(plan.flatMap((x) => [x.categoryId, x.subcategoryId]).filter(Boolean));
const crear = TAXONOMIA.filter((n) => n.nivel <= 2 && necesarias.has(n.id) && !getCategoryById(n.id)).sort((a, b) => a.nivel - b.nivel);
const legado = TAXONOMIA.flatMap((n) => (n.legado ?? []).map((l) => ({ desde: l, hacia: n.id })));
fs.mkdirSync(salida, { recursive: true });
const resumen = { fecha: ahora, fichas: P.length, trasladar: plan.length, porConfianza: plan.reduce((m, x) => ({ ...m, [x.confianza]: (m[x.confianza] ?? 0) + 1 }), {}), sinCambio: sinCambio.length, categoriasACrear: crear.map((n) => `${n.id} «${n.nombre}»`), legado };
fs.writeFileSync(path.join(salida, `plan-${marca}.json`), JSON.stringify({ resumen, plan, sinCambio }, null, 2));
console.log(`PLAN fichas ${P.length} · trasladar ${plan.length} ${JSON.stringify(resumen.porConfianza)} · sin cambio ${sinCambio.length} · categorías a crear ${crear.length}`);
for (const x of sinCambio) console.log(`  · sin cambio: ${x.productId} «${x.titulo}» (${x.confianza})`);
if (!flag('aplicar')) { console.log(`SIMULACION: no se ha escrito nada. Plan en ${salida}`); process.exit(0); }

/* ── APLICAR ───────────────────────────────────────────────────────────────── */
const copia = path.join(salida, `copia-${marca}`); fs.mkdirSync(copia, { recursive: true });
for (const f of ['products.json', 'categories.json', ARCHIVO_REDIRECCIONES]) if (fs.existsSync(path.join(datos, f))) fs.copyFileSync(path.join(datos, f), path.join(copia, f));
const creadas = [];
for (const n of crear) {
  const r = crearCategoriaAutomatizada({ nombre: n.nombre, padre: n.padre, id: n.id, clave: `v2-crear-${marca}-${n.id}`.slice(0, 80) }, CLIENTE);
  if (!r.ok) { console.error(`FALLO creando ${n.id}: ${r.message} (copia en ${copia}; nada asignado)`); process.exit(3); }
  if (!r.existente) creadas.push(r.categoria.id); if (r.categoria.id !== n.id) { console.error(`FALLO: ${n.id} se creó como ${r.categoria.id}`); process.exit(3); }
}
const aplicadas = []; const omitidas = [];
for (let i = 0; i < plan.length; i += 200) {
  const lote = plan.slice(i, i + 200).map((x) => ({ productId: x.productId, categoryId: x.categoryId, subcategoryId: x.subcategoryId, antes: { category_id: x.antes.category_id } }));
  const r = asignarCategoriasAutomatizado({ asignaciones: lote, clave: `v2-asignar-${marca}-${i / 200}` }, CLIENTE);
  if (!r.ok) { console.error(`FALLO asignando: ${r.message}`); process.exit(4); } aplicadas.push(...r.aplicadas); omitidas.push(...r.omitidas);
}
const Pd = leerProductos(); const porId = new Map(Pd.map((p) => [String(p.id), p]));
const originales = new Map(P.map((p) => [String(p.id), ORIGINAL(p)]));
const reversion = { fecha: ahora, cliente: CLIENTE, categoriasCreadas: creadas, fichas: aplicadas.map((a) => ({ productId: a.productId, original: originales.get(a.productId), antes: a.antes, despues: CAMPOS(porId.get(a.productId)) })) };
const fRev = path.join(salida, `reversion-${marca}.json`); fs.writeFileSync(fRev, JSON.stringify(reversion, null, 2));
const fichas = (id) => Pd.filter((p) => p.category_id === id || p.subcategory_id === id).length;
const entradas = legado.map((e) => ({ ...e, activa: Boolean(getCategoryById(e.desde)) && fichas(e.desde) === 0 && fichas(e.hacia) > 0 && e.desde !== e.hacia, motivo: 'migracion-v2' }));
escribirAtomico(path.join(datos, ARCHIVO_REDIRECCIONES), JSON.stringify({ version: 1, actualizadoEn: ahora, entradas }, null, 2));
console.log(`APLICADO categorías creadas ${creadas.length} · fichas trasladadas ${aplicadas.length} · omitidas ${omitidas.length}${omitidas.length ? ' ' + JSON.stringify(omitidas.slice(0, 5)) : ''} · redirecciones activas ${entradas.filter((e) => e.activa).length}/${entradas.length}`);
console.log(`COPIA ${copia} · REVERSION ${fRev}`);
