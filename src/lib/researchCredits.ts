/**
 * PRESUPUESTO EN CRÉDITOS Y CACHÉ DE LA INVESTIGACIÓN CON TAVILY. Un crédito = una búsqueda básica. Los límites son de créditos (no de dólares) y NUNCA superan la cuota gratuita salvo que alguien lo permita expresamente:
 *   · `TAVILY_MAX_CREDITS_REQUEST` (1: solo búsqueda básica), `TAVILY_MAX_CREDITS_DAY` (20) y `TAVILY_MAX_CREDITS_MONTH` (600): techos del propietario que el entorno solo puede BAJAR;
 *     `TAVILY_FREE_CREDITS_MONTH` (1 000, la cuota del plan gratuito). El tope mensual efectivo es el MENOR de ambos y NUNCA se usan créditos de pago (`TAVILY_ALLOW_PAID` se ignora).
 * Antes de cada llamada se RESERVA el coste de la petición; si no cabe, se rechaza sin llamar. Si Tavily responde 432/433 (plan agotado) se bloquea el resto del mes SIN volver a llamar. La caché (24 h por defecto) evita
 * gastar créditos en una consulta idéntica. Registro: `research-usage.jsonl` (créditos, proveedor, estado) y `research-sources.jsonl` (consulta, país, idioma, URL, título, extracto y fecha de cada fuente).
 * Estado en archivos de la carpeta de datos (sobrevive a reinicios). No guarda claves.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ProviderCitation } from './tavilySearch';

export const TAVILY_USD_PER_CREDIT = 0.008;
export interface CreditLimits { perRequest: number; maxDay: number; maxMonth: number; freeMonth: number; allowPaid: boolean }
/** TECHOS DEL PROPIETARIO (30/11/2026): como mucho 20 créditos al día y 600 al mes, solo búsqueda básica (1 crédito) y NUNCA de pago. El entorno puede BAJARLOS, nunca subirlos. */
export const HARD_CREDIT_CAPS = Object.freeze({ perRequest: 1, maxDay: 20, maxMonth: 600, freeMonth: 1000 });
export const DEFAULT_CREDIT_LIMITS: CreditLimits = { perRequest: 1, maxDay: HARD_CREDIT_CAPS.maxDay, maxMonth: HARD_CREDIT_CAPS.maxMonth, freeMonth: HARD_CREDIT_CAPS.freeMonth, allowPaid: false };
export function creditLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): CreditLimits {
  const n = (k: string, d: number, min: number, max: number) => { const v = Number(env[k]); return Number.isFinite(v) && v >= min ? Math.min(v, max) : d; };
  // `TAVILY_ALLOW_PAID` se IGNORA a propósito: ninguna configuración puede habilitar créditos de pago.
  return { perRequest: n('TAVILY_MAX_CREDITS_REQUEST', 1, 1, HARD_CREDIT_CAPS.perRequest), maxDay: n('TAVILY_MAX_CREDITS_DAY', DEFAULT_CREDIT_LIMITS.maxDay, 1, HARD_CREDIT_CAPS.maxDay), maxMonth: n('TAVILY_MAX_CREDITS_MONTH', DEFAULT_CREDIT_LIMITS.maxMonth, 1, HARD_CREDIT_CAPS.maxMonth), freeMonth: n('TAVILY_FREE_CREDITS_MONTH', DEFAULT_CREDIT_LIMITS.freeMonth, 0, HARD_CREDIT_CAPS.freeMonth), allowPaid: false };
}
export const effectiveMonthCap = (l: CreditLimits) => (l.allowPaid ? l.maxMonth : Math.min(l.maxMonth, l.freeMonth));

interface Bucket { requests: number; credits: number }
interface State { day: string; month: string; today: Bucket; thisMonth: Bucket; exhaustedMonth: string | null; pausedUntil: number }
const empty = (): Bucket => ({ requests: 0, credits: 0 });
export type CreditReservation = { ok: true; credits: number } | { ok: false; limit: 'creditos_peticion' | 'creditos_dia' | 'creditos_mes' | 'plan_agotado' | 'ritmo_proveedor'; message: string };

export class CreditBudget {
  private file: string; private usageLog: string; private sourcesLog: string;
  constructor(private o: { dir: string; limits?: CreditLimits; now?: () => Date; provider?: string }) {
    fs.mkdirSync(o.dir, { recursive: true }); this.file = path.join(o.dir, 'research-credits.json'); this.usageLog = path.join(o.dir, 'research-usage.jsonl'); this.sourcesLog = path.join(o.dir, 'research-sources.jsonl');
  }
  private get L(): CreditLimits { return this.o.limits ?? DEFAULT_CREDIT_LIMITS; }
  private now(): Date { return (this.o.now ?? (() => new Date()))(); }
  private load(): State {
    const t = this.now(); const day = t.toISOString().slice(0, 10); const month = day.slice(0, 7);
    let s: State | null = null; try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')) as State; } catch { s = null; }
    if (!s || typeof s !== 'object') s = { day, month, today: empty(), thisMonth: empty(), exhaustedMonth: null, pausedUntil: 0 };
    if (s.month !== month) s = { day, month, today: empty(), thisMonth: empty(), exhaustedMonth: null, pausedUntil: 0 }; else if (s.day !== day) { s.day = day; s.today = empty(); }
    return s;
  }
  private save(s: State): void { const tmp = `${this.file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(tmp, this.file); }

  /** Reserva los créditos de UNA petición. No cabe → rechazo sin llamar a Tavily. */
  reserve(credits = this.L.perRequest): CreditReservation {
    const s = this.load(); const L = this.L; const cap = effectiveMonthCap(L);
    if (credits > L.perRequest) return { ok: false, limit: 'creditos_peticion', message: `Una petición no puede costar más de ${L.perRequest} crédito(s) (solo búsqueda básica).` };
    if (s.exhaustedMonth === s.month) return { ok: false, limit: 'plan_agotado', message: 'Tavily informó de que el plan de este mes está agotado: no se vuelve a llamar hasta el mes que viene.' };
    if (s.pausedUntil > this.now().getTime()) return { ok: false, limit: 'ritmo_proveedor', message: `Tavily pidió esperar: reintento posible a las ${new Date(s.pausedUntil).toISOString().slice(11, 19)} UTC.` };
    if (s.today.credits + credits > L.maxDay) return { ok: false, limit: 'creditos_dia', message: `Tope diario de créditos alcanzado (${s.today.credits}/${L.maxDay}).` };
    if (s.thisMonth.credits + credits > cap) return { ok: false, limit: 'creditos_mes', message: `Tope mensual de créditos alcanzado (${s.thisMonth.credits}/${cap}${L.allowPaid ? '' : ', cuota gratuita'}).` };
    return { ok: true, credits };
  }

  settle(credits: number, meta: { clientId: string; query: string; country: string; language: string; ok: boolean; estimated?: boolean; fromCache?: boolean; citations?: ProviderCitation[]; code?: string; requestId?: string | null }): { credits: number; usd: number } {
    const at = this.now(); const s = this.load(); const c = Math.max(0, credits);
    for (const b of [s.today, s.thisMonth]) { b.requests += c > 0 || !meta.fromCache ? 1 : 0; b.credits += c; }
    this.save(s); const over = Math.max(0, s.thisMonth.credits - this.L.freeMonth) - Math.max(0, s.thisMonth.credits - c - this.L.freeMonth);
    const usd = Math.round(Math.max(0, over) * TAVILY_USD_PER_CREDIT * 1e6) / 1e6;
    fs.appendFileSync(this.usageLog, `${JSON.stringify({ en: at.toISOString(), proveedor: this.o.provider ?? 'tavily', cliente: meta.clientId, ok: meta.ok, creditos: c, estimado: meta.estimated === true, desdeCache: meta.fromCache === true, codigo: meta.code ?? null, idPeticion: meta.requestId ?? null, usdDePago: usd, mes: { creditos: s.thisMonth.credits, peticiones: s.thisMonth.requests } })}\n`, { mode: 0o600 });
    if (meta.citations?.length) fs.appendFileSync(this.sourcesLog, `${JSON.stringify({ en: at.toISOString(), proveedor: this.o.provider ?? 'tavily', cliente: meta.clientId, consulta: meta.query.slice(0, 200), pais: meta.country, idioma: meta.language, desdeCache: meta.fromCache === true, fuentes: meta.citations.map((x) => ({ titulo: x.title.slice(0, 160), url: x.url.slice(0, 500), extracto: (x.snippet ?? '').slice(0, 400), fecha: x.date ?? null })) })}\n`, { mode: 0o600 });
    return { credits: c, usd };
  }
  /** 432/433: bloquea lo que queda de mes sin volver a llamar. */
  markExhausted(): void { const s = this.load(); s.exhaustedMonth = s.month; this.save(s); }
  /** 429: respeta el Retry-After. */
  pauseFor(seconds: number): void { const s = this.load(); s.pausedUntil = this.now().getTime() + Math.min(Math.max(1, seconds), 3600) * 1000; this.save(s); }
  status() {
    const s = this.load(); const L = this.L; const cap = effectiveMonthCap(L);
    return { limites: { ...L, topeMensualEfectivo: cap }, hoy: s.today, mes: s.thisMonth, agotadoEsteMes: s.exhaustedMonth === s.month, restante: { creditosHoy: Math.max(0, L.maxDay - s.today.credits), creditosMes: Math.max(0, cap - s.thisMonth.credits) } };
  }
}

/** Caché persistente de resultados por consulta idéntica (proveedor + consulta + país + idioma). No almacena claves. */
export class ResearchCache {
  private file: string;
  constructor(private o: { dir: string; hours?: number; max?: number; now?: () => number }) { fs.mkdirSync(o.dir, { recursive: true }); this.file = path.join(o.dir, 'research-cache.json'); }
  static key(provider: string, q: { query: string; country: string; language: string }): string { return createHash('sha256').update(JSON.stringify([provider, q.query.trim().toLowerCase(), q.country, q.language])).digest('hex').slice(0, 32); }
  private now() { return (this.o.now ?? Date.now)(); }
  private load(): Record<string, { en: number; citations: ProviderCitation[] }> { try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } }
  get(key: string): ProviderCitation[] | null { const e = this.load()[key]; return e && this.now() - e.en < Math.min(Math.max(this.o.hours ?? 24, 1), 168) * 3_600_000 ? e.citations : null; }
  put(key: string, citations: ProviderCitation[]): void {
    const all = this.load(); all[key] = { en: this.now(), citations: citations.slice(0, 10) };
    const keys = Object.keys(all); const max = this.o.max ?? 300; if (keys.length > max) for (const k of keys.sort((a, b) => all[a].en - all[b].en).slice(0, keys.length - max)) delete all[k];
    const tmp = `${this.file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 }); fs.renameSync(tmp, this.file);
  }
}
