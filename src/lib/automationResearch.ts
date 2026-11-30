/**
 * Servicio de INVESTIGACIÓN WEB para los agentes (alcance exclusivo `research:search`, interruptor `AUTOMATION_RESEARCH_ENABLED`). Es el único sitio donde vive la clave del buscador (EXCLUSIVA del servidor: el
 * Director y n8n solo guardan un token de alcance). SOLO LECTURA: no escribe datos comerciales. Devuelve las fuentes citadas (título, URL https, extracto y fecha si existen); lo que dice un modelo no sale de aquí.
 * PROVEEDORES SUSTITUIBLES (`RESEARCH_PROVIDER`): `tavily` (por defecto: búsqueda básica, 1 crédito, `TAVILY_API_KEY`, presupuesto en créditos y caché) o `gemini` (búsqueda con fuentes de Google, `GEMINI_RESEARCH_API_KEY`,
 * presupuesto en dólares). Ambos pasan por la misma ruta, el mismo contrato de respuesta y el mismo tope por cliente; añadir otro proveedor es añadir una rama y su presupuesto.
 * Antes de cada llamada: clave válida → tope por cliente → caché (una consulta idéntica no gasta) → presupuesto (si no cabe, 429 y NO se llama). Plan agotado (432/433) → se bloquea el mes sin volver a llamar.
 * Cada llamada deja su consumo y sus fuentes en el registro. Sin clave válida → 503: la ruta no inventa resultados.
 */
import path from 'node:path';
import { researchKeyFormat, researchModel, searchWithInteractions, type SearchOutput } from './geminiResearch';
import { limitsFromEnv, ResearchBudget, type Usage } from './researchBudget';
import { creditLimitsFromEnv, CreditBudget, ResearchCache } from './researchCredits';
import { blockedByAccount } from './tavilyAccount';
import { ResearchProviderError, resolveTavilyKey, tavilyKeyFormat, tavilySearch, type ProviderCitation, type ProviderOutput } from './tavilySearch';
import { dataFile } from './paths';

export type ResearchProviderId = 'tavily' | 'gemini';
export interface ResearchInput { query: string; country: string; language: string; max: number }
export interface ResearchResult { title: string; url: string; snippet: string; date: string | null }
export interface ResearchConsumption { provider: ResearchProviderId; fromCache: boolean; credits: number; searches: number; inputTokens: number; outputTokens: number; costUsd: { searches: number; tokens: number; total: number }; remaining: { requestsToday: number; searchesToday: number; searchesMonth: number; usdMonth: number; creditsToday: number; creditsMonth: number } }
export type ResearchOutcome = { ok: true; results: ResearchResult[]; remainingToday: number; usage: ResearchConsumption } | { ok: false; status: number; code: string; message: string };
/** Un buscador inyectado (pruebas) devuelve citas sueltas o la salida completa de un proveedor. */
export type Searcher = (input: ResearchInput) => Promise<Array<{ title: string; url: string; snippet?: string; date?: string | null }> | SearchOutput | ProviderOutput>;

export const RESEARCH_LIMITS = { maxPerDayDefault: 20, maxPerDayHard: 20, maxResults: 6, queryMin: 3, queryMax: 200 } as const;
const perDay = new Map<string, number>();
const budgets = new Map<string, ResearchBudget>();
const credits = new Map<string, CreditBudget>();

/** Lo que NUNCA debe salir hacia un buscador externo: credenciales, correos, teléfonos, direcciones web y rutas internas. */
const SENSITIVE: RegExp[] = [/\b(sk|pk|rk)-[A-Za-z0-9_-]{12,}/, /\bAIza[0-9A-Za-z_-]{20,}/, /\btvly-[A-Za-z0-9_-]{8,}/, /\btai_[a-z0-9-]{3,24}_[A-Za-z0-9_-]{16,}/, /\bBearer\s+\S{12,}/i, /\b[A-Fa-f0-9]{32,}\b/, /[\w.+-]+@[\w-]+\.[\w.-]+/, /(?:\+?\d[\s.-]?){9,}/, /https?:\/\//i, /\b(?:[A-Za-z]:\\|\/(?:etc|root|home|var|app)\/)/, /\b(password|contrase[ñn]a|secret|token|api[_ -]?key)\s*[:=]/i];
export function sensitiveReason(q: string): string | null { for (const r of SENSITIVE) if (r.test(q)) return 'parece contener un secreto, un dato personal, una dirección web o una ruta interna'; return null; }

export function validateResearchBody(value: unknown): { ok: true; input: ResearchInput } | { ok: false; message: string } {
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, message: 'El cuerpo debe ser un objeto.' };
  const extra = Object.keys(o).filter((k) => !['query', 'country', 'language', 'max'].includes(k));
  if (extra.length) return { ok: false, message: `Campos no permitidos: ${extra.join(', ')}.` };
  const query = typeof o.query === 'string' ? o.query.trim() : '';
  if (query.length < RESEARCH_LIMITS.queryMin || query.length > RESEARCH_LIMITS.queryMax || /[\u0000-\u001f<>{}]/.test(query)) return { ok: false, message: 'La consulta debe tener de 3 a 200 caracteres de texto normal.' };
  const s = sensitiveReason(query); if (s) return { ok: false, message: `La consulta se rechaza: ${s}.` };
  if (!/^[A-Z]{2}$/.test(String(o.country ?? '')) || !/^[a-z]{2}$/.test(String(o.language ?? ''))) return { ok: false, message: 'Indica country (ES) y language (es).' };
  const max = o.max === undefined ? 5 : o.max;
  if (!Number.isInteger(max) || (max as number) < 1 || (max as number) > RESEARCH_LIMITS.maxResults) return { ok: false, message: `max: entero de 1 a ${RESEARCH_LIMITS.maxResults}.` };
  return { ok: true, input: { query, country: String(o.country), language: String(o.language), max: max as number } };
}

const dataDir = () => path.dirname(dataFile('research-credits.json'));
function geminiBudget(model: string): ResearchBudget { const dir = dataDir(); const key = `${dir}|${model}`; let b = budgets.get(key); if (!b) { b = new ResearchBudget({ dir, model, limits: limitsFromEnv() }); budgets.set(key, b); } return b; }
function creditBudget(): CreditBudget { const dir = dataDir(); let b = credits.get(dir); if (!b) { b = new CreditBudget({ dir, limits: creditLimitsFromEnv() }); credits.set(dir, b); } return b; }
const cacheOf = () => new ResearchCache({ dir: dataDir(), hours: Number(process.env.RESEARCH_CACHE_HOURS) || 24 });
const dayKeys = (clientId: string, now: () => number) => { const day = new Date(now()).toISOString().slice(0, 10); return { keyClient: `${day}:${clientId}`, keyAll: `${day}:*` }; };
const dailyLimit = () => Math.min(RESEARCH_LIMITS.maxPerDayHard, Math.max(1, Number(process.env.AUTOMATION_RESEARCH_MAX_PER_DAY) || RESEARCH_LIMITS.maxPerDayDefault));

const toResults = (cits: ProviderCitation[], max: number) => {
  const seen = new Set<string>(); const results: ResearchResult[] = []; const accepted: ProviderCitation[] = [];
  for (const c of cits) {
    if (!c || typeof c.url !== 'string' || !/^https:\/\//.test(c.url) || /^https:\/\/[^/]*@/.test(c.url) || seen.has(c.url)) continue;
    seen.add(c.url); const title = String(c.title ?? c.url).replace(/[\u0000-\u001f]/g, ' ').slice(0, 160); const item = { title, url: c.url.slice(0, 500), snippet: String(c.snippet ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 400), date: typeof c.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.date) ? c.date : null };
    accepted.push({ ...item }); if (results.length < max) results.push(item);
  }
  return { results, accepted };
};

export interface RunOptions { searcher?: Searcher; now?: () => number; available?: () => boolean; budget?: ResearchBudget; creditBudget?: CreditBudget; cache?: ResearchCache; fetchImpl?: typeof fetch; provider?: ResearchProviderId; /** Clave explícita (ensayos); por defecto TAVILY_API_KEY del servidor. */ apiKey?: string }
const fail = (status: number, code: string, message: string): ResearchOutcome => ({ ok: false, status, code, message });

export async function runResearch(clientId: string, input: ResearchInput, opts: RunOptions = {}): Promise<ResearchOutcome> {
  const provider: ResearchProviderId = opts.provider ?? (process.env.RESEARCH_PROVIDER === 'gemini' ? 'gemini' : 'tavily');
  return provider === 'gemini' ? runGemini(clientId, input, opts) : runTavily(clientId, input, opts);
}

async function runTavily(clientId: string, input: ResearchInput, opts: RunOptions): Promise<ResearchOutcome> {
  const now = opts.now ?? Date.now;
  if (opts.available) { if (!opts.available()) return fail(503, 'buscador_no_configurado', 'El buscador no está configurado en la web: no se devuelve nada.'); }
  else {
    const f = tavilyKeyFormat({ TAVILY_API_KEY: opts.apiKey ?? resolveTavilyKey() }); if (f === 'ausente') return fail(503, 'buscador_no_configurado', 'Falta la clave de Tavily en el servidor: no se devuelve nada.');
    if (f !== 'tvly') return fail(503, 'clave_invalida', 'TAVILY_API_KEY no tiene el formato de una clave de Tavily (tvly-…).');
  }
  const riesgo = opts.available ? null : blockedByAccount(); if (riesgo) return fail(503, 'cuenta_con_cargos_posibles', `La cuenta de Tavily puede generar cargos (${riesgo.reasons[0] ?? 'plan de pago'}): la investigación está detenida. Desactiva el pago por uso o usa el plan gratuito y vuelve a verificar la cuenta.`);
  const s = sensitiveReason(input.query); if (s) return fail(422, 'consulta_sensible', `La consulta se rechaza: ${s}.`);
  const cb = opts.creditBudget ?? creditBudget(); const cache = opts.cache ?? cacheOf(); const limit = dailyLimit(); const { keyClient, keyAll } = dayKeys(clientId, now);
  const remaining = () => { const st = cb.status(); return { requestsToday: Math.max(0, st.limites.maxDay - st.hoy.requests), searchesToday: st.restante.creditosHoy, searchesMonth: st.restante.creditosMes, usdMonth: 0, creditsToday: st.restante.creditosHoy, creditsMonth: st.restante.creditosMes }; };
  const consumption = (c: number, fromCache: boolean, usd = 0): ResearchConsumption => ({ provider: 'tavily', fromCache, credits: c, searches: c > 0 ? 1 : 0, inputTokens: 0, outputTokens: 0, costUsd: { searches: usd, tokens: 0, total: usd }, remaining: remaining() });
  const key = ResearchCache.key('tavily', input); const hit = cache.get(key);
  if (hit) { const { results, accepted } = toResults(hit, input.max); cb.settle(0, { clientId, query: input.query, country: input.country, language: input.language, ok: true, fromCache: true, citations: accepted }); return { ok: true, results, remainingToday: Math.max(0, limit - (perDay.get(keyClient) ?? 0)), usage: consumption(0, true) }; }
  if ((perDay.get(keyClient) ?? 0) >= limit || (perDay.get(keyAll) ?? 0) >= limit * 2) return fail(429, 'limite_diario', `Tope diario de investigaciones alcanzado (${limit}).`);
  const rsv = cb.reserve(); if (!rsv.ok) return fail(429, rsv.limit === 'plan_agotado' ? 'creditos_agotados' : 'presupuesto_agotado', `${rsv.message} No se ha llamado a Tavily.`);
  perDay.set(keyClient, (perDay.get(keyClient) ?? 0) + 1); perDay.set(keyAll, (perDay.get(keyAll) ?? 0) + 1);
  const meta = { clientId, query: input.query, country: input.country, language: input.language };
  try {
    const raw = opts.searcher ? await opts.searcher(input) : await tavilySearch(input, { fetchImpl: opts.fetchImpl, apiKey: opts.apiKey });
    const out: ProviderOutput = Array.isArray(raw) ? { citations: raw, queries: [], usage: { searches: 1, credits: 1, inputTokens: 0, outputTokens: 0, estimated: true } } : { citations: (raw as ProviderOutput).citations, queries: raw.queries, usage: { searches: raw.usage.searches, credits: (raw.usage as { credits?: number }).credits ?? 1, inputTokens: raw.usage.inputTokens, outputTokens: raw.usage.outputTokens, estimated: raw.usage.estimated }, requestId: (raw as ProviderOutput).requestId };
    const { results, accepted } = toResults(out.citations, input.max); const st = cb.settle(out.usage.credits, { ...meta, ok: true, estimated: out.usage.estimated, citations: accepted, requestId: out.requestId });
    cache.put(key, accepted);
    return { ok: true, results, remainingToday: Math.max(0, limit - (perDay.get(keyClient) ?? 0)), usage: consumption(st.credits, false, st.usd) };
  } catch (e) {
    const pe = e instanceof ResearchProviderError ? e : new ResearchProviderError('proveedor_caido', 0, 'error', null, true);
    if (pe.code === 'creditos_agotados') { cb.markExhausted(); cb.settle(0, { ...meta, ok: false, code: pe.code }); return fail(429, 'creditos_agotados', 'El plan de Tavily de este mes está agotado: no se vuelve a llamar hasta el mes que viene.'); }
    if (pe.code === 'ritmo_proveedor') { cb.pauseFor(pe.retryAfterSec ?? 60); cb.settle(0, { ...meta, ok: false, code: pe.code }); return fail(429, 'ritmo_proveedor', `Tavily pide esperar ${pe.retryAfterSec ?? 60} s.`); }
    if (pe.code === 'clave_rechazada') { cb.settle(0, { ...meta, ok: false, code: pe.code }); return fail(503, 'clave_rechazada', 'Tavily rechazó la clave del servidor.'); }
    if (pe.code === 'parametros_rechazados') { cb.settle(0, { ...meta, ok: false, code: pe.code }); return fail(502, 'parametros_rechazados', 'Tavily rechazó la petición.'); }
    cb.settle(pe.billable ? 1 : 0, { ...meta, ok: false, code: pe.code, estimated: true }); // un corte o un 5xx pudieron costar un crédito: se cuenta (cortacircuitos)
    return fail(502, 'buscador_fallo', 'El buscador no respondió.');
  }
}

async function runGemini(clientId: string, input: ResearchInput, opts: RunOptions): Promise<ResearchOutcome> {
  let model = 'gemini-3.5-flash-lite';
  if (opts.available) { if (!opts.available()) return fail(503, 'buscador_no_configurado', 'El buscador no está configurado en la web: no se devuelve nada.'); }
  else {
    const fmt = researchKeyFormat();
    if (fmt === 'ausente') return fail(503, 'buscador_no_configurado', 'Falta la clave exclusiva de investigación: no se devuelve nada.');
    if (fmt !== 'ai_studio') return fail(503, 'clave_invalida', fmt === 'oauth_AQ' ? 'La clave de investigación es una credencial OAuth («AQ.»): hace falta una clave de Google AI Studio.' : 'La clave de investigación no tiene el formato de una clave de Google AI Studio.');
    const m = researchModel(); if (!m.ok) return fail(503, m.code, m.message); model = m.model;
  }
  const s = sensitiveReason(input.query); if (s) return fail(422, 'consulta_sensible', `La consulta se rechaza: ${s}.`);
  const limit = dailyLimit(); const now = opts.now ?? Date.now; const { keyClient, keyAll } = dayKeys(clientId, now);
  if ((perDay.get(keyClient) ?? 0) >= limit || (perDay.get(keyAll) ?? 0) >= limit * 2) return fail(429, 'limite_diario', `Tope diario de investigaciones alcanzado (${limit}).`);
  const budget = opts.budget ?? geminiBudget(model); const rsv = budget.reserve();
  if (!rsv.ok) return fail(429, 'presupuesto_agotado', `${rsv.message} No se ha llamado a Google.`);
  perDay.set(keyClient, (perDay.get(keyClient) ?? 0) + 1); perDay.set(keyAll, (perDay.get(keyAll) ?? 0) + 1);
  const meta = { clientId, query: input.query, country: input.country, language: input.language };
  const searcher = opts.searcher ?? (async (i: ResearchInput) => searchWithInteractions({ query: i.query, country: i.country, language: i.language }, { model }));
  try {
    const raw = await searcher(input); const out: SearchOutput = Array.isArray(raw) ? { citations: raw, queries: [], usage: { searches: 1, inputTokens: 0, outputTokens: 0, estimated: true } } : (raw as SearchOutput);
    const { results, accepted } = toResults(out.citations, input.max);
    const cost = budget.settle(out.usage as Usage, { ...meta, queries: out.queries, citations: accepted.map((c) => ({ title: c.title, url: c.url })), ok: true }); const st = budget.status();
    return { ok: true, results, remainingToday: Math.max(0, limit - (perDay.get(keyClient) ?? 0)), usage: { provider: 'gemini', fromCache: false, credits: 0, searches: out.usage.searches, inputTokens: out.usage.inputTokens, outputTokens: out.usage.outputTokens, costUsd: { searches: cost.usdSearches, tokens: cost.usdTokens, total: cost.usdTotal }, remaining: { requestsToday: st.restante.peticionesHoy, searchesToday: st.restante.busquedasHoy, searchesMonth: st.restante.busquedasMes, usdMonth: st.restante.usdMes, creditsToday: 0, creditsMonth: 0 } } };
  } catch {
    budget.settle({ searches: 1, inputTokens: 0, outputTokens: 0, estimated: true }, { ...meta, queries: [], citations: [], ok: false });
    return fail(502, 'buscador_fallo', 'El buscador no respondió.');
  }
}

export function resetResearchCounters(): void { perDay.clear(); budgets.clear(); credits.clear(); }
