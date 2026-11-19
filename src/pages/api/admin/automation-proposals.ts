/**
 * ==============================================================================
 * TREIDILOR — API ADMIN: PROPUESTAS DE LOS AGENTES (consulta y decisión humana)
 * ==============================================================================
 * GET  /api/admin/automation-proposals[?state=pendiente|aprobada|rechazada|caducada][&agent=00-13][&limit=N]   Lista (con recuentos por estado y nombre del cliente).
 * GET  /api/admin/automation-proposals?id=pr_…                                                                  Detalle completo (carga, evidencias, decisión e historial).
 * POST { action:'decide', id, decision:'aprobada'|'rechazada', note? }  Registra LA decisión de la persona de la sesión (única e irreversible). NO aplica nada: aprobar no cambia
 *      catálogo, precios, categorías, portada ni importaciones.
 * POST { action:'preview', id }  /  { action:'apply', id, previewToken, confirm:true }   SEGUNDA acción: previsualiza y registra la aplicación SIMULADA (no escribe datos comerciales).
 *      Tras `AUTOMATION_APPLY_ENABLED=true` (apagado por defecto); ver `automationApply.ts`.
 * Seguridad: administrador (401), CSRF (`sameOrigin` + X-Automation-Admin: 1 + JSON), cuerpo ≤ 4 KiB, otros métodos 405. Responsable = usuario de la sesión (no se acepta por el cuerpo).
 * Desactivada por defecto: 404 sin AUTOMATION_API_ENABLED=true y AUTOMATION_PROPOSALS_ENABLED=true. Archivo dañado → 423 y no se sobrescribe.
 * ==============================================================================
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../lib/adminAuth';
import { sameOrigin } from '../../../lib/alertsHttp';
import { audit, automationJson, disabledResponse, featureEnabled, listClients } from '../../../lib/automationApi';
import { applyProposal, executorInfo, previewProposal } from '../../../lib/automationApply';
import { DECISIONS, decideProposal, getProposalAdmin, listProposalsAdmin, restoreFromBackup, storeHealth } from '../../../lib/automationProposals';

export const prerender = false;

const MAX_BODY = 4096;
const STATES = ['pendiente', 'aprobada', 'rechazada', 'caducada'] as const;
const err = (status: number, code: string, message: string) => automationJson(status, { success: false, code, message });

function clientNames(): Record<string, string> {
  const l = listClients();
  return l.status === 'ok' ? Object.fromEntries(l.clients.map((c) => [c.id, c.name])) : {};
}

export const GET: APIRoute = ({ request }) => {
  if (!featureEnabled('proposals')) return disabledResponse();
  const unauthorized = requireAdminAuth(request);
  if (unauthorized) return unauthorized;
  const sp = new URL(request.url).searchParams;
  if ([...sp.keys()].some((k) => !['state', 'agent', 'limit', 'id', 'health'].includes(k))) return err(400, 'parametros_no_validos', 'Parámetros no permitidos.');
  if (sp.get('health') !== null) return automationJson(200, { success: true, schema: 'automation-proposal-store-health/1', health: storeHealth() });
  const id = sp.get('id');
  if (id !== null) {
    const r = getProposalAdmin(id);
    return r.ok ? automationJson(200, { success: true, schema: 'automation-proposal-admin/1', proposal: r.proposal, clients: clientNames(), applyEnabled: featureEnabled('apply'), executor: executorInfo(r.proposal.type) }) : err(r.status, r.code, r.message);
  }
  const state = sp.get('state'); const agent = sp.get('agent'); const limitRaw = sp.get('limit');
  if ((state !== null && !(STATES as readonly string[]).includes(state)) || (agent !== null && !/^(0[0-9]|1[0-3])$/.test(agent)) || (limitRaw !== null && !/^\d{1,3}$/.test(limitRaw))) return err(400, 'parametros_no_validos', 'Estado, agente o límite no válidos.');
  const r = listProposalsAdmin({ state: (state ?? undefined) as never, agent: agent ?? undefined, limit: limitRaw ? Number(limitRaw) : 100 });
  return r.ok ? automationJson(200, { success: true, schema: 'automation-proposal-admin/1', counts: r.counts, proposals: r.proposals, clients: clientNames() }) : err(r.status, r.code, r.message);
};

export const POST: APIRoute = async ({ request }) => {
  if (!featureEnabled('proposals')) return disabledResponse();
  const unauthorized = requireAdminAuth(request);
  if (unauthorized) return unauthorized;
  if (!sameOrigin(request) || request.headers.get('x-automation-admin') !== '1' || !/application\/json/i.test(request.headers.get('content-type') ?? '')) return err(403, 'peticion_no_permitida', 'Petición no permitida.');
  const raw = await request.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY) return err(413, 'cuerpo_demasiado_grande', 'Cuerpo demasiado grande.');
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('no objeto'); } catch { return err(400, 'json_no_valido', 'JSON no válido.'); }
  const permitidos = new Set(['action', 'id', 'decision', 'note', 'previewToken', 'confirm']);
  if (body.action === 'recover') {
    const u0 = getSessionUser(request);
    if (!u0) return err(401, 'no_autorizado', 'Sesión no válida.');
    if (!u0.master) return err(403, 'permiso_insuficiente', 'La recuperación del almacén solo la puede hacer el administrador principal.');
    if (Object.keys(body).some((k) => k !== 'action')) return err(400, 'campos_no_permitidos', 'La recuperación no admite más campos.');
    const rec = restoreFromBackup();
    audit({ event: 'recuperacion_cola', scope: 'panel', method: 'POST', path: '/api/admin/automation-proposals', status: rec.ok ? 200 : rec.status, detail: `usuario=${u0.id} ${rec.ok ? `restauradas=${rec.restored} copia=${rec.corruptCopy}` : `rechazada=${rec.code}`}` });
    return rec.ok ? automationJson(200, { success: true, restored: rec.restored, corruptCopy: rec.corruptCopy, notice: 'Almacén recuperado desde la copia. El archivo dañado se conserva aparte.' }) : err(rec.status, rec.code, rec.message);
  }
  if (Object.keys(body).some((k) => !permitidos.has(k))) return err(400, 'campos_no_permitidos', 'Campos no permitidos (el responsable es siempre el usuario de la sesión).');
  if (body.action === 'preview' || body.action === 'apply') {
    if (!featureEnabled('apply')) return err(403, 'aplicacion_desactivada', 'La aplicación de propuestas está desactivada (AUTOMATION_APPLY_ENABLED).');
    if (typeof body.id !== 'string') return err(400, 'peticion_no_valida', 'Indica el id de la propuesta.');
    const u = getSessionUser(request);
    if (!u) return err(401, 'no_autorizado', 'Sesión no válida.');
    const actor = { id: u.id, name: u.name || u.username, master: Boolean(u.master) };
    if (body.action === 'preview') {
      const p = previewProposal(body.id, actor);
      audit({ event: 'previsualizacion_propuesta', scope: 'panel', method: 'POST', path: '/api/admin/automation-proposals', status: p.ok ? 200 : p.status, detail: `propuesta=${body.id} usuario=${u.id}${p.ok ? '' : ` motivo=${p.code}`}` });
      return p.ok ? automationJson(200, { success: true, schema: 'automation-preview/1', ...p }) : err(p.status, p.code, p.message);
    }
    const a = applyProposal(body.id, actor, { previewToken: body.previewToken, confirm: body.confirm });
    audit({ event: 'aplicacion_propuesta', clientId: a.ok ? a.proposal.clientId : undefined, scope: 'panel', method: 'POST', path: '/api/admin/automation-proposals', status: a.ok ? 200 : a.status, detail: `propuesta=${body.id} usuario=${u.id} ${a.ok ? (a.applied ? 'aplicada_simulada' : 'repetida') : `rechazada=${a.code}`}` });
    return a.ok ? automationJson(200, { success: true, applied: a.applied, simulated: true, wroteData: false, notice: 'Aplicación SIMULADA registrada. No se ha modificado ningún dato comercial.', proposal: a.proposal }) : err(a.status, a.code, a.message);
  }
  if (body.action !== 'decide') return err(400, 'accion_no_valida', 'Acción no válida.');
  if (typeof body.id !== 'string' || !(DECISIONS as readonly unknown[]).includes(body.decision)) return err(400, 'peticion_no_valida', 'Indica id y decisión (aprobada o rechazada).');
  const user = getSessionUser(request);
  if (!user) return err(401, 'no_autorizado', 'Sesión no válida.');
  const r = decideProposal(body.id, body.decision, { id: user.id, name: user.name || user.username }, body.note);
  if (!r.ok) return err(r.status, r.code, r.message);
  if (r.decided) audit({ event: 'decision_propuesta', clientId: r.proposal.clientId, scope: 'panel', method: 'POST', path: '/api/admin/automation-proposals', status: 200, detail: `propuesta=${r.proposal.id} decision=${r.proposal.state} usuario=${user.id}` });
  return automationJson(200, { success: true, decided: r.decided, applied: false, notice: 'Decisión registrada. No se ha aplicado ningún cambio al catálogo, precios, categorías ni portada.', proposal: r.proposal });
};

export const ALL: APIRoute = ({ request }) => {
  if (!featureEnabled('proposals')) return disabledResponse();
  return automationJson(405, { success: false, code: 'metodo_no_permitido', message: 'Sólo GET y POST.' }, { Allow: 'GET, POST' });
};
