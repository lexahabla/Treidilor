/**
 * TREIDILOR — eBay Refresh 01 · registro (`ebay-vigilancia.json`). Separado del catálogo a propósito: anotar que un anuncio se ha
 * comprobado no reescribe `products.json`, y la última consulta correcta y la última modificación son datos distintos.
 */
import fs from 'node:fs';
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { dataFile } from '../paths';

export const ARCHIVO_VIGILANCIA = 'ebay-vigilancia.json';

/** Rasgos del anuncio que no deben cambiar sin que lo revise una persona. */
export interface Base { itemId: string; titulo: string; vendedor: string | null; estado: string | null; grupo: string | null }
export interface Item {
  productId: string;
  sourceId: string;
  alta: string;
  base: Base | null;
  /** Último intento, haya salido bien o mal. */
  ultimaConsulta: string | null;
  /** Última lectura correcta Y conforme (lo publicado coincide con eBay): de aquí sale la caducidad. */
  ultimaConsultaOk: string | null;
  /** Última vez que se cambió algo en el catálogo. */
  ultimaModificacion: string | null;
  proxima: string | null;
  fallos: number;
  noEncontrado: number;
  dudoso: { precio: number; en: string } | null;
  precioAceptado: number | null;
  revision: { motivo: string; detalle: string; en: string; base: Base; precio: number } | null;
  retirado: { motivo: string; en: string } | null;
  ultima: { precio: number; disponible: boolean | null; envio: number | null } | null;
  ultimoError: string | null;
  /** Últimos cambios, con los valores anteriores: permiten deshacer sólo esos campos. */
  cambios: Array<{ en: string; antes: Record<string, unknown>; despues: Record<string, unknown> }>;
}
export interface Aviso { clave: string; nivel: 'critico' | 'aviso'; mensaje: string; desde: string; ultimo: string; veces: number; resueltoEn: string | null }
export interface Ejecucion { en: string; origen: 'programada' | 'manual'; ms: number; leidos: number; correctos: number; cambiados: number; retirados: number; repuestos: number; aRevisar: number; errores: number; consultas: number; resultado: string }
export interface Estado {
  version: 1;
  items: Record<string, Item>;
  /** Consultas por hora UTC («2026-12-26T17»): el tope se mide en 24 horas móviles, sin depender de cuándo renueva eBay su cuota. */
  consumo: Record<string, number>;
  cuota: { limite: number; quedan: number; renueva: string; en: string } | null;
  corte: { motivo: string; hasta: string; veces: number } | null;
  avisos: Aviso[];
  ejecuciones: Ejecucion[];
}

const vacio = (): Estado => ({ version: 1, items: {}, consumo: {}, cuota: null, corte: null, avisos: [], ejecuciones: [] });
export const leerVigilancia = (): Estado => ({ ...vacio(), ...leerJson<Partial<Estado>>(ARCHIVO_VIGILANCIA, {}) });
export const guardarVigilancia = (e: Estado): void => { escribirJson(ARCHIVO_VIGILANCIA, e); };

let memoria: { clave: string; estado: Estado } | null = null;
export const claveVigilancia = (): string => { try { const s = fs.statSync(dataFile(ARCHIVO_VIGILANCIA)); return `${s.mtimeMs}:${s.size}`; } catch { return 'sin'; } };
/** Lectura en memoria para las páginas (se renueva cuando cambia el archivo). No modificar lo que devuelve. */
export function vigilanciaEnMemoria(): Estado {
  const clave = `${dataFile(ARCHIVO_VIGILANCIA)}:${claveVigilancia()}`;
  if (memoria?.clave !== clave) memoria = { clave, estado: leerVigilancia() };
  return memoria.estado;
}

export const nuevoItem = (productId: string, sourceId: string, ahora: Date): Item => ({ productId, sourceId, alta: ahora.toISOString(), base: null, ultimaConsulta: null, ultimaConsultaOk: null, ultimaModificacion: null, proxima: null, fallos: 0, noEncontrado: 0, dudoso: null, precioAceptado: null, revision: null, retirado: null, ultima: null, ultimoError: null, cambios: [] });

export function anotarConsumo(e: Estado, n: number, ahora: Date): void {
  if (n > 0) { const h = ahora.toISOString().slice(0, 13); e.consumo[h] = (e.consumo[h] ?? 0) + n; }
  const limite = new Date(ahora.getTime() - 24 * 3_600_000).toISOString().slice(0, 13);
  for (const h of Object.keys(e.consumo)) if (h < limite) delete e.consumo[h];
}
export function consumo24h(e: Estado, ahora: Date): number {
  const limite = new Date(ahora.getTime() - 24 * 3_600_000).toISOString().slice(0, 13);
  return Object.entries(e.consumo).reduce((s, [h, n]) => s + (h >= limite ? n : 0), 0);
}

export function avisar(e: Estado, clave: string, nivel: Aviso['nivel'], mensaje: string, ahora: Date): void {
  const a = e.avisos.find((x) => x.clave === clave && !x.resueltoEn); const en = ahora.toISOString();
  if (a) { a.ultimo = en; a.veces += 1; a.mensaje = mensaje; a.nivel = nivel; return; }
  e.avisos.push({ clave, nivel, mensaje, desde: en, ultimo: en, veces: 1, resueltoEn: null });
  console.warn(`[eBay] ${nivel}: ${mensaje}`);
  const cerrados = e.avisos.filter((x) => x.resueltoEn).slice(-50); e.avisos = [...cerrados, ...e.avisos.filter((x) => !x.resueltoEn)];
}
export function resolver(e: Estado, clave: string, ahora: Date): void { for (const a of e.avisos) if (a.clave === clave && !a.resueltoEn) a.resueltoEn = ahora.toISOString(); }
