/** GET /api/automation/v1/proposals/{id} — el cliente que la creó consulta su propuesta (y solo la suya). Alcance `proposals:create`, interruptor `AUTOMATION_PROPOSALS_ENABLED`. */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../../lib/automationApi';
import { getProposal } from '../../../../../lib/automationProposals';
import { audited, gate, methodNotAllowed } from '../../../../../lib/automationRoute';

export const prerender = false;

export const GET: APIRoute = ({ request, params }) => {
  const g = gate(request, 'proposals:create', 'proposals');
  if (!g.ok) return g.response;
  const r = getProposal(g.client.id, String(params.id ?? ''));
  if (!r.ok) { audited(g.base, r.status, { reason: r.code }); return automationJson(r.status, { success: false, code: r.code, message: r.message }); }
  audited(g.base, 200, { items: 1 });
  return automationJson(200, { success: true, schema: 'automation-proposal/1', proposal: r.proposal });
};

export const ALL: APIRoute = ({ request }) => methodNotAllowed('proposals', 'GET');
