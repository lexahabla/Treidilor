/**
 * POST /api/automation/v1/proposals — un agente deja una PROPUESTA PENDIENTE (alcance exclusivo `proposals:create`, interruptor `AUTOMATION_PROPOSALS_ENABLED`).
 * Cabeceras: Authorization: Bearer tai_…, Idempotency-Key (obligatoria), X-Execution-Id (opcional). Solo escribe en la cola de propuestas: nunca aplica nada.
 * Respuestas: 201 creada · 200 repetida (misma clave y carga) · 400/409/413/415/422/423/429. Otros métodos → 405.
 */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../../lib/automationApi';
import { createProposal } from '../../../../../lib/automationProposals';
import { audited, gate, methodNotAllowed, readJsonBody } from '../../../../../lib/automationRoute';

export const prerender = false;
const MAX_BODY = 64 * 1024;

export const POST: APIRoute = async ({ request }) => {
  const g = gate(request, 'proposals:create', 'proposals');
  if (!g.ok) return g.response;
  const body = await readJsonBody(request, MAX_BODY);
  if (!body.ok) { audited(g.base, body.response.status, { reason: 'cuerpo' }); return body.response; }
  try {
    const r = createProposal(g.client.id, body.value, { idempotencyKey: request.headers.get('idempotency-key') ?? undefined, executionId: request.headers.get('x-execution-id') ?? undefined });
    if (!r.ok) { audited(g.base, r.status, { reason: r.code }); return automationJson(r.status, { success: false, code: r.code, message: r.message }); }
    audited(g.base, r.created ? 201 : 200, { items: 1, detail: `propuesta=${r.proposal.id} agente=${r.proposal.agent} tipo=${r.proposal.type}` });
    return automationJson(r.created ? 201 : 200, { success: true, schema: 'automation-proposal/1', repeated: !r.created, proposal: r.proposal });
  } catch {
    audited(g.base, 500, { reason: 'error_interno' });
    return automationJson(500, { success: false, code: 'error_interno', message: 'No se pudo guardar la propuesta.' });
  }
};

export const ALL: APIRoute = ({ request }) => methodNotAllowed('proposals', 'POST');
