/**
 * COMPROBACIÓN DE LA CUENTA DE TAVILY (plan gratuito y ausencia de cargos automáticos). Usa el endpoint oficial de uso `GET https://api.tavily.com/usage` (documentación leída el 20/11/2026): devuelve el plan
 * (`account.current_plan`, `plan_usage`, `plan_limit`), el pago por uso (`paygo_usage`, `paygo_limit`) y el límite de la clave (`key.limit`). La documentación NO dice si esa consulta gasta créditos (no se usa en el
 * ensayo de 1 crédito: se hace al guardar la clave) ni cuál es su límite de ritmo (se espera ≥ 60 s entre comprobaciones). Resultados:
 *   · `gratuito_sin_cargos` — plan gratuito (Researcher) con ≤ 1 000 créditos y sin pago por uso activo (`certeza` alta si `paygo_limit` es 0, media si el campo no consta);
 *   · `riesgo_de_cargos` — plan de pago, pago por uso con límite > 0 o ya usado: la investigación NO arranca (sin excepciones);
 *   · `no_concluyente` — respuesta incompleta o límite de ritmo; `clave_rechazada`; `error_de_red`.
 * Lo guardado (`tavily-account.json`, carpeta de datos) contiene SOLO el veredicto y los números del plan: nunca la clave. Aun con veredicto bueno, quien pone el tope final es el presupuesto en créditos
 * (nunca por encima de la cuota gratuita) y, si no hay tarjeta en la cuenta, Tavily detiene las peticiones al agotarse el plan.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dataFile } from './paths';

export type AccountVerdict = 'gratuito_sin_cargos' | 'riesgo_de_cargos' | 'no_concluyente' | 'clave_rechazada' | 'error_de_red';
export interface AccountReport { verdict: AccountVerdict; certainty: 'alta' | 'media' | null; plan: string | null; planUsage: number | null; planLimit: number | null; paygoUsage: number | null; paygoLimit: number | null; keyLimit: number | null; keyUsage: number | null; reasons: string[]; checkedAt: string }
export const USAGE_URL = 'https://api.tavily.com/usage';
export const FREE_PLAN_RE = /^(researcher|free|gratuit[oa]?)\b/i;
export const FREE_CREDITS = 1000;
export const MIN_SECONDS_BETWEEN_CHECKS = 60;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Evalúa la respuesta de `/usage`. Pura: se prueba sin red. */
export function evaluateUsage(json: unknown, now = Date.now()): AccountReport {
  const j = (json ?? {}) as Record<string, any>; const acc = (j.account ?? {}) as Record<string, any>; const key = (j.key ?? {}) as Record<string, any>;
  const plan = typeof acc.current_plan === 'string' ? acc.current_plan.slice(0, 40) : null; const planLimit = num(acc.plan_limit); const planUsage = num(acc.plan_usage); const paygoLimit = num(acc.paygo_limit); const paygoUsage = num(acc.paygo_usage);
  const base = { plan, planUsage, planLimit, paygoUsage, paygoLimit, keyLimit: num(key.limit), keyUsage: num(key.usage), checkedAt: new Date(now).toISOString() };
  const reasons: string[] = []; let verdict: AccountVerdict; let certainty: 'alta' | 'media' | null = null;
  if (!plan) { return { ...base, verdict: 'no_concluyente', certainty, reasons: ['La respuesta no indica el plan de la cuenta.'] }; }
  const free = FREE_PLAN_RE.test(plan);
  if (!free) reasons.push(`El plan «${plan}» no es el gratuito.`);
  if (free && planLimit !== null && planLimit > FREE_CREDITS) reasons.push(`El límite del plan (${planLimit}) supera los ${FREE_CREDITS} créditos del plan gratuito.`);
  if (paygoLimit !== null && paygoLimit > 0) reasons.push(`El pago por uso está activo con un límite de ${paygoLimit}.`);
  if (paygoUsage !== null && paygoUsage > 0) reasons.push(`Ya hay consumo de pago por uso (${paygoUsage}).`);
  if (reasons.length) verdict = 'riesgo_de_cargos';
  else if (free) { verdict = 'gratuito_sin_cargos'; certainty = paygoLimit === 0 ? 'alta' : 'media'; reasons.push(paygoLimit === 0 ? 'Plan gratuito con pago por uso a 0.' : 'Plan gratuito; la respuesta no indica pago por uso activo (confírmalo en app.tavily.com/billing: sin método de pago).'); }
  else verdict = 'no_concluyente';
  return { ...base, verdict, certainty, reasons };
}

export interface VerifyOptions { fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number }
/** Llama a `GET /usage` con la clave. Nunca devuelve ni registra la clave. */
export async function verifyTavilyAccount(apiKey: string, opts: VerifyOptions = {}): Promise<AccountReport> {
  const now = (opts.now ?? Date.now)(); const empty = { plan: null, planUsage: null, planLimit: null, paygoUsage: null, paygoLimit: null, keyLimit: null, keyUsage: null, checkedAt: new Date(now).toISOString() };
  let res: Response;
  try { res = await (opts.fetchImpl ?? fetch)(USAGE_URL, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000), headers: { authorization: `Bearer ${apiKey}` } }); }
  catch { return { ...empty, verdict: 'error_de_red', certainty: null, reasons: ['No se pudo contactar con Tavily.'] }; }
  if (res.status === 401) return { ...empty, verdict: 'clave_rechazada', certainty: null, reasons: ['Tavily rechazó la clave.'] };
  if (res.status === 429) return { ...empty, verdict: 'no_concluyente', certainty: null, reasons: [`Tavily pide esperar (${res.headers.get('retry-after') ?? '?'} s): repite la comprobación más tarde.`] };
  if (!res.ok) return { ...empty, verdict: 'no_concluyente', certainty: null, reasons: [`Tavily respondió ${res.status}.`] };
  let json: unknown; try { json = await res.json(); } catch { return { ...empty, verdict: 'no_concluyente', certainty: null, reasons: ['Respuesta ilegible.'] }; }
  return evaluateUsage(json, now);
}

const FILE = () => dataFile('tavily-account.json');
export function readAccountReport(): AccountReport | null { try { const j = JSON.parse(fs.readFileSync(FILE(), 'utf8')); return j && typeof j.verdict === 'string' ? (j as AccountReport) : null; } catch { return null; } }
export function writeAccountReport(r: AccountReport): void { const f = FILE(); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(r, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f); }
export function clearAccountReport(): void { try { fs.rmSync(FILE(), { force: true }); } catch { /* nada que borrar */ } }
/** ¿Se debe frenar la investigación por riesgo de cargos? Solo con veredicto de riesgo y sin permiso de pago explícito. */
/** Una cuenta con riesgo de cargos bloquea SIEMPRE la investigación: `TAVILY_ALLOW_PAID` ya no la desbloquea (decisión del propietario, 30/11/2026: nunca de pago). */
export function blockedByAccount(_env: NodeJS.ProcessEnv = process.env): AccountReport | null { const r = readAccountReport(); return r && r.verdict === 'riesgo_de_cargos' ? r : null; }
export function accountSecondsSinceCheck(now = Date.now()): number | null { const r = readAccountReport(); return r ? Math.max(0, Math.floor((now - Date.parse(r.checkedAt)) / 1000)) : null; }
