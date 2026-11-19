/**
 * ENTRADA del Agente 09 (competencia y expertos): CSV de observaciones APORTADAS por una persona → `datos` de `validarObservaciones` (una fila = una observación; las filas con el mismo
 * `fuente_id` forman una fuente). El agente NO visita ninguna web: la URL es solo una CITA. La validación de fondo (URL segura, fecha no futura, extracto ≤ 280 caracteres, términos de
 * uso, hecho verificado solo con comprobación humana fechada…) la hace siempre `validarObservaciones`; este adaptador solo estructura y descarta filas mal formadas con su motivo.
 * Una celda vacía no inventa nada: sin comprobación humana, un hecho se degrada a observación (lo decide el agente).
 */
import { ErrorEntrada, celdaBool, celdaFecha, celdaNumero, celdaTexto, leerCsv, secretoEn } from './entrada.mjs';

export const COLUMNAS_COMPETENCIA = Object.freeze(['fuente_id', 'fuente_nombre', 'fuente_tipo', 'fuente_url', 'observadaEn', 'observadoPor', 'terminos_revisados', 'terminos_permiteCitar',
  'obs_id', 'clase', 'tema', 'clave', 'categoria', 'texto', 'metodo', 'verificadoPor', 'verificadoEn', 'precio_valor', 'precio_moneda', 'precio_condicion', 'precio_productoEquivalente', 'precio_equivalenciaVerificada']);
export const plantillaCsvCompetencia = () => `${COLUMNAS_COMPETENCIA.join(',')}\n`;

/** @returns {{ datos: object|null, rechazos: Array<{fila:number,motivo:string}>, error?: string }} */
export function datosDesdeCsv(csv, { nuestraCobertura = [] } = {}) {
  let tabla;
  try { tabla = leerCsv(csv); } catch (e) { if (e instanceof ErrorEntrada) return { datos: null, rechazos: [], error: e.message }; throw e; }
  const desconocidas = tabla.cabecera.filter((c) => !COLUMNAS_COMPETENCIA.includes(c));
  const falta = ['fuente_id', 'fuente_url', 'obs_id', 'clase', 'tema'].filter((c) => !tabla.cabecera.includes(c));
  if (desconocidas.length || falta.length) return { datos: null, rechazos: [], error: [desconocidas.length ? `columnas no reconocidas: ${desconocidas.slice(0, 5).join(', ')}` : '', falta.length ? `faltan columnas: ${falta.join(', ')}` : ''].filter(Boolean).join('; ') };
  const fuentes = new Map();
  const rechazos = [];
  tabla.filas.forEach((f, i) => {
    const fila = i + 2;
    const id = celdaTexto(f.fuente_id, 40);
    if (!id) { rechazos.push({ fila, motivo: 'sin fuente_id' }); return; }
    if (!fuentes.has(id)) {
      fuentes.set(id, { id, nombre: celdaTexto(f.fuente_nombre, 80) ?? '', tipo: celdaTexto(f.fuente_tipo, 20) ?? '', url: celdaTexto(f.fuente_url, 300) ?? '', observadaEn: celdaFecha(f.observadaEn) ?? String(f.observadaEn ?? ''), observadoPor: celdaTexto(f.observadoPor, 60) ?? '', terminos: { revisados: celdaBool(f.terminos_revisados) === true, permiteCitar: celdaBool(f.terminos_permiteCitar) === true }, observaciones: [] });
    }
    const fuente = fuentes.get(id);
    const o = { id: celdaTexto(f.obs_id, 40) ?? `${id}-o${fuente.observaciones.length + 1}`, clase: celdaTexto(f.clase, 30) ?? '', tema: celdaTexto(f.tema, 30) ?? '', texto: celdaTexto(f.texto, 600) ?? '' };
    for (const c of ['clave', 'categoria', 'metodo']) { const t = celdaTexto(f[c], 160); if (t) o[c] = t; }
    if (celdaTexto(f.verificadoPor, 20)) o.evidencia = { verificadoPor: celdaTexto(f.verificadoPor, 20), verificadoEn: celdaFecha(f.verificadoEn) ?? String(f.verificadoEn ?? '') };
    const valor = celdaNumero(f.precio_valor);
    if (valor !== null) {
      if (Number.isNaN(valor)) { rechazos.push({ fila, motivo: 'precio_valor no es un número' }); return; }
      o.precio = { valor, moneda: celdaTexto(f.precio_moneda, 3) ?? '', condicion: celdaTexto(f.precio_condicion, 20) ?? 'desconocida', productoEquivalente: celdaTexto(f.precio_productoEquivalente, 80), equivalenciaVerificada: celdaBool(f.precio_equivalenciaVerificada) === true };
    }
    fuente.observaciones.push(o);
  });
  const datos = { sintetico: false, nuestraCobertura: nuestraCobertura.map(String).slice(0, 50), fuentes: [...fuentes.values()] };
  const s = secretoEn(datos);
  if (s) return { datos: null, rechazos, error: `el contenido parece incluir una credencial (${s}); no se acepta` };
  return { datos, rechazos };
}
