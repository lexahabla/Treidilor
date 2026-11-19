/**
 * PLAN DE REFRESCO DE PRECIOS por lotes (C2 / Agente 05). Función PURA: no consulta ninguna API, no escribe nada y no ejecuta el refresco; solo calcula QUÉ fichas necesitan lectura, en qué lotes y a qué
 * ritmo, respetando los límites del servicio único de actualización (`offerRefresh.ts`: `batchSize` y `maxPerDay` por fuente).
 *
 * Reglas:
 *  · Una ficha necesita refresco si su estado de precio (`priceStatusOf`) es `pendiente_actualizacion` o `error_obtencion`. Las demás no se tocan.
 *  · Sin red (o sin identificador reconsultable) NO entra: se declara `sin_red` / `sin_fuente` (primero se repara el origen; el refresco no inventa datos).
 *  · Orden estable: nunca verificadas primero, luego las más antiguas, desempate por identificador (reproducible entre ejecuciones).
 *  · Los lotes respetan `batchSize`; los días estimados salen de `maxPerDay`. Las fuentes de pago exigen autorización expresa antes de ejecutar (`requiereAutorizacion`).
 *  · Protección de datos enriquecidos: el refresco solo puede escribir los campos de OFERTA (`CAMPOS_ESCRIBIBLES`); los editoriales (`CAMPOS_PROTEGIDOS`) no se tocan.
 *  · Una lectura nueva es UNA observación: la señal de bajada confirmada exige `MIN_LECTURAS_VERIFICADAS` lecturas verificadas (regla del Agente 05); el historial no verificado no cuenta como evidencia.
 */
import { priceStatusOf } from './priceStatus';
import { detectNetworkId } from './productNetwork';

type Any = Record<string, any>;
export const MIN_LECTURAS_VERIFICADAS = 3;
export const CAMPOS_ESCRIBIBLES = Object.freeze(['price', 'originalPrice', 'currency', 'inStock', 'lastPriceSync', 'priceHistory', 'extra.refresh', 'extra.observations', 'extra.priceReading']);
export const CAMPOS_PROTEGIDOS = Object.freeze(['title', 'title_short', 'description', 'category', 'category_id', 'subcategory_id', 'brand', 'normalized_tags', 'image', 'gallery', 'pros', 'cons', 'verdict', 'techSheet', 'affiliateUrl', 'buyNowUrl']);

/** `creditosPorConsulta`: coste conocido en créditos (Amazon ≈ 5 por consulta de ScraperAPI según offerRefresh.ts); `null` = fuente sin créditos conocidos (gratuita o sin dato: no se inventa un coste). `maxIntentos`: reintentos por ficha del servicio (3 por defecto). */
export interface SourcePolicy { batchSize: number; maxPerDay: number; pago: boolean; disponible: boolean; creditosPorConsulta?: number | null; maxIntentos?: number }
/** Valores por defecto = los de `DEFAULT_SCHEDULE` / `EXTRA_DEFAULT_MAX_PER_DAY` de `offerRefresh.ts`; `disponible:false` = adaptador opt-in (`OFFER_REFRESH_EXTRA_SOURCES`). */
export const DEFAULT_SOURCE_POLICY: Record<string, SourcePolicy> = {
  amazon: { batchSize: 10, maxPerDay: 10, pago: true, disponible: true, creditosPorConsulta: 5, maxIntentos: 3 },
  aliexpress: { batchSize: 10, maxPerDay: 50, pago: false, disponible: false, creditosPorConsulta: null, maxIntentos: 3 },
  ebay: { batchSize: 10, maxPerDay: 50, pago: false, disponible: false, creditosPorConsulta: null, maxIntentos: 3 },
  temu: { batchSize: 10, maxPerDay: 2, pago: true, disponible: false, creditosPorConsulta: null, maxIntentos: 3 },
};

/** Presupuesto de una fuente. `consultasMinimas` = una por ficha; `consultasMaximas` = todas con el máximo de reintentos. Los créditos solo se calculan si el coste por consulta es conocido. */
export interface Budget { consultasMinimas: number; consultasMaximas: number; creditosPorConsulta: number | null; creditosMinimos: number | null; creditosMaximos: number | null; diasMinimos: number; diasMaximos: number }
export const PROTECCIONES = Object.freeze(['una sola ejecución a la vez (sin solape manual/programado)', 'tope diario por fuente (maxPerDay) y lote (batchSize)', 'reintentos acotados con espera progresiva; un fallo conserva el último valor válido con su fecha', 'si falla la autenticación o la cuota, la fuente se detiene (no se insiste ficha a ficha)', 'una lectura con otra moneda o un salto sospechoso no se aplica: va a revisión', 'solo se escriben los campos de oferta; los editoriales están protegidos', 'una lectura nueva es una observación; las bajadas confirmadas exigen 3 lecturas verificadas']);

export interface RefreshPlan {
  generatedAt: string; maxAgeDays: number; totalProducts: number; needRefresh: number; excluded: Array<{ id: string; reason: 'sin_red' | 'fuente_no_soportada' | 'sin_identificador_reconsultable' }>;
  sources: Record<string, { candidates: number; batchSize: number; maxPerDay: number; batches: string[][]; estimatedDays: number; pago: boolean; requiereAutorizacion: boolean; adaptadorDisponible: boolean; presupuesto: Budget }>;
  /** Protecciones del servicio de refresco que el plan da por vigentes (no las crea: las usa `offerRefresh.ts`). */
  protecciones: readonly string[];
  protectedFields: readonly string[]; writableFields: readonly string[]; minVerifiedReadings: number;
}

const lastCheck = (p: Any): number => { const t = [p.lastPriceSync, p.extra?.refresh?.lastVerifiedAt, p.extra?.priceReading?.capturedAt].map((v) => Date.parse(String(v ?? ''))).filter(Number.isFinite); return t.length ? Math.max(...t) : 0; };
const hasSource = (p: Any, network: string): boolean => (network === 'amazon' ? Boolean(String(p.asin ?? '').trim() || /amazon\./i.test(String(p.affiliateUrl ?? p.buyNowUrl ?? ''))) : Boolean(String(p.affiliateUrl ?? p.buyNowUrl ?? '').trim() || String(p.externalId ?? p.sourceId ?? '').trim()));

export function planPriceRefresh(products: Any[], now: Date = new Date(), opts: { maxAgeDays?: number; policy?: Record<string, SourcePolicy> } = {}): RefreshPlan {
  const maxAgeDays = opts.maxAgeDays ?? 30; const policy = opts.policy ?? DEFAULT_SOURCE_POLICY;
  const plan: RefreshPlan = { generatedAt: now.toISOString(), maxAgeDays, totalProducts: products.length, needRefresh: 0, excluded: [], sources: {}, protectedFields: CAMPOS_PROTEGIDOS, writableFields: CAMPOS_ESCRIBIBLES, minVerifiedReadings: MIN_LECTURAS_VERIFICADAS, protecciones: PROTECCIONES };
  const bySource = new Map<string, Any[]>();
  for (const p of products) {
    const st = priceStatusOf(p, now, { maxAgeDays }).state;
    if (st !== 'pendiente_actualizacion' && st !== 'error_obtencion') continue;
    plan.needRefresh += 1;
    const id = String(p.id ?? ''); const network = String(p.network ?? '').trim().toLowerCase() || detectNetworkId(p as any);
    if (!network) { plan.excluded.push({ id, reason: 'sin_red' }); continue; }
    if (!policy[network]) { plan.excluded.push({ id, reason: 'fuente_no_soportada' }); continue; }
    if (!hasSource(p, network)) { plan.excluded.push({ id, reason: 'sin_identificador_reconsultable' }); continue; }
    (bySource.get(network) ?? bySource.set(network, []).get(network)!).push(p);
  }
  for (const [network, list] of [...bySource.entries()].sort()) {
    const pol = policy[network];
    const ordered = [...list].sort((a, b) => lastCheck(a) - lastCheck(b) || (String(a.id) < String(b.id) ? -1 : 1)).map((p) => String(p.id));
    const batches: string[][] = []; for (let i = 0; i < ordered.length; i += pol.batchSize) batches.push(ordered.slice(i, i + pol.batchSize));
    const intentos = pol.maxIntentos ?? 3; const creditos = pol.creditosPorConsulta ?? null; const minimas = ordered.length; const maximas = ordered.length * intentos;
    const presupuesto: Budget = { consultasMinimas: minimas, consultasMaximas: maximas, creditosPorConsulta: creditos, creditosMinimos: creditos === null ? null : minimas * creditos, creditosMaximos: creditos === null ? null : maximas * creditos, diasMinimos: Math.ceil(minimas / pol.maxPerDay), diasMaximos: Math.ceil(maximas / pol.maxPerDay) };
    plan.sources[network] = { candidates: ordered.length, batchSize: pol.batchSize, maxPerDay: pol.maxPerDay, batches, estimatedDays: Math.ceil(ordered.length / pol.maxPerDay), pago: pol.pago, requiereAutorizacion: pol.pago || !pol.disponible, adaptadorDisponible: pol.disponible, presupuesto };
  }
  return plan;
}
