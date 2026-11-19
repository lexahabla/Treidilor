/**
 * ENTRADA del Agente 02 (programas de afiliación): CSV aportado por una persona → conjunto `afiliacion-programas/1` que el propio agente valida (`validarDatasetAfiliacion`).
 * Cada dato numérico se escribe en 4 columnas: `<campo>`, `<campo>_verificacion` (verificado | estimado | no_disponible), `<campo>_fuente`, `<campo>_fecha` (AAAA-MM-DD).
 * Regla de honestidad: celda vacía = «no disponible» (valor null, nunca se inventa); un valor sin verificación declarada se trata como «estimado» (nunca se eleva a «verificado»).
 * Sin red, sin escritura. Las comisiones y condiciones son DATOS que revisa una persona en la documentación pública de cada red; ningún agente las consulta.
 */
import { CAMPOS_NUMERICOS, validarDatasetAfiliacion } from '../director/agentes/afiliacion/afiliacion.mjs';
import { ErrorEntrada, celdaBool, celdaFecha, celdaNumero, celdaTexto, leerCsv, secretoEn } from './entrada.mjs';

const CAMPOS_NUM = Object.keys(CAMPOS_NUMERICOS);
const CAMPOS_BOOL = ['mercadoEspana', 'integradoEnTreidilor'];
export const COLUMNAS_AFILIACION = Object.freeze(['id', 'nombre', 'tipo', 'categorias', ...[...CAMPOS_NUM, ...CAMPOS_BOOL].flatMap((c) => [c, `${c}_verificacion`, `${c}_fuente`, `${c}_fecha`])]);
const VERIF = ['verificado', 'estimado', 'no_disponible'];
const NO_DISPONIBLE = () => ({ valor: null, verificacion: 'no_disponible', fuente: null, fecha: null });

export const plantillaCsvAfiliacion = () => `${COLUMNAS_AFILIACION.join(',')}\n`;

function dato(fila, c, tipo, errores, ref) {
  const crudo = fila[c];
  if (String(crudo ?? '').trim() === '') return NO_DISPONIBLE();
  const valor = tipo === 'bool' ? celdaBool(crudo) : celdaNumero(crudo);
  if (valor === null || Number.isNaN(valor)) { errores.push(`${ref}.${c}: valor no válido`); return NO_DISPONIBLE(); }
  const declarada = String(fila[`${c}_verificacion`] ?? '').trim().toLowerCase();
  if (declarada && !VERIF.includes(declarada)) errores.push(`${ref}.${c}_verificacion: debe ser ${VERIF.join(', ')}`);
  const fechaCruda = String(fila[`${c}_fecha`] ?? '').trim();
  const fecha = celdaFecha(fechaCruda);
  if (fechaCruda && !fecha) errores.push(`${ref}.${c}_fecha: debe ser AAAA-MM-DD`);
  return { valor, verificacion: VERIF.includes(declarada) && declarada !== 'no_disponible' ? declarada : 'estimado', fuente: celdaTexto(fila[`${c}_fuente`], 160), fecha };
}

/** @returns {{ ok: boolean, dataset: object|null, errores: string[] }} */
export function datasetDesdeCsv(csv, { capturadoEn, nota = 'Datos aportados por una persona a partir de la documentación pública de cada red.' } = {}) {
  const errores = [];
  let tabla;
  try { tabla = leerCsv(csv); } catch (e) { if (e instanceof ErrorEntrada) return { ok: false, dataset: null, errores: [e.message] }; throw e; }
  const falta = ['id', 'nombre', 'categorias'].filter((c) => !tabla.cabecera.includes(c));
  const desconocidas = tabla.cabecera.filter((c) => !COLUMNAS_AFILIACION.includes(c));
  if (falta.length) errores.push(`faltan columnas obligatorias: ${falta.join(', ')}`);
  if (desconocidas.length) errores.push(`columnas no reconocidas: ${desconocidas.slice(0, 5).join(', ')}`);
  if (!celdaFecha(capturadoEn)) errores.push('capturadoEn debe ser AAAA-MM-DD (fecha en que la persona revisó los datos)');
  if (errores.length) return { ok: false, dataset: null, errores };
  const programas = tabla.filas.map((f, i) => {
    const ref = `fila ${i + 2}`;
    const p = { id: String(f.id).trim().toLowerCase(), nombre: celdaTexto(f.nombre, 80) ?? '', tipo: celdaTexto(f.tipo, 40) ?? 'programa_directo', categorias: String(f.categorias ?? '').split('|').map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 20) };
    for (const c of CAMPOS_NUM) p[c] = dato(f, c, 'num', errores, ref);
    for (const c of CAMPOS_BOOL) p[c] = dato(f, c, 'bool', errores, ref);
    return p;
  });
  const dataset = { esquema: 'afiliacion-programas/1', version: 1, sintetico: false, capturadoEn, nota, programas };
  const s = secretoEn(dataset);
  if (s) errores.push(`el contenido parece incluir una credencial (${s})`);
  errores.push(...validarDatasetAfiliacion(dataset).errores);
  return { ok: errores.length === 0, dataset: errores.length === 0 ? dataset : null, errores };
}
