/**
 * ==============================================================================
 * TREIDILOR - API ADMIN: ABASTECIMIENTO · VERIFICACIÓN COMERCIAL ASISTIDA
 * ==============================================================================
 * GET  /api/admin/abastecimiento/verificar-candidato
 *   → { success, vista }: candidatos admisibles por verificar, por subcategoría (sólo lectura).
 * POST /api/admin/abastecimiento/verificar-candidato
 *   { "accion": "verificar", "clave", "varianteNombre", "sku"?, "precio", "disponibilidad": "in_stock"|"out_of_stock",
 *     "descripcion", "confirmo": true, "nuevo": true, "noEsDuplicado"?: true, "segundos"?: number }
 *   { "accion": "anular", "clave" }
 *   { "accion": "rechazar"|"restaurar"|"corregir"|"quitar_correccion", "claves": [hasta 50], "motivo"?, "subcategoriaId"? }
 * La verificación la aporta una PERSONA que ha abierto el anuncio: sólo con sesión de administrador (no con el token de
 * automatización del Director/n8n) y desde el propio sitio (CSRF). No importa ni publica nada.
 * ==============================================================================
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { isValidApiToken, unauthorizedApiResponse } from '../../../../lib/apiAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { ACCIONES_LOTE, decidirEnLote, type AccionLote } from '../../../../lib/abastecimiento/bandeja';
import { anularVerificacion, verificarCandidato, vistaVerificacion } from '../../../../lib/abastecimiento/verificacion';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ request }) => {
  if (requireAdminAuth(request) && !isValidApiToken(request)) return unauthorizedApiResponse();
  try {
    return json({ success: true, vista: vistaVerificacion() });
  } catch (error) {
    console.error('[Abastecimiento] Error al leer las verificaciones:', error);
    return json({ success: false, message: 'No se pudo leer la lista de verificación.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const usuario = getSessionUser(request);
  if (!usuario || usuario.role !== 'admin') return json({ success: false, message: 'La verificación exige la sesión de un administrador: la aporta una persona, no la automatización.' }, 401);
  if (!sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length > 10_000) return json({ success: false, message: 'Petición demasiado grande.' }, 413);
    if (text.trim()) body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return json({ success: false, message: 'Cuerpo JSON inválido.' }, 400);
  }
  const actor = `admin:${usuario.username ?? 'sesion'}`;
  const clave = typeof body.clave === 'string' ? body.clave.slice(0, 200) : '';
  try {
    if (body.accion === 'anular') {
      const r = anularVerificacion(clave, actor);
      return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 409);
    }
    if (ACCIONES_LOTE.includes(body.accion as AccionLote)) {
      const claves = Array.isArray(body.claves) ? body.claves.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 200)) : [];
      const r = decidirEnLote({ accion: body.accion as AccionLote, claves, motivo: String(body.motivo ?? '').slice(0, 200), subcategoriaId: String(body.subcategoriaId ?? '') }, actor);
      return json({ success: r.ok, message: r.mensaje, aplicados: r.aplicados, fallos: r.fallos }, r.ok ? 200 : 422);
    }
    if (body.accion !== 'verificar') return json({ success: false, message: 'Acción no reconocida.' }, 400);
    const precio = typeof body.precio === 'number' ? body.precio : Number(String(body.precio ?? '').replace(',', '.'));
    const r = verificarCandidato({
      clave, precio,
      varianteNombre: String(body.varianteNombre ?? ''), sku: String(body.sku ?? ''),
      disponibilidad: body.disponibilidad === 'in_stock' ? 'in_stock' : body.disponibilidad === 'out_of_stock' ? 'out_of_stock' : ('' as never),
      descripcion: String(body.descripcion ?? ''), confirmo: body.confirmo === true,
      nuevo: body.nuevo === true, noEsDuplicado: body.noEsDuplicado === true,
      segundos: typeof body.segundos === 'number' ? body.segundos : undefined,
    }, actor);
    return json({ success: r.ok, message: r.mensaje, motivos: r.motivos ?? [], publicable: r.publicable ?? false }, r.ok ? 200 : 422);
  } catch (error) {
    console.error('[Abastecimiento] Error al verificar:', error);
    return json({ success: false, message: 'No se pudo guardar la verificación.' }, 500);
  }
};
