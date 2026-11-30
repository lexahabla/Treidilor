/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · SIMULACIÓN DEL CIRCUITO COMPLETO SOBRE COPIAS
 * ==============================================================================
 * Uso (desde treidilor_web):
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs \
 *        scripts/abastecimiento-simular.mjs --origen <carpeta con copias de datos> [--clasificador catalogo] [--real]
 *
 * SIEMPRE copia los JSON de `--origen` a una carpeta temporal NUEVA (os.tmpdir) y
 * apunta TRADYLOR_DATA_DIR allí: los originales nunca se modifican. Sin red, sin
 * IA (se borran las claves de IA del entorno del proceso).
 *   1. «Construir catálogo»: detecta y persiste el job atascado («running» → «interrupted»).
 *   2. Candidatos desde affiliate-catalog.json (recuento por estado/red/mercado/motivo).
 *   3. Lote del día en SIMULACIÓN con la política por defecto (bloqueado: interruptores apagados).
 *   4. Con `--real`: en la COPIA enciende interruptor + política, importa (≤ límite), repite
 *      (idempotente, sin duplicados) y revierte el lote.
 * `--clasificador catalogo`: clasificación PROVISIONAL por las categorías existentes
 * (sólo simulación) mientras no se integre `clasificarProducto` del Grupo 1.
 * ==============================================================================
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const origen = arg('origen');
if (!origen || !fs.existsSync(origen)) {
  console.error('Indica --origen <carpeta con copias de los datos> (no se usa nunca la carpeta de datos real).');
  process.exit(2);
}
const destino = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-abast-sim-'));
for (const f of fs.readdirSync(origen)) if (f.endsWith('.json')) fs.copyFileSync(path.join(origen, f), path.join(destino, f));
process.env.TRADYLOR_DATA_DIR = destino;
process.env.TRADYLOR_IMAGES_DIR = path.join(destino, 'images');
for (const k of Object.keys(process.env)) if (/_API_KEY$|^TEXT_AI_PROVIDER$|^IMAGE_AI_PROVIDER$/.test(k)) delete process.env[k];
delete process.env.CATALOG_AUTOIMPORT_ENABLED;

const job = await import('../src/lib/buildCatalog/job.ts');
const lotes = await import('../src/lib/abastecimiento/lotes.ts');
const reg = await import('../src/lib/abastecimiento/registroLotes.ts');
const { politicaPorDefecto } = await import('../src/lib/abastecimiento/politica.ts');
const { clasificadorPorCatalogo } = await import('../src/lib/abastecimiento/clasificacion.ts');
const { readProductsFromFile } = await import('../src/lib/productStore.ts');

console.log(`Datos de trabajo (copia): ${destino}`);
const antesJob = JSON.parse(fs.existsSync(path.join(destino, 'build-catalog-job.json')) ? fs.readFileSync(path.join(destino, 'build-catalog-job.json'), 'utf8') : 'null');
const despuesJob = job.getBuildCatalogJob();
console.log('\n[1] Construir catálogo:', antesJob?.status, '→', despuesJob?.status, '|', despuesJob?.message);

const clasificar = arg('clasificador') === 'catalogo' ? await clasificadorPorCatalogo() : undefined;
const cands = await lotes.calcularCandidatos({ clasificar });
lotes.guardarCandidatos(cands.candidatos, { clasificadorDisponible: cands.clasificadorDisponible || Boolean(clasificar) });
console.log('\n[2] Candidatos:', JSON.stringify({ total: cands.resumen.total, porEstado: cands.resumen.porEstado, porRed: cands.resumen.porRed, porMercado: cands.resumen.porMercado }, null, 1));
console.log('Motivos:', JSON.stringify(cands.resumen.porMotivo, null, 1));

const sim = await lotes.ejecutarLote('simulacion', { clasificar });
console.log('\n[3] Simulación (política por defecto):', sim.mensaje, '| bloqueos reales:', sim.bloqueos.join(', '));
console.log('Selección:', sim.seleccion.map((s) => `${s.clave} → ${s.categoriaId} (${s.simulacion})`));
console.log('Excluidos:', sim.excluidos);

if (args.includes('--real')) {
  const n0 = readProductsFromFile().length;
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  const politica = { ...politicaPorDefecto(), autoimportacion: true, autopublicacion: true };
  const r1 = await lotes.ejecutarLote('real', { clasificar, politica }, 'simulacion-local');
  const n1 = readProductsFromFile().length;
  const r2 = await lotes.ejecutarLote('real', { clasificar, politica }, 'simulacion-local');
  const n2 = readProductsFromFile().length;
  console.log(`\n[4] Real en la COPIA: ${r1.mensaje} (${n0} → ${n1} fichas). Repetición: ${r2.mensaje} (${n2} fichas).`);
  const rev = reg.revertirLote(r1.clave, 'simulacion-local');
  console.log(`Reversión: ${rev.mensaje} → ${readProductsFromFile().length} fichas.`);
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
}
console.log(`\nCopia de trabajo conservada para inspección: ${destino}`);
