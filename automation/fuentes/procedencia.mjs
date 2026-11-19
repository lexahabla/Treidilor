/**
 * VALIDACIÓN DE PROCEDENCIA para las entradas REALES de los agentes 02 (afiliación), 09 (competencia) y 11 (nichos), D02. Se aplica SOBRE lo que ya producen los adaptadores
 * (`datasetDesdeCsv`, `datosDesdeCsv`, `nichosDesdeJson`): no los sustituye ni cambia sus contratos. Función PURA: sin red, sin disco, sin credenciales ni llamadas de pago.
 *
 * Reglas (una entrada solo es `real` si las cumple TODAS; si no, el resultado dice exactamente qué falta y no se rellena nada):
 *  · Distingue datos sintéticos de reales: `sintetico:true`, identificadores/fuentes de ejemplo (example.*, localhost, «prueba», «ejemplo», «demo», «simulado», «fixture»…) → `sintetico`.
 *  · Toda cifra declarada `verificado` / `hecho_verificado` necesita FUENTE y FECHA (AAAA-MM-DD); una cifra sin ellas no puede contarse como verificada.
 *  · Ninguna fecha puede ser futura y la antigüedad máxima de lo verificado es configurable (180 días por defecto): lo antiguo se declara «caducada», no se elimina.
 *  · Las observaciones del Agente 09 exigen URL http(s) de la fuente (solo una CITA), fecha de observación y términos de uso revisados.
 * Salida: { origen: 'real' | 'sintetico' | 'incompleto', apta, resumen:{…recuentos}, faltantes:[{ref,campo,motivo}], avisos:[] }. `apta` = real y sin faltantes.
 */
const DIA = 86_400_000;
export const PROCEDENCIA_DEFECTO = Object.freeze({ maxAntiguedadDias: 180, maxFaltantes: 200 });
const MARCA_SINTETICA = /(^|[^a-z])(example|ejemplo|prueba|test|demo|simulad[oa]|sintetic[oa]|fixture|dummy|lorem|localhost|127\.0\.0\.1)([^a-z]|$)/i;
const esFecha = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
const urlHttp = (v) => { try { const u = new URL(String(v)); return /^https?:$/.test(u.protocol) && !u.username && !u.password; } catch { return false; } };
const vacio = (v) => v === null || v === undefined || String(v).trim() === '';

function nuevo(hoy, opciones) {
  return { hoy: Date.parse(hoy ?? new Date().toISOString().slice(0, 10)), max: opciones.maxAntiguedadDias ?? PROCEDENCIA_DEFECTO.maxAntiguedadDias, faltantes: [], avisos: [], sinteticos: 0,
    r: { datos: 0, verificados: 0, estimados: 0, no_disponibles: 0, con_fuente_y_fecha: 0, caducados: 0 } };
}
const falta = (c, ref, campo, motivo) => { if (c.faltantes.length < PROCEDENCIA_DEFECTO.maxFaltantes) c.faltantes.push({ ref, campo, motivo }); };
function comprobarFecha(c, ref, campo, fecha, esVerificado) {
  if (!esFecha(fecha)) { falta(c, ref, campo, 'fecha_ausente_o_no_valida (AAAA-MM-DD)'); return false; }
  const t = Date.parse(fecha);
  if (t > c.hoy) { falta(c, ref, campo, 'fecha_futura'); return false; }
  if (esVerificado && c.hoy - t > c.max * DIA) { c.r.caducados += 1; c.avisos.push(`${ref}.${campo}: verificado hace más de ${c.max} días (caducado)`); }
  return true;
}
function veredicto(c, marcadoSintetico) {
  const sintetico = marcadoSintetico || c.sinteticos > 0;
  const origen = sintetico ? 'sintetico' : c.faltantes.length ? 'incompleto' : 'real';
  return { origen, apta: origen === 'real' && c.r.datos > 0, resumen: { ...c.r, sinteticos: c.sinteticos, faltantes: c.faltantes.length }, faltantes: c.faltantes, avisos: c.avisos.slice(0, 50) };
}

/** Agente 02 · `dataset` de `datasetDesdeCsv` (programas con campos {valor, verificacion, fuente, fecha}). */
export function procedenciaAfiliacion(dataset, { hoy, ...opciones } = {}) {
  const c = nuevo(hoy, opciones); const marcado = Boolean(dataset?.sintetico);
  if (!dataset || !Array.isArray(dataset.programas) || !dataset.programas.length) { falta(c, 'dataset', 'programas', 'sin_programas'); return veredicto(c, marcado); }
  if (!esFecha(dataset.capturadoEn)) falta(c, 'dataset', 'capturadoEn', 'fecha_ausente_o_no_valida (AAAA-MM-DD)'); else if (Date.parse(dataset.capturadoEn) > c.hoy) falta(c, 'dataset', 'capturadoEn', 'fecha_futura');
  for (const p of dataset.programas) {
    const ref = String(p?.id ?? '?'); if (MARCA_SINTETICA.test(`${p?.id} ${p?.nombre}`)) c.sinteticos += 1;
    for (const [campo, d] of Object.entries(p ?? {})) {
      if (!d || typeof d !== 'object' || !('verificacion' in d)) continue;
      if (d.verificacion === 'no_disponible' || d.valor === null) { c.r.no_disponibles += 1; continue; }
      c.r.datos += 1; const verificado = d.verificacion === 'verificado'; c.r[verificado ? 'verificados' : 'estimados'] += 1;
      if (!vacio(d.fuente) && MARCA_SINTETICA.test(String(d.fuente))) c.sinteticos += 1;
      if (verificado && vacio(d.fuente)) { falta(c, ref, campo, 'verificado_sin_fuente'); continue; }
      if (verificado || !vacio(d.fecha)) { if (!comprobarFecha(c, ref, campo, d.fecha, verificado)) continue; }
      if (verificado && !vacio(d.fuente) && esFecha(d.fecha)) c.r.con_fuente_y_fecha += 1;
    }
  }
  return veredicto(c, marcado);
}

/** Agente 09 · `datos` de `datosDesdeCsv` (fuentes con URL/fecha/términos y observaciones). */
export function procedenciaCompetencia(datos, { hoy, ...opciones } = {}) {
  const c = nuevo(hoy, opciones); const marcado = Boolean(datos?.sintetico);
  if (!datos || !Array.isArray(datos.fuentes) || !datos.fuentes.length) { falta(c, 'datos', 'fuentes', 'sin_fuentes'); return veredicto(c, marcado); }
  for (const f of datos.fuentes) {
    const ref = String(f?.id ?? '?');
    if (MARCA_SINTETICA.test(`${f?.url} ${f?.nombre} ${f?.id}`)) c.sinteticos += 1;
    if (!urlHttp(f?.url)) falta(c, ref, 'url', 'url_http_no_valida');
    comprobarFecha(c, ref, 'observadaEn', f?.observadaEn, false);
    if (vacio(f?.observadoPor)) falta(c, ref, 'observadoPor', 'sin_responsable_de_la_observacion');
    if (f?.terminos?.revisados !== true) falta(c, ref, 'terminos', 'terminos_de_uso_sin_revisar');
    for (const o of Array.isArray(f?.observaciones) ? f.observaciones : []) {
      c.r.datos += 1; const hecho = o?.clase === 'hecho' || o?.clase === 'hecho_verificado'; c.r[hecho ? 'verificados' : 'estimados'] += 1;
      if (hecho) { if (!o?.evidencia || vacio(o.evidencia.verificadoPor)) { falta(c, `${ref}/${o?.id ?? '?'}`, 'evidencia', 'hecho_sin_comprobacion_humana'); continue; } if (!comprobarFecha(c, `${ref}/${o.id}`, 'verificadoEn', o.evidencia.verificadoEn, true)) continue; c.r.con_fuente_y_fecha += 1; }
    }
  }
  return veredicto(c, marcado);
}

/** Agente 11 · lista `nichos` de `nichosDesdeJson` (demanda y costes con clase, fuente, fecha y método). */
export function procedenciaNichos(nichos, { hoy, ...opciones } = {}) {
  const c = nuevo(hoy, opciones);
  if (!Array.isArray(nichos) || !nichos.length) { falta(c, 'nichos', 'lista', 'sin_nichos'); return veredicto(c, false); }
  for (const n of nichos) {
    if (MARCA_SINTETICA.test(`${n?.id} ${n?.nombre}`)) c.sinteticos += 1;
    for (const [grupo, lista] of [['demanda', n?.datosAportados?.demanda], ['costes', n?.datosAportados?.costes]]) for (const [i, it] of (Array.isArray(lista) ? lista : []).entries()) {
      const ref = `${n.id}.${grupo}[${i}]`;
      if (it?.clase === 'no_disponible') { c.r.no_disponibles += 1; continue; }
      c.r.datos += 1; const verificado = it?.clase === 'hecho_verificado'; c.r[verificado ? 'verificados' : 'estimados'] += 1;
      if (!vacio(it?.fuente) && MARCA_SINTETICA.test(String(it.fuente))) c.sinteticos += 1;
      if (verificado) { if (vacio(it?.fuente)) { falta(c, ref, 'fuente', 'verificado_sin_fuente'); continue; } if (vacio(it?.metodo)) { falta(c, ref, 'metodo', 'verificado_sin_metodo'); continue; } if (!comprobarFecha(c, ref, 'fecha', it?.fecha, true)) continue; c.r.con_fuente_y_fecha += 1; }
      else if (!vacio(it?.fecha)) comprobarFecha(c, ref, 'fecha', it.fecha, false);
    }
  }
  return veredicto(c, false);
}

export const PROCEDENCIA_POR_AGENTE = Object.freeze({ '02': procedenciaAfiliacion, '09': procedenciaCompetencia, '11': procedenciaNichos });
