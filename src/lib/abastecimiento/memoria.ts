/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · MEMORIA DE HALLAZGOS Y RECHAZOS
 * ==============================================================================
 *  - `abastecimiento-rechazados.json`: lo que una persona ha rechazado. Nunca vuelve a proponerse (hasta restaurarlo).
 *  - `abastecimiento-correcciones.json`: la subcategoría que una persona ha corregido. Se aplica en cada ronda sobre la del clasificador.
 *  - `abastecimiento-historial.json`: cada producto encontrado, cuándo, con qué veredicto y motivos, y su último cambio de precio
 *    (sirve para detectar precios no fiables).
 * Escrituras atómicas con `.bak` (almacen.ts).
 * ==============================================================================
 */
import { escribirJson, leerJson } from './almacen';

export const ARCHIVO_RECHAZADOS = 'abastecimiento-rechazados.json';
export const ARCHIVO_CORRECCIONES = 'abastecimiento-correcciones.json';
export const ARCHIVO_HISTORIAL = 'abastecimiento-historial.json';
export const MAX_HISTORIAL = 20_000;
/** Un salto de precio sigue pesando mientras sea reciente. */
export const DIAS_CAMBIO_PRECIO = 14;

export interface Rechazo { motivo: string; actor: string; en: string; titulo?: string }
export interface Hallazgo {
  primeraVez: string;
  ultimaVez: string;
  veredicto: string;
  motivos: string[];
  precio: number | null;
  precioAnterior?: number;
  precioCambiadoEn?: string;
}

const CLAVE = /^[a-z0-9-]{1,20}:[\w.~-]{1,120}:[A-Z]{2}$/;
export const claveValida = (clave: string) => CLAVE.test(clave);

export function leerRechazados(): Record<string, Rechazo> {
  const raw = leerJson<{ rechazados?: Record<string, Rechazo> } | null>(ARCHIVO_RECHAZADOS, null);
  return raw?.rechazados && typeof raw.rechazados === 'object' ? raw.rechazados : {};
}

export function rechazar(clave: string, motivo: string, actor: string, titulo?: string): { ok: boolean; mensaje: string } {
  if (!claveValida(clave)) return { ok: false, mensaje: 'Clave de candidato no válida.' };
  const rechazados = leerRechazados();
  rechazados[clave] = { motivo: motivo.trim().slice(0, 200) || 'sin motivo', actor, en: new Date().toISOString(), ...(titulo ? { titulo: titulo.slice(0, 300) } : {}) };
  escribirJson(ARCHIVO_RECHAZADOS, { version: 1, rechazados });
  return { ok: true, mensaje: 'Candidato rechazado: no volverá a proponerse.' };
}

export function restaurar(clave: string): { ok: boolean; mensaje: string } {
  const rechazados = leerRechazados();
  if (!rechazados[clave]) return { ok: false, mensaje: 'Ese candidato no está rechazado.' };
  delete rechazados[clave];
  escribirJson(ARCHIVO_RECHAZADOS, { version: 1, rechazados });
  return { ok: true, mensaje: 'Candidato restaurado.' };
}

/** Subcategoría elegida por una persona para UN candidato. No cambia la taxonomía: sólo a qué nodo existente pertenece el producto. */
export interface Correccion { subcategoriaId: string; anterior: string | null; motivo: string; actor: string; en: string }

export function leerCorrecciones(): Record<string, Correccion> {
  const raw = leerJson<{ correcciones?: Record<string, Correccion> } | null>(ARCHIVO_CORRECCIONES, null);
  return raw?.correcciones && typeof raw.correcciones === 'object' ? raw.correcciones : {};
}

/** `null` quita la corrección y el candidato vuelve a lo que diga el clasificador. */
export function guardarCorreccion(clave: string, c: Omit<Correccion, 'en'> | null): { ok: boolean; mensaje: string } {
  if (!claveValida(clave)) return { ok: false, mensaje: 'Clave de candidato no válida.' };
  const correcciones = leerCorrecciones();
  if (c) correcciones[clave] = { ...c, motivo: c.motivo.trim().slice(0, 200), en: new Date().toISOString() };
  else if (correcciones[clave]) delete correcciones[clave];
  else return { ok: false, mensaje: 'Ese candidato no tiene una corrección.' };
  escribirJson(ARCHIVO_CORRECCIONES, { version: 1, correcciones });
  return { ok: true, mensaje: c ? 'Subcategoría corregida.' : 'Corrección quitada.' };
}

export function leerHistorial(): Record<string, Hallazgo> {
  const raw = leerJson<{ productos?: Record<string, Hallazgo> } | null>(ARCHIVO_HISTORIAL, null);
  return raw?.productos && typeof raw.productos === 'object' ? raw.productos : {};
}

/** Precio con el que comparar el actual (el anterior distinto, si el cambio es reciente). */
export function precioDeReferencia(h: Hallazgo | undefined, precioActual: number | null, ahora = new Date()): number | undefined {
  if (!h || precioActual === null) return undefined;
  if (h.precio !== null && h.precio !== precioActual) return h.precio;
  if (h.precioAnterior && h.precioCambiadoEn && (ahora.getTime() - Date.parse(h.precioCambiadoEn)) / 86_400_000 <= DIAS_CAMBIO_PRECIO) return h.precioAnterior;
  return undefined;
}

export function anotarHallazgos(entradas: Array<{ clave: string; veredicto: string; motivos: string[]; precio: number | null }>, ahora = new Date()): { nuevos: number } {
  const productos = leerHistorial();
  const en = ahora.toISOString();
  let nuevos = 0;
  for (const e of entradas) {
    const previo = productos[e.clave];
    if (!previo) nuevos += 1;
    const cambio = previo && previo.precio !== null && e.precio !== null && previo.precio !== e.precio;
    productos[e.clave] = {
      primeraVez: previo?.primeraVez ?? en,
      ultimaVez: en,
      veredicto: e.veredicto,
      motivos: e.motivos.slice(0, 6),
      precio: e.precio,
      ...(cambio ? { precioAnterior: previo.precio as number, precioCambiadoEn: en } : previo?.precioAnterior ? { precioAnterior: previo.precioAnterior, precioCambiadoEn: previo.precioCambiadoEn } : {}),
    };
  }
  const claves = Object.keys(productos);
  if (claves.length > MAX_HISTORIAL) {
    claves.sort((a, b) => productos[a].ultimaVez.localeCompare(productos[b].ultimaVez));
    for (const k of claves.slice(0, claves.length - MAX_HISTORIAL)) delete productos[k];
  }
  escribirJson(ARCHIVO_HISTORIAL, { version: 1, actualizadoEn: en, productos });
  return { nuevos };
}
