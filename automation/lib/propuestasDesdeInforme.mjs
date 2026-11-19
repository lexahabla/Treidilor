/**
 * ADAPTADOR de SALIDA de los agentes hacia la cola de propuestas (X02). Convierte un informe de agente (`informe-agente/1`, agentes 01–11 del Director, o `informe-calidad/1`, agentes 04 y 12)
 * en una lista de PROPUESTAS PENDIENTES con la forma que acepta el alta de la API de propuestas (`/api/automation/v1/proposals`). Función PURA y sin dependencias (sirve en el Director, en scripts y en un nodo Code de n8n).
 *
 * Reglas (no negociables):
 *  · Solo `certeza: confirmado` (y, si se pide, `advertencia`): lo `no_verificable` NUNCA se convierte en propuesta.
 *  · Un informe incompleto (`completo !== true`) sigue dando propuestas SOLO de lo confirmado, pero cada una lo declara (`origen.informeCompleto:false` y una evidencia explícita) y se devuelve el aviso.
 *  · Cada propuesta lleva evidencia del propio hallazgo y la referencia del informe; el agente no inventa datos.
 *  · Se limita a `max` propuestas por informe (20 por defecto, igual que el workflow de entrega) y no repite el mismo hallazgo (`clave`).
 *  · El riesgo lo fija el TIPO (precio = alto), no el agente. La validación de fondo (secretos, tamaños, tipos) la hace la API y `validateProposalInput`.
 *  · Una propuesta es una sugerencia: sus cargas útiles NO son órdenes ejecutables (los ejecutores de aplicación exigen su propio contrato de carga y hoy son simulados).
 */
export const ESQUEMAS = Object.freeze(['informe-agente/1', 'informe-calidad/1']);
export const TIPOS_POR_AGENTE = Object.freeze({ '01': 'investigacion', '02': 'investigacion', '03': 'importacion', '04': 'correccion_catalogo', '05': 'precio', '06': 'portada', '07': 'campana', '08': 'borrador_ficha', '09': 'investigacion', '10': 'investigacion', '11': 'investigacion', '12': 'otro' });
export const RIESGO_POR_TIPO = Object.freeze({ precio: 'alto', correccion_catalogo: 'medio', categoria: 'medio', portada: 'medio', importacion: 'medio', campana: 'bajo', borrador_ficha: 'bajo', borrador_historia: 'bajo', investigacion: 'bajo', otro: 'bajo' });
export const MAX_POR_DEFECTO = 20;

const texto = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const resumenEvidencia = (e) => { try { return texto(typeof e === 'string' ? e : JSON.stringify(e), 480); } catch { return ''; } };

/** Normaliza un hallazgo de cualquiera de los dos esquemas. */
function normalizar(h, esquema) {
  if (esquema === 'informe-calidad/1') {
    return { clave: texto(h.id ?? `${h.codigo}:${h.producto?.id ?? '-'}`, 120), regla: texto(h.codigo, 60), certeza: h.certeza, elemento: texto(h.producto?.id ?? h.elemento ?? '', 80), accion: texto(h.accion ?? h.accionSugerida ?? h.titulo ?? h.codigo, 120), evidencia: h.detalle ?? h.mensaje ?? h.evidencia ?? h.titulo ?? '' };
  }
  return { clave: texto(h.clave ?? `${h.regla}:${h.elemento}`, 120), regla: texto(h.regla, 60), certeza: h.certeza, elemento: texto(h.elemento ?? '', 80), accion: texto(h.accionSugerida ?? h.regla, 120), evidencia: h.evidencia ?? '' };
}

/**
 * @param {object} informe informe del agente
 * @param {{ agente: string, tipo?: string, max?: number, incluirAdvertencias?: boolean }} opciones `agente` = identificador 00–13 del agente que lo produjo
 * @returns {{ propuestas: object[], omitidas: Array<{clave:string,motivo:string}>, avisos?: string[], error?: string }}
 */
export function propuestasDesdeInforme(informe, { agente, tipo, max = MAX_POR_DEFECTO, incluirAdvertencias = false } = {}) {
  const fallo = (error) => ({ propuestas: [], omitidas: [], error });
  if (!/^(0[0-9]|1[0-3])$/.test(String(agente ?? ''))) return fallo('agente_no_valido: indica el identificador 00–13 del agente que produjo el informe');
  if (!informe || typeof informe !== 'object' || !ESQUEMAS.includes(informe.esquema)) return fallo(`esquema_no_soportado: se admiten ${ESQUEMAS.join(' y ')}`);
  const completo = informe.completo === true;
  const lista = informe.esquema === 'informe-calidad/1' ? informe.incidencias : informe.hallazgos;
  if (!Array.isArray(lista)) return fallo('sin_hallazgos: el informe no trae la lista de hallazgos');
  const tipoFinal = tipo ?? TIPOS_POR_AGENTE[agente] ?? 'otro';
  const riesgo = RIESGO_POR_TIPO[tipoFinal] ?? 'bajo';
  const aceptadas = incluirAdvertencias ? ['confirmado', 'advertencia'] : ['confirmado'];
  const propuestas = []; const omitidas = []; const vistas = new Set();
  for (const h of lista) {
    if (!h || typeof h !== 'object') continue;
    const n = normalizar(h, informe.esquema);
    if (!n.clave) { omitidas.push({ clave: '(sin clave)', motivo: 'sin_clave' }); continue; }
    if (!aceptadas.includes(n.certeza)) { omitidas.push({ clave: n.clave, motivo: `certeza_${n.certeza ?? 'ausente'}: no se convierte en propuesta` }); continue; }
    if (vistas.has(n.clave)) { omitidas.push({ clave: n.clave, motivo: 'duplicado_en_el_informe' }); continue; }
    if (propuestas.length >= max) { omitidas.push({ clave: n.clave, motivo: `limite_${max}_por_informe` }); continue; }
    vistas.add(n.clave);
    const referencia = `informe ${informe.esquema} · ${texto(informe.idEjecucion ?? 'sin-id', 60)} · ${texto(informe.generadoEn ?? '', 40)}`;
    propuestas.push({
      agent: agente, type: tipoFinal, title: texto(`${n.accion}${n.elemento ? ` · ${n.elemento}` : ''}`, 190) || `Hallazgo ${n.regla}`,
      payload: { origen: { esquema: informe.esquema, agente: texto(informe.agente, 60), idEjecucion: texto(informe.idEjecucion ?? '', 60), generadoEn: texto(informe.generadoEn ?? '', 40), informeCompleto: completo }, clave: n.clave, regla: n.regla, elemento: n.elemento || null, certeza: n.certeza, accionSugerida: n.accion },
      evidence: [{ kind: 'observacion', value: resumenEvidencia(n.evidencia) || 'sin detalle en el hallazgo' }, { kind: 'texto', value: referencia }, ...(completo ? [] : [{ kind: 'texto', value: 'INFORME INCOMPLETO: el agente no pudo cubrir todo; revisa la cobertura antes de decidir.' }])].filter((e) => e.value), risk: riesgo,
    });
  }
  return { propuestas, omitidas, ...(completo ? {} : { avisos: ['informe_incompleto: solo se convierten los hallazgos confirmados y cada propuesta lo declara'] }) };
}
