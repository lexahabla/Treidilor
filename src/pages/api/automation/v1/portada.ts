/** GET /api/automation/v1/portada — estructura PÚBLICA de la portada activa para el Agente 06 (alcance `portada:read`, interruptor `AUTOMATION_READ_V2_ENABLED`). Solo lectura de lo que ya ve el público. */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../lib/automationApi';
import { readPortada } from '../../../../lib/automationReads';
import { audited, gate, methodNotAllowed } from '../../../../lib/automationRoute';

export const prerender = false;

export const GET: APIRoute = ({ request }) => {
  const g = gate(request, 'portada:read', 'readV2');
  if (!g.ok) return g.response;
  if ([...new URL(request.url).searchParams.keys()].length) { audited(g.base, 400, { reason: 'parametros' }); return automationJson(400, { success: false, code: 'parametros_no_validos', message: 'Esta ruta no admite parámetros.' }); }
  const r = readPortada();
  audited(g.base, 200, { items: r.available ? 1 : 0 });
  return automationJson(200, { success: true, schema: 'automation-portada/1', generatedAt: new Date().toISOString(), ...r });
};

export const ALL: APIRoute = ({ request }) => methodNotAllowed('readV2', 'GET');
