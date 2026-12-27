/**
 * TREIDILOR — API ADMIN: INCIDENCIAS DE LAS OFERTAS PUBLICADAS
 * GET                                     → incidencias abiertas (sólo lectura; no consulta a ningún proveedor)
 * POST { "accion": "aceptar", "id" }      → una persona da por buena la variante o el precio nuevos. NO publica: la próxima comprobación debe releerlo
 * POST { "accion": "comprobar", "id" }    → adelantar la comprobación al próximo ciclo
 * De una en una y sólo con sesión de administrador desde el propio sitio: no admite el token de automatización.
 */
import type { APIRoute } from 'astro';
import { getSessionUser } from '../../../../lib/adminAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { cicloEnCurso } from '../../../../lib/comercio/motor';
import { decidirIncidencia, verIncidencias } from '../../../../lib/comercio/reverificacion';

export const prerender = false;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' } });
const vetado = (request: Request): Response | null => {
  const u = getSessionUser(request);
  return !u ? json({ success: false, message: 'Inicia sesión en el panel.' }, 401) : u.role !== 'admin' ? json({ success: false, message: 'Sólo para administradores.' }, 403) : null;
};

export const GET: APIRoute = async ({ request }) => {
  const no = vetado(request); if (no) return no;
  try { return json({ success: true, ...verIncidencias() }); } catch { return json({ success: false, message: 'No se pudieron leer las incidencias.' }, 500); }
};

export const POST: APIRoute = async ({ request }) => {
  const no = vetado(request); if (no) return no;
  if (!sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  const c = (await request.json().catch(() => null)) as { accion?: string; id?: string } | null;
  if ((c?.accion !== 'aceptar' && c?.accion !== 'comprobar') || typeof c.id !== 'string' || !c.id) return json({ success: false, message: 'Acción no válida.' }, 400);
  if (cicloEnCurso()) return json({ success: false, message: 'El ciclo diario está en marcha: inténtalo cuando termine.' }, 409);
  const r = decidirIncidencia(c.id, c.accion);
  return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 409);
};
