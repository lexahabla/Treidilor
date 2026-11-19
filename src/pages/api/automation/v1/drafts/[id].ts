/** GET /api/automation/v1/drafts/{id} — el cliente que lo creó consulta su borrador (y solo el suyo). Alcance `drafts:write`, interruptor `AUTOMATION_DRAFTS_ENABLED`. No hay otro método. */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../../lib/automationApi';
import { getDraft } from '../../../../../lib/automationDrafts';
import { audited, gate, methodNotAllowed } from '../../../../../lib/automationRoute';

export const prerender = false;

export const GET: APIRoute = ({ request, params }) => {
  const g = gate(request, 'drafts:write', 'drafts');
  if (!g.ok) return g.response;
  const r = getDraft(g.client.id, String(params.id ?? ''));
  if (!r.ok) { audited(g.base, r.status, { reason: r.code }); return automationJson(r.status, { success: false, code: r.code, message: r.message }); }
  audited(g.base, 200, { items: 1 });
  return automationJson(200, { success: true, schema: 'automation-draft/1', draft: r.draft });
};

export const ALL: APIRoute = () => methodNotAllowed('drafts', 'GET');
