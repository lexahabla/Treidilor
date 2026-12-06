/**
 * TREIDILOR — API ADMIN: CAMPAÑAS Y BANNERS
 * GET  /api/admin/campanas            Lista (estado efectivo, controles), propuestas del generador, categorías, productos y guías publicadas.
 * GET  /api/admin/campanas?id=<id>    Una campaña con versiones.
 * GET  /api/admin/campanas?rendimiento=1[&dias=30]   Rendimiento comercial y editorial (analítica existente; sin ventas ni comisiones).
 * POST /api/admin/campanas            { accion: guardar | estado | restaurar | eliminar }
 * Seguridad: solo administradores (401); POST con origen propio + cabecera X-Campanas: 1 + JSON ≤ 100 KiB.
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { getAnalyticsEvents } from '../../../../lib/analytics';
import { getCategories } from '../../../../lib/categories';
import { ErrorCampana, ESTADOS_CAMPANA, cambiarEstadoCampana, eliminarCampana, estadoEfectivo, evaluarCampana, guardarCampana, leerCampanas, proponerCampanas, restaurarCampana, type Campana, type EstadoCampana } from '../../../../lib/campanas/campanas';
import { calcularRendimiento } from '../../../../lib/campanas/rendimiento';
import { leerDocumento, publicados } from '../../../../lib/editorial/articulos';
import { resolverCatalogo } from '../../../../lib/editorial/resolver';

export const prerender = false;
const MAX_BYTES = 100 * 1024;
const cab = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const resp = (s: number, c: Record<string, unknown>) => new Response(JSON.stringify(c), { status: s, headers: cab });
const fallo = (s: number, codigo: string, mensaje: string, extra: Record<string, unknown> = {}) => resp(s, { success: false, codigo, mensaje, ...extra });
const vista = (c: Campana, cat = resolverCatalogo(), completa = false) => ({ id: c.id, nombre: c.nombre, estado: c.estado, efectivo: estadoEfectivo(c), plantilla: c.plantilla, ubicacion: c.ubicacion, inicio: c.inicio ?? null, fin: c.fin ?? null, revision: c.revision, controles: evaluarCampana(c, cat), ...(completa ? { contenido: { ...c, versiones: undefined, estado: undefined, id: undefined }, versiones: c.versiones.map((v) => ({ n: v.n, guardadaEn: v.guardadaEn, autor: v.autor, estado: v.estado })) } : {}) });

export const GET: APIRoute = async ({ request, url }) => {
  const no = requireAdminAuth(request); if (no) return no;
  try {
    const cat = resolverCatalogo();
    if (url.searchParams.get('rendimiento')) {
      const dias = Math.min(Math.max(Number(url.searchParams.get('dias')) || 30, 1), 365);
      return resp(200, { success: true, rendimiento: calcularRendimiento(getAnalyticsEvents(), cat, { desde: new Date(Date.now() - dias * 86_400_000) }) });
    }
    const id = url.searchParams.get('id');
    if (id) { const c = leerCampanas().campanas.find((x) => x.id === id); return c ? resp(200, { success: true, campana: vista(c, cat, true) }) : fallo(404, 'no_existe', 'La campaña no existe.'); }
    let categorias: Array<{ id: string; name: string }> = []; try { categorias = getCategories().map((c) => ({ id: c.id, name: c.name })); } catch { /* sin categorías */ }
    return resp(200, {
      success: true, campanas: leerCampanas().campanas.map((c) => vista(c, cat)), propuestas: proponerCampanas(),
      categorias, guias: publicados(leerDocumento()).map((g) => ({ slug: g.slug, titulo: g.titulo })),
      productos: [...cat.values()].filter((p) => p.vigente && p.imagen).map((p) => ({ id: p.id, titulo: p.titulo.slice(0, 90), verificado: p.descuentoVerificado !== null })).sort((a, b) => a.titulo.localeCompare(b.titulo)),
    });
  } catch { return fallo(500, 'error_interno', 'No se pudieron leer las campañas.'); }
};

export const POST: APIRoute = async ({ request }) => {
  const no = requireAdminAuth(request); if (no) return no;
  if (!sameOrigin(request)) return fallo(403, 'origen_no_permitido', 'No se pudo verificar el origen de la petición.');
  if (request.headers.get('x-campanas') !== '1') return fallo(403, 'cabecera_requerida', 'Falta la cabecera de seguridad.');
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) return fallo(415, 'tipo_no_admitido', 'El cuerpo debe ser application/json.');
  let b: Record<string, any>;
  try { const t = await request.text(); if (Buffer.byteLength(t) > MAX_BYTES) return fallo(413, 'cuerpo_demasiado_grande', 'Contenido demasiado grande.'); b = JSON.parse(t); } catch { return fallo(400, 'json_invalido', 'JSON no válido.'); }
  const autor = getSessionUser(request)?.username ?? 'admin';
  try {
    switch (b.accion) {
      case 'guardar': return resp(200, { success: true, campana: vista(guardarCampana({ id: typeof b.id === 'string' ? b.id : undefined, revision: typeof b.revision === 'number' ? b.revision : undefined, contenido: b.contenido }, autor), resolverCatalogo(), true) });
      case 'estado': { if (!(ESTADOS_CAMPANA as readonly string[]).includes(b.a)) return fallo(400, 'estado_invalido', 'Estado no válido.'); const r = cambiarEstadoCampana(String(b.id), b.a as EstadoCampana, autor); return resp(200, { success: true, campana: vista(r.campana, resolverCatalogo(), true) }); }
      case 'restaurar': return resp(200, { success: true, campana: vista(restaurarCampana(String(b.id), Number(b.version), autor), resolverCatalogo(), true) });
      case 'eliminar': eliminarCampana(String(b.id)); return resp(200, { success: true });
      default: return fallo(400, 'accion_desconocida', 'Acción no reconocida.');
    }
  } catch (e) {
    if (e instanceof ErrorCampana) return fallo(e.estado, e.codigo, e.message, e.detalle ? { detalle: e.detalle } : {});
    return fallo(500, 'error_interno', 'No se pudo completar la operación.');
  }
};
