/**
 * ==============================================================================
 * TREIDILOR — API ADMIN: VENTAS Y COMISIONES VERIFICADAS (LECTURA)
 * ==============================================================================
 * GET /api/admin/ventas-afiliados?<filtros>
 *   → { success, almacen:'ok'|'vacio'|'danado', vista } (resumen por moneda, por plataforma,
 *     serie, página de productos y de operaciones; nunca miles de filas de golpe).
 * GET /api/admin/ventas-afiliados?<filtros>&formato=csv&tabla=operaciones|productos
 *   → CSV (separador «;», UTF-8 con BOM) de TODAS las filas filtradas.
 * GET /api/admin/ventas-afiliados?vista=por-producto
 *   → { success, almacen, ventas } unidades y comisión por producto de la plataforma (30 días e histórico), para la tabla de Importar.
 * Filtros: desde, hasta (YYYY-MM-DD), base (operacion|pedido|confirmacion|pago|actualizacion),
 *   plataforma, estado, producto, categoria, atribucion (ficha|sin_atribucion), agrupacion
 *   (dia|semana|mes|anio), moneda; tablas: pp/pt/po/pd (productos) y op/ot/oo/od (operaciones).
 * Seguridad: sólo administradores (sólo lectura: no requiere cabecera CSRF). Sin datos personales.
 * ==============================================================================
 */

import type { APIRoute } from 'astro';
import { requireAdminAuth } from '../../../../lib/adminAuth';
import { construirIndiceCatalogo, leerAlmacen } from '../../../../lib/ventasAfiliados/store';
import {
  COLUMNAS_CSV_OPERACIONES,
  COLUMNAS_CSV_PRODUCTOS,
  consultarPanel,
  exportarCsv,
  filasParaExportar,
  peticionDesdeParams,
  ventasPorProducto,
} from '../../../../lib/ventasAfiliados/consulta';

export const prerender = false;

const cabeceras = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cabeceras });

function indiceSeguro() {
  try {
    return construirIndiceCatalogo();
  } catch {
    return null; // sin catálogo legible, todo queda «sin atribución a ficha»
  }
}

export const GET: APIRoute = async ({ request }) => {
  const unauthorized = requireAdminAuth(request);
  if (unauthorized) return unauthorized;
  try {
    const params = new URL(request.url).searchParams;
    const peticion = peticionDesdeParams(params);
    const { estado, almacen } = leerAlmacen();
    if (params.get('vista') === 'por-producto') return json(200, { success: true, almacen: estado, ventas: ventasPorProducto(almacen) });
    const indice = indiceSeguro();
    if (params.get('formato') === 'csv') {
      const tabla = params.get('tabla') === 'productos' ? 'productos' : 'operaciones';
      const filas = filasParaExportar(almacen, peticion, indice, tabla);
      const csv = exportarCsv(tabla === 'productos' ? COLUMNAS_CSV_PRODUCTOS : COLUMNAS_CSV_OPERACIONES, filas);
      const hoy = new Date().toISOString().slice(0, 10);
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Disposition': `attachment; filename="treidilor-ventas-${tabla}-${hoy}.csv"`,
        },
      });
    }
    return json(200, { success: true, almacen: estado, vista: consultarPanel(almacen, peticion, indice) });
  } catch {
    return json(500, { success: false, code: 'error_interno', message: 'No se pudieron calcular las ventas' });
  }
};

export const ALL: APIRoute = async ({ request }) => {
  const unauthorized = requireAdminAuth(request);
  if (unauthorized) return unauthorized;
  return new Response(JSON.stringify({ success: false, code: 'metodo_no_permitido', message: 'Sólo se admite GET' }), { status: 405, headers: { ...cabeceras, Allow: 'GET' } });
};
