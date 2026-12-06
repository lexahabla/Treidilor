/**
 * ==============================================================================
 * TREIDILOR — API ADMIN: MOTOR COMERCIAL AUTÓNOMO
 * ==============================================================================
 * GET  → estado, ejecuciones, productos con puntuación y evidencias.
 * POST { "accion": "modo", "modo": "off"|"dry"|"auto" } · { "accion": "emergencia" } ·
 *      { "accion": "reanudar" } · { "accion": "simular" } (ciclo en segundo plano, nunca publica)
 * Autenticación: sesión de administrador (en POST, sólo desde el propio sitio) o
 * Authorization: Bearer TRADYLOR_API_TOKEN.
 * ==============================================================================
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { isValidApiToken, unauthorizedApiResponse } from '../../../../lib/apiAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { ARCHIVO_POLITICA, escribirJson, leerJson } from '../../../../lib/abastecimiento/almacen';
import { detener, reanudar } from '../../../../lib/abastecimiento/estado';
import { validarPolitica } from '../../../../lib/abastecimiento/politica';
import { cicloEnCurso, ejecutarCiclo, vistaMotor } from '../../../../lib/comercio/motor';
import { restaurarPortada } from '../../../../lib/comercio/portada';
import { vistaMantenimiento } from '../../../../lib/comercio/mantenimiento';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });

export const GET: APIRoute = async ({ request }) => {
  if (requireAdminAuth(request) && !isValidApiToken(request)) return unauthorizedApiResponse();
  try {
    return json({ success: true, motor: vistaMotor(), mantenimiento: vistaMantenimiento() });
  } catch (error) {
    console.error('[Motor comercial] Error al leer:', error);
    return json({ success: false, message: 'No se pudo leer el estado del motor.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const porToken = isValidApiToken(request);
  if (!porToken && requireAdminAuth(request)) return unauthorizedApiResponse();
  if (!porToken && !sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  let body: Record<string, unknown>;
  try {
    const texto = await request.text();
    if (texto.length > 1_000) return json({ success: false, message: 'Petición demasiado grande.' }, 413);
    body = JSON.parse(texto) as Record<string, unknown>;
  } catch {
    return json({ success: false, message: 'Cuerpo JSON inválido.' }, 400);
  }
  const actor = porToken ? 'api' : getSessionUser(request)?.username ?? 'admin';
  try {
    if (body?.accion === 'modo') {
      const modo = String(body.modo ?? '');
      if (!['off', 'dry', 'auto'].includes(modo)) return json({ success: false, message: 'Modo no válido: off, dry o auto.' }, 400);
      const actual = leerJson<Record<string, any> | null>(ARCHIVO_POLITICA, null);
      if (!actual) return json({ success: false, message: 'No hay política de abastecimiento instalada.' }, 409);
      const nueva = { ...actual, comercio: { ...(actual.comercio ?? {}), modo }, actualizadaEn: new Date().toISOString() };
      const { errores } = validarPolitica(nueva);
      if (errores.length) return json({ success: false, message: `La política no es válida: ${errores.join('; ')}` }, 409);
      escribirJson(ARCHIVO_POLITICA, nueva);
      console.log(`[Motor comercial] Modo cambiado a ${modo} por ${actor}.`);
      return json({ success: true, message: `Motor en modo ${modo.toUpperCase()}.` });
    }
    if (body?.accion === 'emergencia') {
      detener([{ codigo: 'manual', detalle: `Parada de emergencia pedida por ${actor}` }]);
      return json({ success: true, message: 'Parada de emergencia activada: no se publica nada hasta reanudar.' });
    }
    if (body?.accion === 'reanudar') {
      const r = reanudar(actor, 'reanudado desde el motor comercial');
      return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 409);
    }
    if (body?.accion === 'restaurar_portada') {
      const r = restaurarPortada(actor);
      return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 409);
    }
    if (body?.accion === 'simular') {
      if (cicloEnCurso()) return json({ success: false, message: 'Ya hay un ciclo en curso.' }, 409);
      void ejecutarCiclo({ simular: true, actor }).then((r) => console.log(`[Motor comercial] ${r.mensaje}`)).catch((e) => console.error('[Motor comercial] Simulación fallida:', e));
      return json({ success: true, message: 'Ciclo de simulación iniciado: investiga y puntúa, no publica.' }, 202);
    }
    return json({ success: false, message: 'Acción no reconocida.' }, 400);
  } catch (error) {
    console.error('[Motor comercial] Error en la acción:', error);
    return json({ success: false, message: 'No se pudo completar la acción.' }, 500);
  }
};
