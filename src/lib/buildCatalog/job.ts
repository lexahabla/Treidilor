/**
 * ============================================================================
 * TREIDILOR - BUILD-CATALOG · EJECUCIÓN EN SEGUNDO PLANO (jobs)
 * ============================================================================
 * Construir el catálogo multi-comerciante (ingesta × redes × keywords,
 * dedupe, categorización, enriquecimiento IA por grupo) es una operación LENTA
 * que puede superar el timeout del proxy (Easy Panel). Este módulo la lanza en
 * segundo plano y persiste el progreso en `build-catalog-job.json` (DATA_DIR /
 * volumen en prod) para que:
 *   - la petición HTTP devuelva AL INMEDIATO (`{ started: true }`);
 *   - el panel consulte el avance con GET sin mantener abierta la petición;
 *   - el proceso sobreviva al cierre de la respuesta HTTP (servidor Node
 *     standalone, no serverless).
 *
 * CORRECCIÓN 30/11/2026 (job atascado «running» desde el 01/11, 8 de 253):
 *   Causa: el job vive en MEMORIA (`activeJobId`) y `buildAndUpsertProducts`
 *   sólo escribía products.json AL FINAL de los 253 grupos. El 01/11 a las
 *   00:51:20Z se lanzó el job; 26 s después (00:51:46Z) se publicó el commit
 *   fc3d0c0 y siguieron 3 más (00:56, 00:58, 01:01Z): cada push a main
 *   redespliega el contenedor (AGENTS.md) y MATA el proceso. Se perdió todo:
 *   los 8 «nuevos» nunca llegaron a products.json (0 fichas con
 *   pipeline_run_at del 01/11), el `finally` nunca se ejecutó (finishedAt
 *   null) y el archivo quedó en «running» para siempre (getBuildCatalogJob
 *   sólo lo reinterpretaba al leer, nunca lo corregía) y sin forma de reanudar
 *   (los grupos sólo existían en memoria).
 *   Corrección:
 *     1. Arriendo (lease) con latido: `owner` (instancia del proceso) +
 *        `heartbeatAt`. Un «running» de otra instancia sin latido reciente
 *        (BUILD_CATALOG_LEASE_MS, 5 min) o sin latido (archivos antiguos) se
 *        marca y PERSISTE como «interrupted».
 *     2. Punto de control: los grupos ordenados se guardan en
 *        `build-catalog-job-groups.json` antes de procesarlos; el job avanza
 *        por TRAMOS y cada tramo se escribe de forma ATÓMICA (una llamada a
 *        `buildAndUpsertProducts` = un `updateCatalog`); `confirmedGroups`
 *        sólo avanza tras la escritura. `resume:true` continúa desde el
 *        último tramo confirmado sin volver a consultar las redes.
 *     3. Idempotente: un tramo repetido (caída entre la escritura y el
 *        latido) reutiliza la identidad por `sourceId`/URL canónica de
 *        `buildSingleProduct` → actualiza, nunca duplica.
 *     4. Reversible: cada tramo real se registra como LOTE en
 *        `abastecimiento-lotes.json` (antes/después) → `revertirLote(clave)`.
 *     5. Un fallo dentro de un tramo no escribe NADA de ese tramo (el error
 *        rechaza antes del `updateCatalog`); el job queda «error» y reanudable.
 *     6. Cancelar deja «cancelled» en disco (antes quedaba «running»).
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataFile } from '../paths';
import { readProductsFromFile, type Product } from '../productStore';
import { extractSourceId, canonicalProductUrl } from '../curation';
import { normalizeSourceId } from '../offerIdentity';
import { calcularCambios, guardarLote } from '../abastecimiento/registroLotes';

export type JobStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'interrupted' | 'error';

export interface BuildCatalogBatchRecord {
  from: number;
  to: number;
  at: string;
  /** Clave del lote reversible (sólo en ejecuciones reales con cambios). */
  lote: string | null;
  created: number;
  updated: number;
}

export interface BuildCatalogJobState {
  id: string;
  status: JobStatus;
  networksQueried: string[];
  rawTotal: number;
  afterQualityFilter: number;
  crossMerchantGroups: number;
  processed: number;
  upserted: number;
  updated: number;
  current: string | null;
  enrich: boolean;
  dryRun: boolean;
  startedAt: string;
  finishedAt: string | null;
  message: string;
  errors: string[];
  report: any | null;
  /** Instancia del proceso que ejecuta el job (arriendo). */
  owner?: string;
  /** Último latido del propietario (ISO). */
  heartbeatAt?: string;
  /** Grupos cuya escritura está CONFIRMADA (punto de reanudación). */
  confirmedGroups?: number;
  /** Tramos confirmados (con su lote reversible). */
  batches?: BuildCatalogBatchRecord[];
  /** ¿Existe punto de control para reanudar? */
  resumable?: boolean;
  resumedFrom?: number | null;
  resumeCount?: number;
}

/** Grupo ordenado tal como lo procesa `buildAndUpsertProducts`. */
type Grupo = any;

export interface PreparedGroups {
  groups: Grupo[];
  networksQueried: string[];
  rawTotal: number;
  afterQualityFilter: number;
  errors: string[];
}

/** Dependencias inyectables (pruebas): por defecto, el pipeline real de build-catalog. */
export interface BuildCatalogDeps {
  prepareGroups?: (onStep: (message: string) => void) => Promise<PreparedGroups>;
  buildBatch?: (groups: Grupo[], dryRun: boolean, enrich: boolean, opts: { onProgress?: (p: any) => void }) => Promise<{ upserted: number; updated: number }>;
}

const JOB_FILE = () => dataFile('build-catalog-job.json');
const GROUPS_FILE = () => dataFile('build-catalog-job-groups.json');
const MAX_ERRORS = 20;

/** Identidad de ESTA instancia del proceso (en Docker el pid es siempre 1: hace falta algo aleatorio). */
const INSTANCE_ID = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;

function leaseMs(): number {
  const raw = Number(process.env.BUILD_CATALOG_LEASE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 5 * 60_000;
}

function batchSize(requested?: number): number {
  const raw = Number(requested ?? process.env.BUILD_CATALOG_BATCH_SIZE);
  return Number.isFinite(raw) && raw >= 1 ? Math.min(50, Math.floor(raw)) : 4;
}

let activeJobId: string | null = null;
let cancelRequested = false;

function emptyState(): BuildCatalogJobState {
  return {
    id: '',
    status: 'idle',
    networksQueried: [],
    rawTotal: 0,
    afterQualityFilter: 0,
    crossMerchantGroups: 0,
    processed: 0,
    upserted: 0,
    updated: 0,
    current: null,
    enrich: true,
    dryRun: false,
    startedAt: '',
    finishedAt: null,
    message: '',
    errors: [],
    report: null,
  };
}

function writeAtomic(file: string, data: unknown): boolean {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmpPath = `${file}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, file);
    return true;
  } catch (error) {
    console.error(`[BuildCatalogJob] Error al guardar ${path.basename(file)}:`, error);
    return false;
  }
}

function writeState(state: BuildCatalogJobState): boolean {
  if (state.status === 'running') {
    state.owner = INSTANCE_ID;
    state.heartbeatAt = new Date().toISOString();
  }
  return writeAtomic(JOB_FILE(), state);
}

function readStateRaw(): BuildCatalogJobState | null {
  try {
    if (!fs.existsSync(JOB_FILE())) return null;
    const parsed = JSON.parse(fs.readFileSync(JOB_FILE(), 'utf-8')) as Partial<BuildCatalogJobState>;
    if (!parsed || !parsed.id) return null;
    return { ...emptyState(), ...parsed } as BuildCatalogJobState;
  } catch (error) {
    console.error('[BuildCatalogJob] Error al leer build-catalog-job.json:', error);
    return null;
  }
}

function readCheckpoint(jobId: string): Grupo[] | null {
  try {
    if (!fs.existsSync(GROUPS_FILE())) return null;
    const parsed = JSON.parse(fs.readFileSync(GROUPS_FILE(), 'utf-8')) as { jobId?: string; groups?: Grupo[] };
    return parsed && parsed.jobId === jobId && Array.isArray(parsed.groups) ? parsed.groups : null;
  } catch {
    return null;
  }
}

/** ¿El «running» del archivo pertenece a un proceso muerto? (no es de esta instancia y el arriendo venció). */
export function isStaleRunning(state: BuildCatalogJobState, now = Date.now()): boolean {
  if (state.status !== 'running') return false;
  if (state.id === activeJobId && state.owner === INSTANCE_ID) return false;
  const beat = Date.parse(state.heartbeatAt ?? '');
  if (!Number.isFinite(beat)) return true; // archivo anterior a la corrección: sin latido
  return now - beat > leaseMs();
}

/**
 * Detecta un job «running» huérfano y PERSISTE su estado real («interrupted»),
 * indicando si se puede reanudar desde el último tramo confirmado.
 */
export function reconcileStaleJob(now = Date.now(), persist = true): BuildCatalogJobState | null {
  const state = readStateRaw();
  if (!state || !isStaleRunning(state, now)) return state;
  const confirmed = state.confirmedGroups ?? 0;
  const checkpoint = readCheckpoint(state.id);
  state.status = 'interrupted';
  state.current = null;
  state.finishedAt = state.heartbeatAt || new Date(now).toISOString();
  state.resumable = Boolean(checkpoint && confirmed < checkpoint.length);
  state.message = state.resumable
    ? `El proceso se detuvo (reinicio o despliegue) tras confirmar ${confirmed} de ${checkpoint!.length} grupo(s). Se puede reanudar desde ahí.`
    : state.confirmedGroups === undefined
      ? `El proceso se detuvo (reinicio o despliegue) con ${state.processed} de ${state.crossMerchantGroups} grupo(s) sólo en memoria: no se escribió nada en el catálogo y no hay punto de control. Hay que lanzarlo de nuevo.`
      : 'El proceso se detuvo y no hay punto de control utilizable: hay que lanzarlo de nuevo.';
  if (persist) writeAtomic(JOB_FILE(), state);
  return state;
}

/** Estado del job; un «running» huérfano se corrige en disco (salvo `persist:false`, sólo lectura). */
export function getBuildCatalogJob(persist = true): BuildCatalogJobState | null {
  return reconcileStaleJob(Date.now(), persist);
}

export function isBuildCatalogJobRunning(): boolean {
  if (activeJobId !== null) return true;
  // Otra instancia con el arriendo vigente también cuenta como «en marcha».
  const state = readStateRaw();
  return Boolean(state && state.status === 'running' && !isStaleRunning(state));
}

export function startBuildCatalogJob(
  options: { enrich?: boolean; dryRun?: boolean; concurrency?: number; resume?: boolean },
  deps: BuildCatalogDeps = {},
): { ok: boolean; state?: BuildCatalogJobState; message?: string; done?: Promise<void> } {
  if (activeJobId) {
    return { ok: false, message: 'Ya hay una construcción de catálogo en marcha. Espera a que termine o deténla.' };
  }
  const previous = reconcileStaleJob();
  if (previous && previous.status === 'running') {
    return { ok: false, message: 'Otra instancia está construyendo el catálogo (arriendo vigente). Espera a que termine o a que venza el arriendo.' };
  }

  let state: BuildCatalogJobState;
  let groups: Grupo[] | null = null;
  if (options.resume) {
    if (!previous || !['interrupted', 'error', 'cancelled'].includes(previous.status)) {
      return { ok: false, message: 'No hay ninguna construcción interrumpida que reanudar.' };
    }
    groups = readCheckpoint(previous.id);
    const confirmed = previous.confirmedGroups ?? 0;
    if (!groups || confirmed >= groups.length) {
      return { ok: false, message: 'La construcción anterior no tiene punto de control reanudable: lánzala de nuevo.' };
    }
    state = {
      ...previous,
      status: 'running',
      finishedAt: null,
      report: null,
      current: null,
      resumable: true,
      resumedFrom: confirmed,
      resumeCount: (previous.resumeCount ?? 0) + 1,
      message: `Reanudando desde el grupo ${confirmed + 1} de ${groups.length}…`,
    };
  } else {
    state = {
      ...emptyState(),
      id: new Date().toISOString(),
      status: 'running',
      enrich: options.enrich !== false,
      dryRun: options.dryRun === true,
      startedAt: new Date().toISOString(),
      message: 'Construyendo catálogo multi-comerciante… (iniciado)',
      confirmedGroups: 0,
      batches: [],
      resumedFrom: null,
      resumeCount: 0,
    };
  }

  activeJobId = state.id;
  cancelRequested = false;
  writeState(state);

  const done = runJob(state, batchSize(options.concurrency), groups, deps);
  return { ok: true, state, done };
}

export function cancelBuildCatalogJob(): { ok: boolean; message: string } {
  if (!activeJobId) {
    return { ok: false, message: 'No hay ninguna construcción de catálogo en marcha.' };
  }
  cancelRequested = true;
  const state = readStateRaw();
  if (state) {
    state.message = 'Deteniendo tras el tramo en curso…';
    writeState(state);
  }
  return { ok: true, message: 'Se ha pedido detener la construcción del catálogo.' };
}

/** Pipeline real (red → calidad → dedupe → categorías → HSR → orden). Import dinámico: evita el ciclo con la ruta. */
async function defaultPrepareGroups(onStep: (message: string) => void): Promise<PreparedGroups> {
  const bc = await import('../../pages/api/v1/products/build-catalog');
  const { canonicalProducts, networksQueried, errors } = await bc.ingestAllNetworks();
  onStep(`Ingestadas ${canonicalProducts.length} producto(s) de ${networksQueried.length} red(es).`);
  const qualityProducts = bc.qualityFilter(canonicalProducts, {});
  onStep(`${qualityProducts.length} de ${canonicalProducts.length} producto(s) pasan el filtro de calidad.`);
  const groups = bc.deduplicateCrossMerchant(qualityProducts);
  onStep(`${groups.length} grupo(s) cross-merchant tras deduplicar.`);
  const { categorizedGroups, uncategorized } = await bc.autoCategorize(groups);
  onStep(`${categorizedGroups.length - uncategorized} grupo(s) categorizado(s), ${uncategorized} sin categoría.`);
  const sorted = bc.smartSort(bc.detectHSR(categorizedGroups));
  return { groups: sorted, networksQueried, rawTotal: canonicalProducts.length, afterQualityFilter: qualityProducts.length, errors };
}

async function defaultBuildBatch(groups: Grupo[], dryRun: boolean, enrich: boolean, opts: { onProgress?: (p: any) => void }) {
  const bc = await import('../../pages/api/v1/products/build-catalog');
  return bc.buildAndUpsertProducts(groups, dryRun, enrich, opts);
}

/** ¿La ficha pertenece a alguno de los grupos del tramo? (misma identidad que buildSingleProduct). */
function batchOwnership(groups: Grupo[]): (p: Product) => boolean {
  const ids = new Set<string>();
  const urls = new Set<string>();
  for (const g of groups) {
    for (const c of [g?.canonical, ...(Array.isArray(g?.variants) ? g.variants : [])]) {
      if (!c) continue;
      const sid = normalizeSourceId(String(c.externalId ?? '')) || normalizeSourceId(extractSourceId({ sourceId: c.externalId, affiliateUrl: c.affiliateUrl } as any));
      if (sid) ids.add(sid);
      const u = canonicalProductUrl(c.affiliateUrl || '');
      if (u) urls.add(u);
    }
  }
  return (p: Product) => {
    const sid = normalizeSourceId(extractSourceId(p as any));
    if (sid && ids.has(sid)) return true;
    const u1 = canonicalProductUrl((p as any).affiliateUrl || '');
    const u2 = canonicalProductUrl((p as any).buyNowUrl || '');
    return Boolean((u1 && urls.has(u1)) || (u2 && urls.has(u2)));
  };
}

async function runJob(state: BuildCatalogJobState, size: number, resumeGroups: Grupo[] | null, deps: BuildCatalogDeps): Promise<void> {
  const prepare = deps.prepareGroups ?? defaultPrepareGroups;
  const buildBatch = deps.buildBatch ?? defaultBuildBatch;
  try {
    let groups = resumeGroups;
    if (!groups) {
      const prepared = await prepare((message) => { state.message = message; writeState(state); });
      groups = prepared.groups;
      state.networksQueried = prepared.networksQueried;
      state.rawTotal = prepared.rawTotal;
      state.afterQualityFilter = prepared.afterQualityFilter;
      state.errors = prepared.errors.slice(0, MAX_ERRORS);
      state.crossMerchantGroups = groups.length;
      // Punto de control ANTES de escribir nada en el catálogo.
      if (!writeAtomic(GROUPS_FILE(), { jobId: state.id, savedAt: new Date().toISOString(), groups })) {
        throw new Error('No se pudo guardar el punto de control de los grupos.');
      }
      state.resumable = true;
      state.message = `${groups.length} grupo(s) listos. Procesando por tramos de ${size}…`;
      writeState(state);
    }
    if (cancelRequested) throw new Error('cancelled');

    const total = groups.length;
    for (let from = state.confirmedGroups ?? 0; from < total; from += size) {
      const to = Math.min(total, from + size);
      const slice = groups.slice(from, to);
      const esMia = batchOwnership(slice);
      // Lectura previa en el MISMO tick que la de buildAndUpsertProducts.
      const before = state.dryRun ? [] : readProductsFromFile();
      const res = await buildBatch(slice, state.dryRun, state.enrich, {
        onProgress: (p: any) => {
          state.current = p.current ?? null;
          state.processed = from + (p.processed ?? 0);
          writeState(state); // latido
        },
      });
      // La escritura del tramo ya está hecha (atómica): se registra el lote y SÓLO entonces avanza la confirmación.
      let lote: string | null = null;
      let created = res.upserted;
      let updatedCount = res.updated;
      if (!state.dryRun) {
        const cambios = calcularCambios(before, readProductsFromFile(), esMia);
        created = cambios.filter((c) => c.antes === null).length;
        updatedCount = cambios.length - created;
        if (cambios.length) {
          lote = `bc-${state.id.replace(/[^0-9]/g, '').slice(0, 14)}-${from}-${to}`;
          const ahora = new Date().toISOString();
          guardarLote({
            clave: lote, origen: 'build-catalog', estado: 'aplicado', creadoEn: ahora, actualizadoEn: ahora,
            dia: ahora.slice(0, 10), candidatos: [], resultados: cambios.map((c) => ({ clave: c.productId, resultado: c.antes ? 'updated' : 'created', productId: c.productId, motivos: [] })),
            cambios, copias: [], auditoria: [{ en: ahora, accion: 'aplicar', detalle: `build-catalog ${state.id} grupos ${from}-${to}` }],
          });
        }
      }
      state.upserted += created;
      state.updated += updatedCount;
      state.confirmedGroups = to;
      state.processed = to;
      state.batches = [...(state.batches ?? []), { from, to, at: new Date().toISOString(), lote, created, updated: updatedCount }].slice(-500);
      state.message = `Procesados ${to} de ${total} grupo(s) (${state.upserted} nuevos, ${state.updated} actualizados).`;
      writeState(state);
      if (cancelRequested && to < total) throw new Error('cancelled');
    }

    state.status = 'done';
    state.resumable = false;
    state.message = `Construcción terminada: ${state.upserted} producto(s) nuevo(s), ${state.updated} actualizado(s).`;
  } catch (error: any) {
    if (error?.message === 'cancelled') {
      state.status = 'cancelled';
    } else {
      state.status = 'error';
      state.errors = [...state.errors, String(error?.message || error)].slice(-MAX_ERRORS);
      state.message = `Error al construir el catálogo (nada escrito del tramo fallido; reanudable desde el grupo ${(state.confirmedGroups ?? 0) + 1}): ${error?.message || error}`;
      console.error('[BuildCatalogJob] Error en el job:', error);
    }
  } finally {
    state.current = null;
    state.finishedAt = new Date().toISOString();
    state.resumable = state.status !== 'done' && Boolean(readCheckpoint(state.id)) && (state.confirmedGroups ?? 0) < state.crossMerchantGroups;
    state.report = {
      success: state.status === 'done',
      networksQueried: state.networksQueried,
      rawTotal: state.rawTotal,
      afterQualityFilter: state.afterQualityFilter,
      crossMerchantGroups: state.crossMerchantGroups,
      upserted: state.upserted,
      updated: state.updated,
      errors: state.errors,
      durationMs: Date.now() - new Date(state.startedAt).getTime(),
    };
    if (state.status === 'cancelled') {
      state.message = `Construcción detenida tras ${state.confirmedGroups ?? 0} de ${state.crossMerchantGroups} grupo(s). Se puede reanudar.`;
    }
    writeAtomic(JOB_FILE(), state);
    activeJobId = null;
    cancelRequested = false;
  }
}
