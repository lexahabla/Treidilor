/**
 * TREIDILOR — API ADMIN: AJUSTES DEL MOTOR COMERCIAL (portada dinámica, historias, ranking)
 * GET  /api/admin/comercial   Ajustes, contadores del criterio comercial único (elegibles, motivos de exclusión, por categoría) y señales de demanda.
 * POST /api/admin/comercial   { objetivoPortada?, completarPortada?, historiasAuto?, minimoHistoria?, maxHistorias?, ventanaDias?, maxSeguidosComercio? }
 * Seguridad: solo administradores (401); POST con origen propio + cabecera X-Comercial: 1 + JSON ≤ 4 KiB. No consume llamadas externas.
 */
import type { APIRoute } from 'astro';
import { requireAdminAuth } from '../../../../lib/adminAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { guardarAjustes, leerAjustes, type AjustesComerciales } from '../../../../lib/comercial/ajustes';
import { estadoComercial, olvidarCacheComercial } from '../../../../lib/comercial/seleccion';

export const prerender = false;
const cab = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const resp = (s: number, c: Record<string, unknown>) => new Response(JSON.stringify(c), { status: s, headers: cab });

export const GET: APIRoute = async ({ request }) => {
  const no = requireAdminAuth(request); if (no) return no;
  try {
    olvidarCacheComercial();
    const e = estadoComercial();
    const top = [...e.demanda.entries()].sort((a, b) => b[1].salidas - a[1].salidas || b[1].visitas - a[1].visitas).slice(0, 10).map(([id, d]) => ({ id, ...d }));
    return resp(200, { success: true, ajustes: leerAjustes(), total: e.total, elegibles: e.elegibles, porRaiz: e.porRaiz, exclusiones: e.exclusiones, primeros: e.orden.slice(0, 40), demanda: top, generadoEn: e.generadoEn });
  } catch { return resp(500, { success: false, mensaje: 'No se pudo calcular el estado comercial.' }); }
};

export const POST: APIRoute = async ({ request }) => {
  const no = requireAdminAuth(request); if (no) return no;
  if (!sameOrigin(request)) return resp(403, { success: false, mensaje: 'No se pudo verificar el origen de la petición.' });
  if (request.headers.get('x-comercial') !== '1') return resp(403, { success: false, mensaje: 'Falta la cabecera de seguridad.' });
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) return resp(415, { success: false, mensaje: 'El cuerpo debe ser application/json.' });
  try {
    const t = await request.text();
    if (Buffer.byteLength(t) > 4096) return resp(413, { success: false, mensaje: 'Contenido demasiado grande.' });
    const b = JSON.parse(t) as Partial<AjustesComerciales>;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return resp(400, { success: false, mensaje: 'Formato no válido.' });
    const permitido: Partial<AjustesComerciales> = {};
    for (const k of ['objetivoPortada', 'minimoHistoria', 'maxHistorias', 'ventanaDias', 'maxSeguidosComercio'] as const) if (b[k] !== undefined) permitido[k] = Number(b[k]);
    for (const k of ['completarPortada', 'historiasAuto'] as const) if (b[k] !== undefined) permitido[k] = b[k] === true;
    const ajustes = guardarAjustes(permitido);
    olvidarCacheComercial();
    return resp(200, { success: true, ajustes });
  } catch { return resp(400, { success: false, mensaje: 'Petición no válida.' }); }
};
