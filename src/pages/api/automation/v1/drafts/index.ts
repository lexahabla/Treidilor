/**
 * POST /api/automation/v1/drafts — un agente deja un BORRADOR de texto (alcance exclusivo `drafts:write`, interruptor `AUTOMATION_DRAFTS_ENABLED`). Nunca publica nada.
 * GET  /api/automation/v1/drafts — lista (sin cuerpo) los borradores del propio cliente. Cabeceras: Authorization: Bearer tai_…, Idempotency-Key (obligatoria en POST), X-Execution-Id (opcional).
 * Respuestas: 201 creado · 200 repetido (misma clave y contenido) · 400/409/413/415/422/423/429. Otros métodos → 405.
 */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../../lib/automationApi';
import { createDraft, listDrafts } from '../../../../../lib/automationDrafts';
import { audited, gate, methodNotAllowed, readJsonBody } from '../../../../../lib/automationRoute';

export const prerender = false;
const MAX_BODY = 40 * 1024;

export const POST: APIRoute = async ({ request }) => {
  const g = gate(request, 'drafts:write', 'drafts');
  if (!g.ok) return g.response;
  const body = await readJsonBody(request, MAX_BODY);
  if (!body.ok) { audited(g.base, body.response.status, { reason: 'cuerpo' }); return body.response; }
  try {
    const r = createDraft(g.client.id, body.value, { idempotencyKey: request.headers.get('idempotency-key') ?? undefined, executionId: request.headers.get('x-execution-id') ?? undefined });
    if (!r.ok) { audited(g.base, r.status, { reason: r.code }); return automationJson(r.status, { success: false, code: r.code, message: r.message }); }
    audited(g.base, r.created ? 201 : 200, { items: 1, detail: `borrador=${r.draft.id} agente=${r.draft.agent} tipo=${r.draft.kind}` });
    return automationJson(r.created ? 201 : 200, { success: true, schema: 'automation-draft/1', repeated: !r.created, draft: r.draft });
  } catch {
    audited(g.base, 500, { reason: 'error_interno' });
    return automationJson(500, { success: false, code: 'error_interno', message: 'No se pudo guardar el borrador.' });
  }
};

export const GET: APIRoute = ({ request, url }) => {
  const g = gate(request, 'drafts:write', 'drafts');
  if (!g.ok) return g.response;
  const r = listDrafts(g.client.id, Number(url.searchParams.get('limit') ?? '0'));
  if (!r.ok) { audited(g.base, r.status, { reason: r.code }); return automationJson(r.status, { success: false, code: r.code, message: r.message }); }
  audited(g.base, 200, { items: r.drafts.length });
  return automationJson(200, { success: true, schema: 'automation-draft-list/1', drafts: r.drafts });
};

export const ALL: APIRoute = () => methodNotAllowed('drafts', 'GET y POST');
