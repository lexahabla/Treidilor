/**
 * PRESUPUESTO Y REGISTRO DE CONSUMO DE LA INVESTIGACIÓN WEB. Separa los DOS costes de Google y detiene las solicitudes al llegar al límite, ANTES de llamar:
 *   · búsquedas con fuentes: se facturan por CADA búsqueda que el modelo decide hacer (14 $ por 1 000; 5 000 gratis al mes compartidas entre modelos Gemini 3+ de un proyecto; tope 1 500/día) —
 *     `usage.grounding_tool_count` de la respuesta dice cuántas se hicieron;
 *   · tokens: entrada y salida (las de pensamiento cuentan como salida) según la tarifa del modelo.
 * Mecanismo de bloqueo: antes de cada llamada se RESERVA el peor caso (búsquedas por petición, tokens máximos); si lo ya gastado + la reserva superaría cualquier límite (peticiones/día, búsquedas/día, búsquedas/mes
 * o dólares/mes) la petición se rechaza y NO llega a Google. Al terminar se liquida con el consumo real. El estado vive en un archivo (sobrevive a reinicios) y cada llamada deja una línea de consumo y otra con las
 * fuentes citadas. Residuo honesto: Google no permite limitar cuántas búsquedas hace una petición; si una excediera la reserva, el exceso se registra y el siguiente intento ya queda bloqueado.
 * No guarda claves ni contraseñas. Tarifas y reglas: documentación oficial leída el 19/11/2026 (aistudio.google.com/docs/pricing y /docs/google-search); hay que releerlas antes de cambiar nada.
 */
import fs from 'node:fs';
import path from 'node:path';

export const SEARCH_USD_PER_1000 = 14;
export const DOC_READ_ON = '2026-11-19';
/** Modelos con búsqueda con fuentes Y tarifa publicada. `gemini-3.5-flash` (sin «-lite») NO figura en la documentación oficial. */
export const MODEL_PRICES: Record<string, { inUsd: number; outUsd: number; inAfter2026: number; outAfter2026: number; note: string }> = {
  'gemini-3.5-flash-lite': { inUsd: 0.30, outUsd: 2.50, inAfter2026: 0.30, outAfter2026: 2.50, note: 'estable; el más barato con búsqueda con fuentes' },
  'gemini-3.6-flash': { inUsd: 0.75, outUsd: 3.75, inAfter2026: 1.50, outAfter2026: 7.50, note: 'tarifa duplica desde el 01/01/2027' },
  'gemini-3.8-flash': { inUsd: 0.75, outUsd: 3.75, inAfter2026: 1.50, outAfter2026: 7.50, note: 'tarifa duplica desde el 01/01/2027' },
};
export const DEFAULT_RESEARCH_MODEL = 'gemini-3.5-flash-lite';

export interface ResearchLimits { maxRequestsDay: number; maxSearchesDay: number; maxSearchesMonth: number; maxUsdMonth: number; reserveSearches: number; reserveInputTokens: number; reserveOutputTokens: number; freeSearchesMonth: number }
export const DEFAULT_LIMITS: ResearchLimits = { maxRequestsDay: 30, maxSearchesDay: 150, maxSearchesMonth: 600, maxUsdMonth: 10, reserveSearches: 5, reserveInputTokens: 30_000, reserveOutputTokens: 3_000, freeSearchesMonth: 0 };

export function limitsFromEnv(env: NodeJS.ProcessEnv = process.env): ResearchLimits {
  const n = (k: string, d: number, min: number, max: number) => { const v = Number(env[k]); return Number.isFinite(v) && v >= min ? Math.min(v, max) : d; };
  return {
    maxRequestsDay: n('RESEARCH_MAX_REQUESTS_DAY', DEFAULT_LIMITS.maxRequestsDay, 1, 1500), maxSearchesDay: n('RESEARCH_MAX_SEARCHES_DAY', DEFAULT_LIMITS.maxSearchesDay, 1, 1500), maxSearchesMonth: n('RESEARCH_MAX_SEARCHES_MONTH', DEFAULT_LIMITS.maxSearchesMonth, 1, 100_000),
    maxUsdMonth: n('RESEARCH_MAX_USD_MONTH', DEFAULT_LIMITS.maxUsdMonth, 0.01, 10_000), reserveSearches: n('RESEARCH_RESERVE_SEARCHES', DEFAULT_LIMITS.reserveSearches, 1, 50), reserveInputTokens: DEFAULT_LIMITS.reserveInputTokens, reserveOutputTokens: DEFAULT_LIMITS.reserveOutputTokens,
    freeSearchesMonth: n('RESEARCH_FREE_SEARCHES_MONTH', DEFAULT_LIMITS.freeSearchesMonth, 0, 5000),
  };
}

export interface Usage { searches: number; inputTokens: number; outputTokens: number; estimated?: boolean }
interface Bucket { requests: number; searches: number; usdSearches: number; usdTokens: number; inputTokens: number; outputTokens: number }
interface State { day: string; month: string; today: Bucket; thisMonth: Bucket }
const empty = (): Bucket => ({ requests: 0, searches: 0, usdSearches: 0, usdTokens: 0, inputTokens: 0, outputTokens: 0 });
const round = (x: number) => Math.round(x * 1e6) / 1e6;

export function priceOf(model: string, at: Date): { inUsd: number; outUsd: number } | null {
  const p = MODEL_PRICES[model]; if (!p) return null; const late = at.getTime() >= Date.UTC(2027, 0, 1);
  return { inUsd: late ? p.inAfter2026 : p.inUsd, outUsd: late ? p.outAfter2026 : p.outUsd };
}

export type Reservation = { ok: true; reservedUsd: number; at: Date } | { ok: false; limit: 'peticiones_dia' | 'busquedas_dia' | 'busquedas_mes' | 'dolares_mes' | 'modelo_sin_tarifa'; message: string };

export class ResearchBudget {
  private file: string; private usageLog: string; private sourcesLog: string;
  constructor(private o: { dir: string; model: string; limits?: ResearchLimits; now?: () => Date }) {
    fs.mkdirSync(o.dir, { recursive: true }); this.file = path.join(o.dir, 'research-budget.json'); this.usageLog = path.join(o.dir, 'research-usage.jsonl'); this.sourcesLog = path.join(o.dir, 'research-sources.jsonl');
  }
  private get limits(): ResearchLimits { return this.o.limits ?? DEFAULT_LIMITS; }
  private now(): Date { return (this.o.now ?? (() => new Date()))(); }
  private load(): State {
    const t = this.now(); const day = t.toISOString().slice(0, 10); const month = day.slice(0, 7);
    let s: State | null = null; try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')) as State; } catch { s = null; }
    if (!s || typeof s !== 'object') s = { day, month, today: empty(), thisMonth: empty() };
    if (s.month !== month) s = { day, month, today: empty(), thisMonth: empty() }; else if (s.day !== day) { s.day = day; s.today = empty(); }
    return s;
  }
  private save(s: State): void { const tmp = `${this.file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(tmp, this.file); }
  private searchUsd(monthSearchesBefore: number, searches: number): number { const free = Math.max(0, this.limits.freeSearchesMonth - monthSearchesBefore); return Math.max(0, searches - free) * SEARCH_USD_PER_1000 / 1000; }
  private tokenUsd(inTok: number, outTok: number, at: Date): number { const p = priceOf(this.o.model, at); return p ? (inTok * p.inUsd + outTok * p.outUsd) / 1e6 : 0; }

  /** Reserva el peor caso. Si no cabe, rechaza SIN llamar a Google. */
  reserve(): Reservation {
    const at = this.now(); const L = this.limits; const s = this.load();
    if (!priceOf(this.o.model, at)) return { ok: false, limit: 'modelo_sin_tarifa', message: `El modelo «${this.o.model}» no tiene tarifa documentada: no se puede acotar el coste.` };
    const worst = this.searchUsd(s.thisMonth.searches, L.reserveSearches) + this.tokenUsd(L.reserveInputTokens, L.reserveOutputTokens, at);
    if (s.today.requests + 1 > L.maxRequestsDay) return { ok: false, limit: 'peticiones_dia', message: `Tope diario de peticiones alcanzado (${L.maxRequestsDay}).` };
    if (s.today.searches + L.reserveSearches > L.maxSearchesDay) return { ok: false, limit: 'busquedas_dia', message: `Tope diario de búsquedas alcanzado o a punto de alcanzarse (${s.today.searches}/${L.maxSearchesDay}).` };
    if (s.thisMonth.searches + L.reserveSearches > L.maxSearchesMonth) return { ok: false, limit: 'busquedas_mes', message: `Tope mensual de búsquedas alcanzado o a punto de alcanzarse (${s.thisMonth.searches}/${L.maxSearchesMonth}).` };
    const spent = s.thisMonth.usdSearches + s.thisMonth.usdTokens;
    if (spent + worst > L.maxUsdMonth) return { ok: false, limit: 'dolares_mes', message: `Presupuesto mensual agotado o a punto de agotarse (${round(spent)} $ gastados + ${round(worst)} $ de reserva > ${L.maxUsdMonth} $).` };
    return { ok: true, reservedUsd: round(worst), at };
  }

  /** Liquida con el consumo real y deja las dos líneas de registro (consumo y fuentes citadas). */
  settle(u: Usage, meta: { clientId: string; query: string; country: string; language: string; queries: string[]; citations: Array<{ title: string; url: string }>; ok: boolean }): { usdSearches: number; usdTokens: number; usdTotal: number; exceededReserve: boolean } {
    const at = this.now(); const s = this.load(); const L = this.limits;
    const usdSearches = this.searchUsd(s.thisMonth.searches, u.searches); const usdTokens = this.tokenUsd(u.inputTokens, u.outputTokens, at);
    for (const b of [s.today, s.thisMonth]) { b.requests += 1; b.searches += u.searches; b.inputTokens += u.inputTokens; b.outputTokens += u.outputTokens; b.usdSearches = round(b.usdSearches + usdSearches); b.usdTokens = round(b.usdTokens + usdTokens); }
    this.save(s);
    const exceeded = u.searches > L.reserveSearches || u.inputTokens > L.reserveInputTokens || u.outputTokens > L.reserveOutputTokens;
    fs.appendFileSync(this.usageLog, `${JSON.stringify({ en: at.toISOString(), cliente: meta.clientId, modelo: this.o.model, ok: meta.ok, busquedas: u.searches, tokensEntrada: u.inputTokens, tokensSalida: u.outputTokens, estimado: u.estimated === true, costeBusquedasUsd: round(usdSearches), costeTokensUsd: round(usdTokens), costeTotalUsd: round(usdSearches + usdTokens), superoReserva: exceeded, mes: { busquedas: s.thisMonth.searches, usd: round(s.thisMonth.usdSearches + s.thisMonth.usdTokens) } })}\n`, { mode: 0o600 });
    if (meta.citations.length) fs.appendFileSync(this.sourcesLog, `${JSON.stringify({ en: at.toISOString(), cliente: meta.clientId, consulta: meta.query.slice(0, 200), pais: meta.country, idioma: meta.language, busquedasDelModelo: meta.queries.slice(0, 10), fuentes: meta.citations.map((c) => ({ titulo: c.title.slice(0, 160), url: c.url.slice(0, 500) })) })}\n`, { mode: 0o600 });
    return { usdSearches: round(usdSearches), usdTokens: round(usdTokens), usdTotal: round(usdSearches + usdTokens), exceededReserve: exceeded };
  }

  status() {
    const s = this.load(); const L = this.limits; const spent = round(s.thisMonth.usdSearches + s.thisMonth.usdTokens);
    return { modelo: this.o.model, limites: L, hoy: { peticiones: s.today.requests, busquedas: s.today.searches }, mes: { peticiones: s.thisMonth.requests, busquedas: s.thisMonth.searches, usdBusquedas: s.thisMonth.usdSearches, usdTokens: s.thisMonth.usdTokens, usdTotal: spent }, restante: { peticionesHoy: Math.max(0, L.maxRequestsDay - s.today.requests), busquedasHoy: Math.max(0, L.maxSearchesDay - s.today.searches), busquedasMes: Math.max(0, L.maxSearchesMonth - s.thisMonth.searches), usdMes: round(Math.max(0, L.maxUsdMonth - spent)) } };
  }
}

/** Coste máximo que el mecanismo permite en un mes y por una primera investigación, con los límites dados (para informes y para la autorización del propietario). */
export function maxCostSummary(limits: ResearchLimits, model: string, requestsFirstRun = 24, at = new Date()) {
  const p = priceOf(model, at); if (!p) return null;
  const perRequestWorst = (limits.reserveSearches * SEARCH_USD_PER_1000) / 1000 + (limits.reserveInputTokens * p.inUsd + limits.reserveOutputTokens * p.outUsd) / 1e6;
  return { porPeticionPeorCaso: round(perRequestWorst), primeraInvestigacionPeorCaso: round(perRequestWorst * requestsFirstRun), techoMensualDuro: limits.maxUsdMonth, nota: 'El techo mensual se impone antes de cada llamada (reserva del peor caso); solo un exceso de una única petición por encima de la reserva podría superarlo y dejaría el sistema bloqueado.' };
}
