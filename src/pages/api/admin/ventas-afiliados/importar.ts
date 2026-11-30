/**
 * ==============================================================================
 * TREIDILOR — API ADMIN: IMPORTAR INFORME DE VENTAS/COMISIONES (CSV)
 * ==============================================================================
 * POST /api/admin/ventas-afiliados/importar
 *   { accion:'previsualizar'|'importar', plataforma, preset, nombreArchivo, contenido,
 *     mapeo?, formatoFecha?, separadorDecimal?, monedaPorDefecto?, estadoPorDefecto?,
 *     confirmarSolapamiento?, confirmarMapeo? }
 *   previsualizar → NUNCA escribe: cabeceras, mapeo aplicado, recuentos (nuevas / actualizadas /
 *                   sin cambios / rechazadas), errores por fila, avisos y solapes.
 *   importar      → fusiona por clave estable (reimportar no duplica) y guarda de forma atómica.
 * Errores: 400 (petición / informe no válido), 401, 403 (origen o cabecera), 409 (solapamiento
 *   sin confirmar, o formato de columnas SIN VERIFICAR (Amazon, AliExpress) sin confirmar el mapeo), 413 (tamaño), 415 (no JSON), 423 (archivo de ventas dañado: no se sobrescribe).
 * Seguridad: administrador + CSRF (sameOrigin + cabecera X-Ventas-Import: 1 + JSON) + límite de tamaño.
 * No llama a ninguna API externa: sólo procesa el archivo que sube el propietario.
 * ==============================================================================
 */

import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { escribirAlmacen, leerAlmacen, planificarImportacion } from '../../../../lib/ventasAfiliados/store';
import { PLATAFORMAS, ESTADOS, type EstadoComision, type Plataforma } from '../../../../lib/ventasAfiliados/modelo';
import { CAMPOS, MAX_BYTES_INFORME, presetPorId, type CampoMapeo, type FormatoFecha, type SeparadorDecimal } from '../../../../lib/ventasAfiliados/importCsv';

export const prerender = false;

/** El JSON escapa comillas y saltos de línea: margen sobre los 5 MB del informe. */
export const MAX_CUERPO_IMPORTACION = 8 * 1024 * 1024;
const MAX_ERRORES_RESPUESTA = 50;
const MAX_MUESTRA = 10;

const cabeceras = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cabeceras });
const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) => json(status, { success: false, code, message, ...extra });

export const POST: APIRoute = async ({ request }) => {
  const unauthorized = requireAdminAuth(request);
  if (unauthorized) return unauthorized;
  if (!sameOrigin(request)) return fail(403, 'origen_no_permitido', 'No se pudo verificar el origen de la petición');
  if (request.headers.get('x-ventas-import') !== '1') return fail(403, 'cabecera_requerida', 'Falta la cabecera de seguridad de la importación');
  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) return fail(415, 'tipo_no_admitido', 'El cuerpo debe ser application/json');
  const declarado = Number(request.headers.get('content-length'));
  if (Number.isFinite(declarado) && declarado > MAX_CUERPO_IMPORTACION) return fail(413, 'cuerpo_demasiado_grande', 'El informe es demasiado grande (máx. 5 MB)');

  let body: Record<string, unknown>;
  try {
    const texto = await request.text();
    if (Buffer.byteLength(texto, 'utf8') > MAX_CUERPO_IMPORTACION) return fail(413, 'cuerpo_demasiado_grande', 'El informe es demasiado grande (máx. 5 MB)');
    const parsed = JSON.parse(texto);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail(400, 'peticion_invalida', 'Petición no válida');
    body = parsed as Record<string, unknown>;
  } catch {
    return fail(400, 'json_invalido', 'El cuerpo no es JSON válido');
  }

  const accion = body.accion;
  if (accion !== 'previsualizar' && accion !== 'importar') return fail(400, 'accion_no_valida', 'Acción no válida');
  const plataforma = body.plataforma as Plataforma;
  if (!(PLATAFORMAS as readonly string[]).includes(plataforma)) return fail(400, 'plataforma_no_valida', 'Plataforma no válida');
  const presetId = String(body.preset ?? '');
  if (!presetPorId(presetId)) return fail(400, 'preset_desconocido', 'Formato de informe desconocido');
  const contenido = body.contenido;
  if (typeof contenido !== 'string' || !contenido.trim()) return fail(400, 'archivo_vacio', 'El archivo está vacío');
  if (contenido.length > MAX_BYTES_INFORME) return fail(413, 'cuerpo_demasiado_grande', 'El informe es demasiado grande (máx. 5 MB)');
  const nombreArchivo = typeof body.nombreArchivo === 'string' ? body.nombreArchivo.replace(/[\\/]/g, '_').slice(0, 160) : 'informe.csv';

  let mapeo: Partial<Record<CampoMapeo, string>> | undefined;
  if (body.mapeo !== undefined) {
    if (!body.mapeo || typeof body.mapeo !== 'object' || Array.isArray(body.mapeo)) return fail(400, 'mapeo_no_valido', 'Mapeo de columnas no válido');
    mapeo = {};
    for (const [k, v] of Object.entries(body.mapeo as Record<string, unknown>)) {
      if (!(CAMPOS as readonly string[]).includes(k) || typeof v !== 'string') return fail(400, 'mapeo_no_valido', 'Mapeo de columnas no válido');
      mapeo[k as CampoMapeo] = v.slice(0, 200);
    }
  }
  const formatoFecha = (['auto', 'ymd', 'dmy', 'mdy'] as string[]).includes(String(body.formatoFecha ?? 'auto')) ? (String(body.formatoFecha ?? 'auto') as FormatoFecha) : null;
  if (!formatoFecha) return fail(400, 'formato_fecha_no_valido', 'Formato de fecha no válido');
  const separadorDecimal = (['auto', ',', '.'] as string[]).includes(String(body.separadorDecimal ?? 'auto')) ? (String(body.separadorDecimal ?? 'auto') as SeparadorDecimal) : null;
  if (!separadorDecimal) return fail(400, 'separador_no_valido', 'Separador decimal no válido');
  const monedaPorDefecto = typeof body.monedaPorDefecto === 'string' && body.monedaPorDefecto ? body.monedaPorDefecto.toUpperCase().slice(0, 3) : undefined;
  const estadoPorDefecto = typeof body.estadoPorDefecto === 'string' && body.estadoPorDefecto
    ? ((ESTADOS as readonly string[]).includes(body.estadoPorDefecto) ? (body.estadoPorDefecto as EstadoComision) : null)
    : undefined;
  if (estadoPorDefecto === null) return fail(400, 'estado_no_valido', 'Estado por defecto no válido');

  const usuario = (() => {
    try { return getSessionUser(request)?.username ?? 'admin'; } catch { return 'admin'; }
  })();

  try {
    // Desde aquí, sin `await`: leer, fusionar y escribir sin que otra importación se intercale.
    const { estado, almacen } = leerAlmacen();
    if (estado === 'danado') return fail(423, 'archivo_protegido', 'El archivo de ventas está dañado: se conserva sin sobrescribir. Revisa la copia .bak.');
    const plan = planificarImportacion(
      almacen,
      contenido,
      { plataforma, presetId, mapeo, formatoFecha, separadorDecimal, monedaPorDefecto, estadoPorDefecto },
      { nombreArchivo, usuario },
      new Date(),
    );
    const a = plan.analisis;
    const preset = presetPorId(presetId);
    const informe = {
      presetVerificado: preset?.verificado === true,
      cabeceras: a.cabeceras.slice(0, 200),
      mapeo: a.mapeo,
      plataformaDetectada: a.plataformaDetectada,
      filas: a.filasDatos,
      validas: a.operaciones.length,
      rechazadas: a.rechazadas.length,
      errores: a.rechazadas.slice(0, MAX_ERRORES_RESPUESTA),
      avisos: a.avisos,
      duplicadasEnArchivo: a.duplicadasEnArchivo,
      sinIdTransaccion: a.sinIdTransaccion,
      periodoDesde: a.periodoDesde ?? null,
      periodoHasta: a.periodoHasta ?? null,
      monedas: a.monedas,
      nuevas: plan.nuevas,
      actualizadas: plan.actualizadas,
      sinCambios: plan.sinCambios,
      obsoletas: plan.obsoletas,
      yaImportado: plan.yaImportado,
      solapes: plan.solapes,
      muestra: a.operaciones.slice(0, MAX_MUESTRA).map((op) => ({
        tipo: op.tipo, estado: op.estado, transaccionId: op.transaccionId ?? '', productoIdPlataforma: op.productoIdPlataforma ?? '',
        titulo: op.tituloInforme ?? '', fecha: op.fechaPedido ?? op.fechaConfirmacion ?? op.fechaActualizacion ?? op.fechaPago ?? '',
        moneda: op.moneda, importeVenta: op.importeVenta ?? null, unidades: op.unidades ?? null, comision: op.comision ?? null,
      })),
    };
    if (!a.ok) return fail(400, a.codigoError ?? 'informe_no_valido', a.errorGeneral ?? 'Informe no válido', { informe });
    if (accion === 'previsualizar') return json(200, { success: true, accion, guardado: false, informe });

    if (!a.operaciones.length) return fail(400, 'sin_operaciones_validas', 'Ninguna fila del informe es válida: no se importó nada', { informe });
    if (plan.solapes.length && body.confirmarSolapamiento !== true) {
      return fail(409, 'solapamiento', 'El informe no trae ids de pedido y se solapa con otro ya importado del mismo tipo: podría contarse dos veces. Confirma sólo si son periodos o datos distintos.', { informe });
    }
    // Formato sin verificar con documentación oficial: nunca se importa con el mapeo automático sin que el
    // propietario confirme que ha revisado qué columna va a cada campo (evita un mal mapeo silencioso).
    if (!informe.presetVerificado && body.confirmarMapeo !== true) {
      return fail(409, 'mapeo_sin_verificar', 'El formato de este informe no está verificado con documentación oficial: revisa el mapeo de columnas en la vista previa y confirma que es correcto antes de importar.', { informe });
    }
    if (plan.nuevas === 0 && plan.actualizadas === 0) {
      return json(200, { success: true, accion, guardado: false, sinCambios: true, informe });
    }
    if (!plan.almacenResultante || !escribirAlmacen(plan.almacenResultante)) {
      return fail(500, 'error_escritura', 'No se pudo guardar la importación; los datos anteriores siguen intactos');
    }
    return json(200, { success: true, accion, guardado: true, importacionId: plan.importacion?.id ?? null, informe });
  } catch {
    return fail(500, 'error_interno', 'No se pudo procesar el informe');
  }
};

export const ALL: APIRoute = async ({ request }) => {
  const unauthorized = requireAdminAuth(request);
  if (unauthorized) return unauthorized;
  return new Response(JSON.stringify({ success: false, code: 'metodo_no_permitido', message: 'Sólo se admite POST' }), { status: 405, headers: { ...cabeceras, Allow: 'POST' } });
};
