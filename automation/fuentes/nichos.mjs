/**
 * ENTRADA del Agente 11 (webs nicho): JSON de nichos con los datos que APORTA una persona (demanda y costes, cada cifra con clase, fuente, fecha y método) → lista validada para
 * `estudiarNicho`/`analizarOportunidades`. El agente NO calcula la demanda ni consulta nada: lo que no tiene fuente y fecha o método lo DEGRADA él mismo (nunca se eleva); aquí solo se
 * comprueba la forma, los límites y que no haya credenciales. Sin red, sin escritura. Un campo desconocido se rechaza (lista blanca).
 */
import { ErrorEntrada, leerJson } from './entrada.mjs';

export const LIMITES_NICHOS = Object.freeze({ nichos: 12, palabrasClave: 10, items: 20, texto: 200 });
const CLASES = ['hecho_verificado', 'estimacion', 'hipotesis', 'no_disponible'];
const NICHO_KEYS = new Set(['id', 'nombre', 'categoria', 'categoriaAfiliacion', 'palabrasClave', 'datosAportados']);
const ITEM_DEMANDA = new Set(['id', 'descripcion', 'valor', 'unidad', 'clase', 'fuente', 'fecha', 'metodo']);
const ITEM_COSTE = new Set(['concepto', 'importeEur', 'clase', 'fuente', 'fecha', 'metodo']);
const esFecha = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));

function items(lista, permitidas, ref, errores) {
  if (lista === undefined) return;
  if (!Array.isArray(lista) || lista.length > LIMITES_NICHOS.items) { errores.push(`${ref}: debe ser una lista de hasta ${LIMITES_NICHOS.items} elementos`); return; }
  lista.forEach((it, i) => {
    const r = `${ref}[${i}]`;
    if (!it || typeof it !== 'object' || Array.isArray(it)) { errores.push(`${r}: no es un objeto`); return; }
    for (const k of Object.keys(it)) if (!permitidas.has(k)) errores.push(`${r}: campo no permitido «${k}»`);
    if (!CLASES.includes(it.clase)) errores.push(`${r}.clase: debe ser ${CLASES.join(', ')}`);
    if (it.fecha !== undefined && !esFecha(it.fecha)) errores.push(`${r}.fecha: debe ser AAAA-MM-DD`);
    for (const k of ['descripcion', 'unidad', 'fuente', 'metodo', 'concepto']) if (it[k] !== undefined && (typeof it[k] !== 'string' || it[k].length > LIMITES_NICHOS.texto)) errores.push(`${r}.${k}: texto de hasta ${LIMITES_NICHOS.texto} caracteres`);
    for (const k of ['valor', 'importeEur']) if (it[k] !== undefined && it[k] !== null && !(typeof it[k] === 'number' && Number.isFinite(it[k]) && it[k] >= 0)) errores.push(`${r}.${k}: número ≥ 0 o null`);
  });
}

/** @returns {{ ok: boolean, nichos: object[]|null, errores: string[] }} */
export function nichosDesdeJson(texto) {
  const errores = [];
  let v;
  try { v = leerJson(texto); } catch (e) { if (e instanceof ErrorEntrada) return { ok: false, nichos: null, errores: [e.message] }; throw e; }
  const lista = Array.isArray(v) ? v : v && Array.isArray(v.nichos) ? v.nichos : null;
  if (!lista || lista.length < 1 || lista.length > LIMITES_NICHOS.nichos) return { ok: false, nichos: null, errores: [`Debe haber de 1 a ${LIMITES_NICHOS.nichos} nichos`] };
  const ids = new Set();
  lista.forEach((n, i) => {
    const r = `nicho ${i + 1}`;
    if (!n || typeof n !== 'object' || Array.isArray(n)) { errores.push(`${r}: no es un objeto`); return; }
    for (const k of Object.keys(n)) if (!NICHO_KEYS.has(k)) errores.push(`${r}: campo no permitido «${k}»`);
    if (!/^[a-z0-9-]{2,40}$/.test(n.id ?? '')) errores.push(`${r}.id: 2–40 caracteres a-z, 0-9 y guion`);
    else if (ids.has(n.id)) errores.push(`${r}.id: duplicado`);
    else ids.add(n.id);
    for (const k of ['nombre', 'categoria']) if (typeof n[k] !== 'string' || !n[k].trim() || n[k].length > 120) errores.push(`${r}.${k}: texto obligatorio de hasta 120 caracteres`);
    if (!Array.isArray(n.palabrasClave) || n.palabrasClave.length > LIMITES_NICHOS.palabrasClave || n.palabrasClave.some((p) => typeof p !== 'string' || !p.trim() || p.length > 40)) errores.push(`${r}.palabrasClave: hasta ${LIMITES_NICHOS.palabrasClave} palabras`);
    const da = n.datosAportados === undefined ? {} : n.datosAportados;
    if (!da || typeof da !== 'object' || Array.isArray(da) || Object.keys(da).some((k) => !['demanda', 'costes'].includes(k))) errores.push(`${r}.datosAportados: solo «demanda» y «costes»`);
    else { items(da.demanda, ITEM_DEMANDA, `${r}.demanda`, errores); items(da.costes, ITEM_COSTE, `${r}.costes`, errores); }
  });
  return { ok: errores.length === 0, nichos: errores.length === 0 ? lista : null, errores };
}
