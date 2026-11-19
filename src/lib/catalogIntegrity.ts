/**
 * INTEGRIDAD de las fichas GUARDADAS (no del feed v1): lo que el feed de automatización no puede ver porque lo deriva o lo fija (la red se deduce y la moneda del contrato v1 es siempre «EUR»). Función PURA y de
 * solo lectura, pensada para el diagnóstico del Agente 04 (`scripts/catalog-diagnostics.mjs`); no escribe, no repara y no decide: devuelve recuentos, ejemplos acotados y, cuando procede, la corrección
 * PROPUESTA con su evidencia (nunca aplicada).
 *
 * Comprobaciones: red/moneda/disponibilidad ausentes · comercio malformado («[object Object]») · categoría sin identificador o con variantes de escritura · etiquetas normalizadas ausentes ·
 * precios extremos (contexto por familia, sin dar por incorrecto ningún valor).
 */
import { isMalformedMerchant } from './merchantName';
import { detectNetworkId } from './productNetwork';

type Any = Record<string, any>;
const blank = (v: unknown): boolean => v === undefined || v === null || String(v).trim() === '';
const fold = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const sample = (ids: string[], n = 8): string[] => ids.slice(0, n);

export interface IntegrityIssue { count: number; ids: string[] }
export interface MerchantRepair { id: string; from: string; to: string; evidence: string; confidence: 'alta' | 'media' }
export interface IntegrityReport {
  total: number;
  sinRedExplicita: IntegrityIssue; sinMoneda: IntegrityIssue; sinDisponibilidad: IntegrityIssue; sinSincronizacion: IntegrityIssue; incompletasDeOrigen: IntegrityIssue;
  comercioMalformado: IntegrityIssue; reparacionesComercio: MerchantRepair[];
  categoriaSinId: IntegrityIssue; variantesDeCategoria: Array<{ canonico: string; variantes: string[]; fichas: number }>;
  sinEtiquetas: IntegrityIssue; etiquetasPorOrigen: Record<string, { con: number; sin: number }>;
  preciosExtremos: Array<{ id: string; price: number; contexto: string; familia: string; veredicto: 'plausible' | 'revisar' }>;
}

const issue = (ids: string[]): IntegrityIssue => ({ count: ids.length, ids: sample(ids) });
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** Nombre canónico del comercio deducible SIN inventar: red explícita, ASIN, o dominio del enlace (misma lógica que C4). */
export function proposeMerchant(p: Any): { to: string; evidence: string; confidence: 'alta' | 'media' } | null {
  const network = detectNetworkId(p as any);
  const labels: Record<string, string> = { amazon: 'Amazon', aliexpress: 'AliExpress', ebay: 'eBay', temu: 'Temu' };
  const to = labels[network]; if (!to) return null;
  const explicit = !blank(p.network);
  return { to, evidence: explicit ? `la ficha declara la red «${network}»` : `red «${network}» deducida del enlace o del ASIN`, confidence: explicit || !blank(p.asin) ? 'alta' : 'media' };
}

export function summarizeCatalogIntegrity(products: Any[], opts: { highPrice?: number } = {}): IntegrityReport {
  const list = products.filter((p) => p && typeof p === 'object');
  const id = (p: Any) => String(p.id ?? '');
  const sinRed = list.filter((p) => blank(p.network)); const sinMon = list.filter((p) => blank(p.currency)); const sinDisp = list.filter((p) => typeof p.inStock !== 'boolean');
  const sinSync = list.filter((p) => blank(p.lastPriceSync) && blank(p.extra?.refresh?.lastVerifiedAt) && blank(p.extra?.priceReading?.capturedAt));
  const incompletas = list.filter((p) => blank(p.network) && blank(p.currency) && typeof p.inStock !== 'boolean');
  const malformed = list.filter((p) => isMalformedMerchant(p.merchant) && !blank(p.merchant));
  const reparaciones: MerchantRepair[] = []; for (const p of malformed) { const r = proposeMerchant(p); if (r) reparaciones.push({ id: id(p), from: String(p.merchant), ...r }); }
  const catSinId = list.filter((p) => !blank(p.category) && blank(p.category_id));
  const grupos = new Map<string, Map<string, number>>(); for (const p of list) { if (blank(p.category)) continue; const k = fold(p.category); const m = grupos.get(k) ?? new Map<string, number>(); m.set(String(p.category), (m.get(String(p.category)) ?? 0) + 1); grupos.set(k, m); }
  const variantes = [...grupos.values()].filter((m) => m.size > 1).map((m) => { const orden = [...m.entries()].sort((a, b) => b[1] - a[1]); return { canonico: orden[0][0], variantes: orden.map(([n]) => n), fichas: orden.reduce((a, [, n]) => a + n, 0) }; });
  const conTags = (p: Any) => (Array.isArray(p.normalized_tags) && p.normalized_tags.length > 0) || (Array.isArray(p.tags) && p.tags.length > 0);
  const sinTags = list.filter((p) => !conTags(p)); const porOrigen: Record<string, { con: number; sin: number }> = {};
  for (const p of list) { const k = fold(p.network || detectNetworkId(p as any) || 'sin_red'); (porOrigen[k] ??= { con: 0, sin: 0 })[conTags(p) ? 'con' : 'sin'] += 1; }
  const precios = list.map((p) => Number(p.price)).filter((n) => Number.isFinite(n) && n > 0); const med = median(precios); const umbral = opts.highPrice ?? Math.max(1000, med * 20);
  const familia = (p: Any): string => fold(p.category_id || p.category || 'sin_categoria');
  const extremos = list.filter((p) => Number(p.price) >= umbral).map((p) => {
    const fam = familia(p); const pares = list.filter((q) => familia(q) === fam && Number(q.price) > 0).map((q) => Number(q.price)); const mf = median(pares);
    const plausible = pares.length >= 3 && Number(p.price) <= mf * 6 || /port[aá]til|macbook|ordenador|laptop|mini pc|monitor|c[aá]mara|televisor|consola|smartphone|tablet/i.test(String(p.title ?? ''));
    return { id: id(p), price: Number(p.price), contexto: `mediana global ${med} €; mediana de su familia (${fam}) ${mf} € con ${pares.length} fichas`, familia: fam, veredicto: plausible ? 'plausible' as const : 'revisar' as const };
  }).sort((a, b) => b.price - a.price);
  return { total: list.length, sinRedExplicita: issue(sinRed.map(id)), sinMoneda: issue(sinMon.map(id)), sinDisponibilidad: issue(sinDisp.map(id)), sinSincronizacion: issue(sinSync.map(id)), incompletasDeOrigen: issue(incompletas.map(id)),
    comercioMalformado: issue(malformed.map(id)), reparacionesComercio: reparaciones, categoriaSinId: issue(catSinId.map(id)), variantesDeCategoria: variantes, sinEtiquetas: issue(sinTags.map(id)), etiquetasPorOrigen: porOrigen, preciosExtremos: extremos };
}
