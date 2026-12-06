/** GET /api/automation/v2/comercio?cycles=1-10 — resultado del motor comercial para el Director (alcance EXCLUSIVO `comercio:read`, interruptor `AUTOMATION_COMERCIO_ENABLED`). SOLO lectura: no invoca el motor. */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../lib/automationApi';
import { COMERCIO_LIMITS, COMERCIO_SCHEMA, readComercio } from '../../../../lib/automationComercio';
import { audited, gate, methodNotAllowed } from '../../../../lib/automationRoute';

export const prerender = false;

export const GET: APIRoute = ({ request }) => {
  const g = gate(request, 'comercio:read', 'comercio');
  if (!g.ok) return g.response;
  const sp = new URL(request.url).searchParams; const keys = [...sp.keys()];
  const raw = sp.get('cycles');
  const cycles = raw === null ? COMERCIO_LIMITS.defaultCiclos : /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
  if (keys.some((k) => k !== 'cycles') || sp.getAll('cycles').length > 1 || !Number.isInteger(cycles) || cycles < 1 || cycles > COMERCIO_LIMITS.maxCiclos) {
    audited(g.base, 400, { reason: 'parametros' });
    return automationJson(400, { success: false, code: 'parametros_no_validos', message: `Solo «cycles» (1-${COMERCIO_LIMITS.maxCiclos}).` });
  }
  const r = readComercio(cycles);
  audited(g.base, 200, { items: r.ciclos.length });
  return automationJson(200, { success: true, schema: COMERCIO_SCHEMA, generatedAt: new Date().toISOString(), ...r });
};

export const ALL: APIRoute = () => methodNotAllowed('comercio', 'GET');
