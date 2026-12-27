/**
 * POST /api/admin/catalog/publicar-amazon  { id, accion: 'revisar' | 'publicar' | 'ocultar', confirmado?, simular? }
 * Último paso del alta oculta (ver `lib/publicacionAmazon.ts`). Sólo sesión de administrador y desde el propio sitio: ningún agente puede publicar.
 */
import type { APIRoute } from 'astro';
import { getSessionUser } from '../../../../lib/adminAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { ocultar, publicar, revisar } from '../../../../lib/publicacionAmazon';

export const prerender = false;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' } });

export const POST: APIRoute = async ({ request }) => {
  const u = getSessionUser(request);
  if (!u) return json({ success: false, message: 'Inicia sesión en el panel.' }, 401);
  if (u.role !== 'admin') return json({ success: false, message: 'Sólo para administradores.' }, 403);
  if (!sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  const c = (await request.json().catch(() => null)) as { id?: string; accion?: string; confirmado?: boolean; simular?: boolean } | null, id = String(c?.id ?? '');
  try {
    if (c?.accion === 'revisar') return json({ success: true, revision: revisar(id) });
    if (c?.accion === 'publicar') { const r = publicar(id, { confirmado: c.confirmado === true, simular: c.simular === true }); return json({ success: true, ...r }); }
    if (c?.accion === 'ocultar') return ocultar(id) ? json({ success: true, message: 'La ficha vuelve a estar oculta.' }) : json({ success: false, message: 'Esa ficha no se publicó desde aquí.' }, 409);
    return json({ success: false, message: 'Acción no válida.' }, 400);
  } catch (e) { return json({ success: false, message: (e as Error).message.slice(0, 200) }, 400); }
};
