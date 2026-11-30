/**
 * POST /api/automation/v1/research/search — investigación web de SOLO LECTURA para los agentes (alcance exclusivo `research:search`, interruptor `AUTOMATION_RESEARCH_ENABLED`).
 * Cuerpo: { query, country, language, max? }. Devuelve citas (título + URL https) sin texto generado; tope diario; sin clave del buscador → 503. No escribe nada. Otros métodos → 405.
 */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../../lib/automationApi';
import { runResearch, validateResearchBody } from '../../../../../lib/automationResearch';
import { audited, gate, methodNotAllowed, readJsonBody } from '../../../../../lib/automationRoute';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const g = gate(request, 'research:search', 'research');
  if (!g.ok) return g.response;
  const body = await readJsonBody(request, 2 * 1024);
  if (!body.ok) { audited(g.base, body.response.status, { reason: 'cuerpo' }); return body.response; }
  const v = validateResearchBody(body.value);
  if (!v.ok) { audited(g.base, 422, { reason: 'parametros' }); return automationJson(422, { success: false, code: 'parametros_no_validos', message: v.message }); }
  const r = await runResearch(g.client.id, v.input);
  if (!r.ok) { audited(g.base, r.status, { reason: r.code }); return automationJson(r.status, { success: false, code: r.code, message: r.message }); }
  audited(g.base, 200, { items: r.results.length });
  return automationJson(200, { success: true, schema: 'automation-research/1', results: r.results, remainingToday: r.remainingToday, usage: r.usage });
};

export const ALL: APIRoute = ({ request }) => methodNotAllowed('research', 'POST');
