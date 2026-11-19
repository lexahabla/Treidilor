/**
 * POST /api/automation/v1/import/simulate — SIMULACIÓN del importador para el Agente 03 (alcance exclusivo `import:simulate`, interruptor `AUTOMATION_IMPORT_SIMULATE_ENABLED`).
 * Cuerpo: { records: [≤100 objetos], defaults?: {platform, currency, sellerName, condition, category, capturedAt} }. NO importa ni modifica nada (motor en `dryRun`). Otros métodos → 405.
 */
import type { APIRoute } from 'astro';
import { automationJson } from '../../../../../lib/automationApi';
import { SIMULATE_LIMITS, simulateImport } from '../../../../../lib/automationImportSimulate';
import { audited, gate, methodNotAllowed, readJsonBody } from '../../../../../lib/automationRoute';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const g = gate(request, 'import:simulate', 'importSimulate');
  if (!g.ok) return g.response;
  const body = await readJsonBody(request, SIMULATE_LIMITS.bodyBytes);
  if (!body.ok) { audited(g.base, body.response.status, { reason: 'cuerpo' }); return body.response; }
  try {
    const r = simulateImport(body.value);
    if (!r.ok) { audited(g.base, r.status, { reason: r.code }); return automationJson(r.status, { success: false, code: r.code, message: r.message }); }
    audited(g.base, 200, { items: r.results.length, detail: 'simulacion' });
    return automationJson(200, { success: true, schema: 'automation-import-simulation/1', simulated: true, wouldChange: r.wouldChange, results: r.results });
  } catch {
    audited(g.base, 500, { reason: 'error_interno' });
    return automationJson(500, { success: false, code: 'error_interno', message: 'No se pudo simular la importación.' });
  }
};

export const ALL: APIRoute = ({ request }) => methodNotAllowed('importSimulate', 'POST');
