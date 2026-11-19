#!/usr/bin/env node
/**
 * ANALIZADOR ÚNICO de los datos reales extraídos (D01, D03, D04, D06). Solo LEE archivos locales fuera del repositorio; no escribe nada, no usa red y NO imprime contenido:
 * solo recuentos, cobertura y la lista EXACTA de lo que falta (campo × cuántas fichas), sin rellenar nada artificialmente.
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/analizar-datos-reales.mjs --min <extraccion-min.json> [--d34 <datos-d03-d04.json>] [--ex16 <informe.json> --ex18 <informe.json>]
 * Consume:
 *   · `extraccion-min.json`  (Agente 04, D06 y apoyo de D01): se valida su forma, se mide la presencia de cada campo que usan los agentes y se delega en `catalog-diagnostics.mjs` (redes, categorías, precios).
 *   · `datos-d03-d04.json`   (D03 precios y D04 analítica/portada): historial y observaciones por ficha frente a los mínimos del Agente 05 (≥ 2 puntos de historial; ≥ 3 lecturas verificadas),
 *                            meses de analítica con métricas, estructura de la portada.
 *   · informes ex-16/ex-18   (opcionales): se delega en `compare-informes-calidad.mjs` (solo con `informe-calidad/1` con detalle).
 * Código de salida: 0 = todo lo necesario está presente · 1 = faltan campos o datos (el informe dice cuáles) · 2 = uso incorrecto / archivo no admitido.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opc = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const salir = (m, c = 2) => { console.error(m); process.exit(c); };
if (!opc('min')) salir('Uso: analizar-datos-reales.mjs --min <extraccion-min.json> [--d34 <datos-d03-d04.json>] [--ex16 <informe.json> --ex18 <informe.json>]');
const fuera = (f) => { const r = path.resolve(f); if (r.toLowerCase().startsWith(RAIZ.toLowerCase() + path.sep)) salir(`«${path.basename(f)}» está dentro del repositorio: los datos reales deben estar FUERA.`); if (!fs.existsSync(r) || !fs.statSync(r).isFile()) salir(`No existe «${path.basename(f)}».`); return r; };
const leer = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return salir(`«${path.basename(f)}» no es JSON válido.`); } };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const informe = { esquema: 'diagnostico-datos-reales/1', faltantes: [], avisos: [] };
const falta = (area, campo, detalle) => informe.faltantes.push({ area, campo, detalle });

/* D06 / D01 · extracción mínima */
const rMin = fuera(opc('min')); const min = leer(rMin);
const productos = Array.isArray(min) ? min : Array.isArray(min?.productos) ? min.productos : null;
if (!productos) salir('extraccion-min.json no contiene una lista «productos».');
const CAMPOS_MIN = { id: 'identificador', title: 'título', category: 'categoría (texto)', category_id: 'categoría (id)', price: 'precio', currency: 'moneda', merchant: 'comercio', network: 'red', lastPriceSync: 'última sincronización de precio', inStock: 'disponibilidad' };
const tiene = (p, k) => p && p[k] !== undefined && p[k] !== null && String(p[k]).trim() !== '';
const presencia = Object.fromEntries(Object.keys(CAMPOS_MIN).map((k) => [k, productos.filter((p) => tiene(p, k)).length]));
informe.extraccion_min = { fichas: productos.length, categorias_incluidas: Array.isArray(min?.categorias) ? min.categorias.length : 0, presencia_por_campo: Object.fromEntries(Object.entries(presencia).map(([k, n]) => [k, { fichas: n, porcentaje: pct(n, productos.length) }])) };
if (!productos.length) falta('D06', 'productos', 'la extracción no trae ninguna ficha');
for (const k of ['id', 'title', 'price', 'currency']) if (productos.length && presencia[k] < productos.length) falta('D06', k, `${productos.length - presencia[k]} de ${productos.length} fichas sin «${CAMPOS_MIN[k]}»`);
if (productos.length && presencia.category + presencia.category_id === 0) falta('D06', 'category|category_id', 'ninguna ficha trae categoría: no se pueden proponer categorías (C1)');
if (productos.length && presencia.lastPriceSync === 0) falta('D06', 'lastPriceSync', 'ninguna ficha trae fecha de sincronización: el estado del precio (C2) saldrá «sin_verificar»');
if (!(Array.isArray(min?.categorias) && min.categorias.length)) informe.avisos.push('La extracción no incluye categorías: C1 usará las categorías POR DEFECTO (propuestas menos fiables).');
if (presencia.network < productos.length) informe.avisos.push(`${productos.length - presencia.network} fichas sin red explícita: C4 las resolverá por señales (el diagnóstico lo cuantifica).`);

/* D03 / D04 · precios, analítica y portada */
if (opc('d34')) {
  const d = leer(fuera(opc('d34')));
  if (d?.esquema !== 'datos-reales-min/2' || !Array.isArray(d.precios) || !d.fuentes || typeof d.fuentes !== 'object') salir('datos-d03-d04.json no tiene el esquema «datos-reales-min/2» con «fuentes» y la lista «precios».');
  informe.fuentes_origen = d.fuentes;
  for (const [fuente, estado] of Object.entries(d.fuentes)) if (!['ok'].includes(estado?.estado)) falta(fuente === 'analytics-months.json' ? 'D04' : fuente === 'home-layout.json' ? 'D04' : 'D03', fuente, `fuente de origen «${estado?.estado ?? 'desconocido'}»${estado?.detalle ? ` (${estado.detalle})` : ''}: su diagnóstico NO está completo${estado?.estado === 'ausente' ? ' (ausencia: puede ser legítima, pero no hay datos)' : ''}`);
  const ids = new Set(productos.map((p) => String(p.id)));
  const conHist = d.precios.filter((p) => p.history?.length >= 2); const conObs = d.precios.filter((p) => (p.observations ?? []).filter((o) => o.verifiedAt).length >= 3);
  informe.d03_precios = { fichas_con_historial_o_observaciones: d.precios.length, con_historial_de_2_o_mas_puntos: conHist.length, con_3_o_mas_lecturas_verificadas: conObs.length, ids_que_no_estan_en_la_extraccion: d.precios.filter((p) => !ids.has(String(p.id))).length, fichas_de_la_extraccion_sin_ningun_dato_de_precio: Math.max(0, productos.length - d.precios.filter((p) => ids.has(String(p.id))).length) };
  if (!d.precios.length) falta('D03', 'precios', 'ninguna ficha tiene historial ni observaciones: el Agente 05 no tiene nada que comparar');
  else { if (!conHist.length) falta('D03', 'history', 'ninguna ficha tiene 2 o más puntos de historial'); if (!conObs.length) falta('D03', 'observations.verifiedAt', 'ninguna ficha tiene 3 lecturas verificadas (mínimo del Agente 05 para afirmar una bajada)'); }
  const meses = Array.isArray(d.analitica) ? d.analitica : []; const conMetricas = meses.filter((m) => m && typeof m.metrics === 'object' && Object.keys(m.metrics).length);
  informe.d04_analitica = { meses: meses.length, meses_con_metricas: conMetricas.length, meses_con_top_productos: meses.filter((m) => Array.isArray(m.topProductos) && m.topProductos.length).length, claves_de_metricas: [...new Set(conMetricas.flatMap((m) => Object.keys(m.metrics)))].slice(0, 30) };
  if (!meses.length) falta('D04', 'analitica', 'no hay meses de analítica (¿analytics-months.json ausente?)'); else if (!conMetricas.length) falta('D04', 'metrics', 'los meses no traen métricas numéricas');
  const bloques = Array.isArray(d.portada?.publicada?.blocks) && d.portada.publicada.blocks.length ? d.portada.publicada.blocks : Array.isArray(d.portada?.borrador?.blocks) ? d.portada.borrador.blocks : [];
  informe.d04_portada = { presente: Boolean(d.portada), activada: d.portada?.activada === true, publicada: Boolean(d.portada?.publicada), bloques: bloques.length, bloques_con_referencias: bloques.filter((b) => Array.isArray(b.refs) && b.refs.length).length };
  if (!d.portada) { if (d.fuentes['home-layout.json']?.estado === 'ok') falta('D04', 'portada', 'no hay estructura de portada'); } else if (!bloques.length) falta('D04', 'blocks', 'la portada no trae bloques');
} else informe.avisos.push('Sin --d34: no se analizan D03 ni D04.');

/* D06 · diagnósticos del Agente 04 sobre la extracción y comparación ex-16/ex-18 */
const hijo = (script, argv) => spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', path.join('scripts', script), ...argv], { cwd: RAIZ, encoding: 'utf8', timeout: 120000, env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
const tmpDiag = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'), 'tai-diag-'));
const dg = hijo('catalog-diagnostics.mjs', [rMin, '--out', path.join(tmpDiag, 'diagnostico.json')]);
fs.rmSync(tmpDiag, { recursive: true, force: true });
informe.diagnostico_agente_04 = dg.status === 0 ? { ejecutado: true, resumen: dg.stdout.split('\n').filter(Boolean).slice(0, 12) } : { ejecutado: false, motivo: String(dg.stderr || dg.stdout).split('\n')[0].slice(0, 200) };
if (!informe.diagnostico_agente_04.ejecutado) falta('D06', 'diagnostico', informe.diagnostico_agente_04.motivo);
if (opc('ex16') || opc('ex18')) {
  if (!(opc('ex16') && opc('ex18'))) falta('D06', 'ex-16/ex-18', 'se necesitan los DOS informes para compararlos');
  else { const c = hijo('compare-informes-calidad.mjs', [fuera(opc('ex16')), fuera(opc('ex18'))]); informe.comparacion_ex16_ex18 = c.status === 0 ? { ejecutada: true, resumen: c.stdout.split('\n').filter(Boolean).slice(0, 12) } : { ejecutada: false, motivo: String(c.stderr || c.stdout).split('\n')[0].slice(0, 200) }; if (c.status !== 0) falta('D06', 'ex-16/ex-18', informe.comparacion_ex16_ex18.motivo); }
} else informe.avisos.push('Sin informes ex-16/ex-18: no se hace la comparación (opcional).');

informe.listo = informe.faltantes.length === 0;
console.log(JSON.stringify(informe, null, 2));
process.exit(informe.listo ? 0 : 1);
