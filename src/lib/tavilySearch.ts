/**
 * ADAPTADOR DE TAVILY PARA LA INVESTIGACIÓN DE LOS AGENTES (`research:search`). Contrato leído de la documentación oficial el 20/11/2026 (docs.tavily.com: endpoint /search, créditos, límites):
 *   POST https://api.tavily.com/search · `Authorization: Bearer tvly-…` · cuerpo JSON · respuesta con `results[]` (title, url, content, score, published_date) y `usage.credits`.
 * Decisiones de seguridad y de coste (no negociables desde fuera):
 *   · BÚSQUEDA BÁSICA siempre (`search_depth: "basic"` = 1 crédito); nunca `advanced` (2), ni `auto_parameters` (2), ni respuestas generadas por IA, ni contenido bruto, ni imágenes;
 *   · sin `max_age_hours` (evita el modo de captura en vivo, que puede dar 434 en planes gratuitos);
 *   · solo se envían la consulta (ya validada: sin secretos ni datos privados), el país (nombre en inglés, solo los conocidos), el idioma y el número de resultados;
 *   · la clave vive SOLO en `TAVILY_API_KEY` del servidor y nunca se registra ni se devuelve;
 *   · lo que vuelve es DATO NO FIABLE (extracto de una página externa): aquí solo se limpia y se acota; la defensa frente a instrucciones maliciosas la completa el Director.
 * Códigos documentados: 400/422 petición no válida · 401 clave · 429 ritmo (con Retry-After) · 432 límite del plan o de la clave · 433 límite de pago por uso · 434 capacidad · 500.
 */
export const TAVILY_URL = 'https://api.tavily.com/search';
/** Tavily espera el país como nombre en inglés y en minúsculas; solo se envía si lo conocemos (si no, se omite). */
export const COUNTRY_NAMES: Readonly<Record<string, string>> = Object.freeze({ ES: 'spain', DE: 'germany', FR: 'france', IT: 'italy', GB: 'united kingdom', PT: 'portugal', NL: 'netherlands', BE: 'belgium', AT: 'austria', CH: 'switzerland', IE: 'ireland', PL: 'poland', SE: 'sweden', DK: 'denmark', NO: 'norway', FI: 'finland', US: 'united states', CA: 'canada', MX: 'mexico', BR: 'brazil', AR: 'argentina', CL: 'chile', CO: 'colombia', AU: 'australia', JP: 'japan' });

import { storedKeyForEnv } from './aiKeysStore';

/** La clave de Tavily: variable de entorno del servidor o, si no, la guardada en el almacén de claves del panel (el mismo que usan las claves de IA). Nunca se devuelve al navegador. */
export function resolveTavilyKey(env: NodeJS.ProcessEnv = process.env): string { const e = String(env.TAVILY_API_KEY ?? '').trim(); return e || storedKeyForEnv('TAVILY_API_KEY').trim(); }

export type TavilyKeyFormat = 'ausente' | 'tvly' | 'desconocido';
export function tavilyKeyFormat(env: NodeJS.ProcessEnv = process.env): TavilyKeyFormat {
  const k = String(env.TAVILY_API_KEY ?? '').trim();
  if (!k) return 'ausente'; return /^tvly-[A-Za-z0-9_-]{16,}$/.test(k) ? 'tvly' : 'desconocido';
}

export interface ProviderCitation { title: string; url: string; snippet?: string; date?: string | null }
export interface ProviderUsage { searches: number; credits: number; inputTokens: number; outputTokens: number; estimated?: boolean }
export interface ProviderOutput { citations: ProviderCitation[]; queries: string[]; usage: ProviderUsage; requestId?: string | null }
export type ProviderErrorCode = 'clave_rechazada' | 'creditos_agotados' | 'ritmo_proveedor' | 'parametros_rechazados' | 'proveedor_caido';
/** Error de proveedor con lo que el presupuesto necesita saber: si pudo costar créditos y cuánto esperar. */
export class ResearchProviderError extends Error {
  constructor(public code: ProviderErrorCode, public status: number, message: string, public retryAfterSec: number | null = null, public billable = false) { super(message); this.name = 'ResearchProviderError'; }
}

export interface TavilyInput { query: string; country: string; language: string; max: number }

/** Cuerpo exacto de la petición: solo lo imprescindible y siempre básico. Pura: se prueba sin red. */
export function buildTavilyBody(i: TavilyInput): Record<string, unknown> {
  const body: Record<string, unknown> = { query: i.query, search_depth: 'basic', topic: 'general', max_results: Math.min(Math.max(1, i.max), 10), include_answer: false, include_raw_content: false, include_images: false, include_favicon: false, include_published_date: true, include_usage: true, auto_parameters: false };
  const country = COUNTRY_NAMES[i.country]; if (country) body.country = country;
  if (/^[a-z]{2}$/.test(i.language)) body.language = i.language;
  return body;
}

/** `published_date` llega en formatos variables (o null): se normaliza a AAAA-MM-DD o se descarta. */
export function normalizeDate(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null; const t = Date.parse(v); if (!Number.isFinite(t)) return null;
  const d = new Date(t); const y = d.getUTCFullYear(); if (y < 1990 || t > Date.now() + 86_400_000) return null; return d.toISOString().slice(0, 10);
}
const clean = (s: unknown, max: number) => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Extrae resultados y créditos de la respuesta. Sin `usage` se asume 1 crédito (búsqueda básica) y se marca como estimado. */
export function parseTavilyResponse(json: unknown): ProviderOutput {
  const j = (json ?? {}) as Record<string, any>; const list: any[] = Array.isArray(j.results) ? j.results : [];
  const citations: ProviderCitation[] = [];
  for (const r of list) { if (!r || typeof r.url !== 'string') continue; citations.push({ title: clean(r.title, 160) || r.url, url: r.url, snippet: clean(r.content, 400), date: normalizeDate(r.published_date) }); }
  const credits = typeof j.usage?.credits === 'number' && j.usage.credits >= 0 ? j.usage.credits : null;
  return { citations, queries: typeof j.query === 'string' ? [j.query.slice(0, 200)] : [], usage: { searches: 1, credits: credits ?? 1, inputTokens: 0, outputTokens: 0, ...(credits === null ? { estimated: true } : {}) }, requestId: typeof j.request_id === 'string' ? j.request_id.slice(0, 80) : null };
}

/** Traduce el estado HTTP a un error de proveedor. Los rechazos antes de buscar (400/401/422/429/432/433) no cuestan créditos; un 5xx o un corte pueden haberlos costado. */
export function classifyTavilyError(status: number, retryAfter: string | null): ResearchProviderError {
  const ra = retryAfter && /^\d{1,5}$/.test(retryAfter) ? Number(retryAfter) : null;
  if (status === 401) return new ResearchProviderError('clave_rechazada', status, 'Tavily rechazó la clave.');
  if (status === 432 || status === 433) return new ResearchProviderError('creditos_agotados', status, status === 432 ? 'Tavily: límite del plan o de la clave alcanzado.' : 'Tavily: límite de pago por uso alcanzado.');
  if (status === 429) return new ResearchProviderError('ritmo_proveedor', status, 'Tavily: demasiadas peticiones.', ra ?? 60);
  if (status === 400 || status === 422) return new ResearchProviderError('parametros_rechazados', status, 'Tavily rechazó los parámetros.');
  return new ResearchProviderError('proveedor_caido', status, `Tavily respondió ${status}.`, ra, true);
}

export interface TavilyOptions { apiKey?: string; fetchImpl?: typeof fetch; timeoutMs?: number }
export async function tavilySearch(input: TavilyInput, opts: TavilyOptions = {}): Promise<ProviderOutput> {
  const apiKey = String(opts.apiKey ?? resolveTavilyKey()).trim();
  if (!apiKey) throw new ResearchProviderError('clave_rechazada', 401, 'Falta TAVILY_API_KEY.');
  let res: Response;
  try { res = await (opts.fetchImpl ?? fetch)(TAVILY_URL, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000), headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, body: JSON.stringify(buildTavilyBody(input)) }); }
  catch { throw new ResearchProviderError('proveedor_caido', 0, 'No se pudo contactar con Tavily.', null, true); }
  if (!res.ok) throw classifyTavilyError(res.status, res.headers.get('retry-after'));
  let json: unknown; try { json = await res.json(); } catch { throw new ResearchProviderError('proveedor_caido', res.status, 'Respuesta de Tavily ilegible.', null, true); }
  return parseTavilyResponse(json);
}
