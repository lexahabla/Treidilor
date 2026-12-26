/**
 * TREIDILOR — API ADMIN: PRECIOS DE EBAY
 * GET                                  → diagnóstico (sólo lectura; no consulta eBay)
 * POST { "accion": "simular" }         → consulta eBay y devuelve las diferencias SIN escribir nada (gasta cuota: una consulta por ficha)
 * POST { "accion": "comprobar" }       → comprobación real de lo pendiente; exige EBAY_REFRESH_ENABLED=true
 * POST { "accion": "aceptar", "id" }   → una persona acepta el cambio de vendedor, estado, título o precio de un anuncio en revisión
 * Sólo sesión de administrador; en POST, además, desde el propio sitio. No admite el token de automatización: ningún agente puede lanzarlo.
 */
import type { APIRoute } from 'astro';
import { getSessionUser } from '../../../../lib/adminAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { aceptarRevision, diagnostico, pasada, porPaso } from '../../../../lib/ebay/vigilancia';

export const prerender = false;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' } });
const vetado = (request: Request): Response | null => {
  const u = getSessionUser(request);
  return !u ? json({ success: false, message: 'Inicia sesión en el panel.' }, 401) : u.role !== 'admin' ? json({ success: false, message: 'Sólo para administradores.' }, 403) : null;
};

export const GET: APIRoute = async ({ request }) => {
  const no = vetado(request); if (no) return no;
  try { return json({ success: true, ebay: diagnostico() }); } catch { return json({ success: false, message: 'No se pudo leer el estado.' }, 500); }
};

export const POST: APIRoute = async ({ request }) => {
  const no = vetado(request); if (no) return no;
  if (!sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  const c = (await request.json().catch(() => null)) as { accion?: string; id?: string } | null;
  try {
    if (c?.accion === 'aceptar') return aceptarRevision(String(c.id ?? '')) ? json({ success: true }) : json({ success: false, message: 'Ese anuncio no tiene un cambio que se pueda aceptar.' }, 404);
    if (c?.accion !== 'simular' && c?.accion !== 'comprobar') return json({ success: false, message: 'Acción no válida.' }, 400);
    const d = diagnostico();
    const r = await pasada(c.accion === 'simular' ? { modo: 'simulacion', todos: true, limite: 60 } : { modo: 'real', origen: 'manual', limite: Math.max(20, porPaso(d.fichas.total, d.plan.intervaloHoras)) });
    return json({ success: r.ejecutada, resultado: r, message: r.ejecutada ? undefined : `No se ha ejecutado: ${r.motivo}.` }, r.ejecutada ? 200 : 409);
  } catch (e) { return json({ success: false, message: (e as Error).message.slice(0, 200) }, 500); }
};
