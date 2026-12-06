/**
 * TREIDILOR — API ADMIN: MÓDULO EDITORIAL (guías, comparativas y selecciones)
 * GET  /api/admin/editorial            Lista (con controles de calidad por artículo), propuestas de tema, productos elegibles y categorías.
 * GET  /api/admin/editorial?id=<id>    Un artículo con sus controles y sus versiones.
 * POST /api/admin/editorial            { accion: guardar | estado | restaurar | eliminar | proponer | descartar_propuesta | convertir_propuesta, ... }
 * Seguridad: solo administradores (401); POST con origen propio + cabecera X-Editorial: 1 + JSON ≤ 200 KiB. Errores sin rutas ni trazas.
 * Publicar exige los controles de calidad sin errores (422 con la lista). No crea productos ni altera el catálogo.
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { cambiarEstado, eliminarArticulo, ErrorEditorial, evaluar, guardarArticulo, guardarDocumento, leerDocumento, restaurarVersion } from '../../../../lib/editorial/articulos';
import { proponerTemas } from '../../../../lib/editorial/temas';
import { resolverCatalogo } from '../../../../lib/editorial/resolver';
import { getCategories } from '../../../../lib/categories';
import { ESTADOS_ARTICULO, type EstadoArticulo } from '../../../../lib/editorial/tipos';

export const prerender = false;
const MAX_BYTES = 200 * 1024;
const cab = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const resp = (status: number, cuerpo: Record<string, unknown>) => new Response(JSON.stringify(cuerpo), { status, headers: cab });
const fallo = (status: number, codigo: string, mensaje: string, extra: Record<string, unknown> = {}) => resp(status, { success: false, codigo, mensaje, ...extra });

function vistaArticulo(a: ReturnType<typeof leerDocumento>['articulos'][number], doc: ReturnType<typeof leerDocumento>, catalogo: ReturnType<typeof resolverCatalogo>, completa: boolean) {
  const r = evaluar(a, doc, catalogo);
  const base = { id: a.id, slug: a.slug, tipo: a.tipo, titulo: a.titulo, estado: a.estado, revision: a.revision, actualizadoEn: a.actualizadoEn, publicadoEn: a.publicadoEn ?? null, programadoPara: a.programadoPara ?? null, categoriaId: a.categoriaId ?? null, controles: r, avisos: a.avisos ?? [], nVersiones: a.versiones.length };
  return completa ? { ...base, contenido: { tipo: a.tipo, titulo: a.titulo, seoTitulo: a.seoTitulo ?? '', resumen: a.resumen, categoriaId: a.categoriaId ?? '', imagen: a.imagen ?? '', imagenAlt: a.imagenAlt ?? '', secciones: a.secciones, comparativa: a.comparativa ?? null }, versiones: a.versiones.map((v) => ({ n: v.n, guardadaEn: v.guardadaEn, autor: v.autor, estado: v.estado })) } : base;
}

export const GET: APIRoute = async ({ request, url }) => {
  const no = requireAdminAuth(request); if (no) return no;
  try {
    const doc = leerDocumento(); const catalogo = resolverCatalogo(); const id = url.searchParams.get('id');
    if (id) {
      const a = doc.articulos.find((x) => x.id === id);
      return a ? resp(200, { success: true, articulo: vistaArticulo(a, doc, catalogo, true) }) : fallo(404, 'no_existe', 'El artículo no existe.');
    }
    let categorias: Array<{ id: string; name: string; parentId: string | null }> = [];
    try { categorias = getCategories().map((c) => ({ id: c.id, name: c.name, parentId: c.parentId ?? null })); } catch { /* sin categorías */ }
    const productos = [...catalogo.values()].filter((p) => p.vigente).map((p) => ({ id: p.id, titulo: p.titulo.slice(0, 90), categoriaId: p.categoriaId ?? null, precio: p.precio, imagen: Boolean(p.imagen), specs: Object.keys(p.especificaciones).slice(0, 20) })).sort((a, b) => a.titulo.localeCompare(b.titulo));
    return resp(200, { success: true, articulos: doc.articulos.map((a) => vistaArticulo(a, doc, catalogo, false)), propuestas: doc.propuestas.filter((p) => p.estado === 'pendiente'), categorias, productos, estados: ESTADOS_ARTICULO });
  } catch { return fallo(500, 'error_interno', 'No se pudo leer el módulo editorial.'); }
};

export const POST: APIRoute = async ({ request }) => {
  const no = requireAdminAuth(request); if (no) return no;
  if (!sameOrigin(request)) return fallo(403, 'origen_no_permitido', 'No se pudo verificar el origen de la petición.');
  if (request.headers.get('x-editorial') !== '1') return fallo(403, 'cabecera_requerida', 'Falta la cabecera de seguridad del editor.');
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) return fallo(415, 'tipo_no_admitido', 'El cuerpo debe ser application/json.');
  let b: Record<string, any>;
  try { const t = await request.text(); if (Buffer.byteLength(t) > MAX_BYTES) return fallo(413, 'cuerpo_demasiado_grande', 'El contenido supera el tamaño máximo.'); b = JSON.parse(t); } catch { return fallo(400, 'json_invalido', 'El cuerpo no es un JSON válido.'); }
  const autor = getSessionUser(request)?.username ?? 'admin';
  try {
    switch (b.accion) {
      case 'guardar': { const a = guardarArticulo({ id: typeof b.id === 'string' ? b.id : undefined, slug: typeof b.slug === 'string' ? b.slug : undefined, revision: typeof b.revision === 'number' ? b.revision : undefined, contenido: b.contenido, origen: b.origen === 'propuesta' ? 'propuesta' : 'manual' }, autor); const doc = leerDocumento(); return resp(200, { success: true, articulo: vistaArticulo(a, doc, resolverCatalogo(), true) }); }
      case 'estado': {
        if (!(ESTADOS_ARTICULO as readonly string[]).includes(b.a)) return fallo(400, 'estado_invalido', 'Estado no válido.');
        const r = cambiarEstado(String(b.id), b.a as EstadoArticulo, autor, { programadoPara: typeof b.programadoPara === 'string' ? b.programadoPara : null });
        return resp(200, { success: true, articulo: vistaArticulo(r.articulo, leerDocumento(), resolverCatalogo(), true) });
      }
      case 'restaurar': { const a = restaurarVersion(String(b.id), Number(b.version), autor); return resp(200, { success: true, articulo: vistaArticulo(a, leerDocumento(), resolverCatalogo(), true) }); }
      case 'eliminar': eliminarArticulo(String(b.id)); return resp(200, { success: true });
      case 'proponer': { const r = proponerTemas(new Date(), true); return resp(200, { success: true, nuevas: r.nuevas.length, pendientes: r.pendientes }); }
      case 'descartar_propuesta': { const doc = leerDocumento(); const p = doc.propuestas.find((x) => x.id === b.id); if (!p) return fallo(404, 'no_existe', 'La propuesta no existe.'); p.estado = 'descartada'; guardarDocumento(doc); return resp(200, { success: true }); }
      case 'convertir_propuesta': {
        const doc = leerDocumento(); const p = doc.propuestas.find((x) => x.id === b.id && x.estado === 'pendiente'); if (!p) return fallo(404, 'no_existe', 'La propuesta no existe.');
        const a = guardarArticulo({ origen: 'propuesta', contenido: { tipo: p.tipo, titulo: p.titulo, resumen: '', categoriaId: p.categoriaId, secciones: [{ id: 's1', titulo: 'Qué debes saber antes de comprar', texto: '', origen: 'editorial', productos: p.productos }] } }, autor);
        const doc2 = leerDocumento(); const p2 = doc2.propuestas.find((x) => x.id === b.id); if (p2) p2.estado = 'convertida'; guardarDocumento(doc2);
        return resp(200, { success: true, articulo: vistaArticulo(a, leerDocumento(), resolverCatalogo(), true) });
      }
      default: return fallo(400, 'accion_desconocida', 'Acción no reconocida.');
    }
  } catch (e) {
    if (e instanceof ErrorEditorial) return fallo(e.estado, e.codigo, e.message, e.detalle ? { detalle: e.detalle } : {});
    return fallo(500, 'error_interno', 'No se pudo completar la operación.');
  }
};
