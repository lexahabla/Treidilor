/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · TRABAJOS AUTOMÁTICOS EN MARCHA
 * ==============================================================================
 * Cada ciclo (descubrimiento, circuito, motor comercial) deja en la carpeta de
 * datos un archivo propio con LATIDO. Así se sabe, desde cualquier proceso o
 * contenedor que comparta el volumen, si hay un ciclo vivo (para no desplegar
 * encima) y cuáles quedaron cortados (latido parado) para recuperarlos.
 * Un archivo por trabajo: dos procesos nunca escriben el mismo.
 * ==============================================================================
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataFile } from '../paths';
import { escribirJson, leerJson } from './almacen';
import { hayRelevo } from './relevo';

export type TipoTrabajo = 'descubrimiento' | 'circuito' | 'motor' | 'mantenimiento';
export interface Trabajo { id: string; tipo: TipoTrabajo; clave: string; pid: number; empezadoEn: string; latidoEn: string }

const CARPETA = 'abastecimiento-actividad';
export const ARCHIVO_INTERRUPCIONES = 'abastecimiento-interrupciones.json';
export const LATIDO_MS = 15_000;
/** Sin latido durante este tiempo, el proceso se da por muerto. Holgado: una escritura síncrona larga no lo supera. */
export const LATIDO_CADUCA_MS = 3 * 60_000;

const carpeta = () => dataFile(CARPETA);

/** null = hay un despliegue relevando el contenedor: el ciclo no empieza (lo reintenta el programador). */
export function iniciarTrabajo(tipo: TipoTrabajo, clave: string): { id: string; terminar: () => void } | null {
  const trabajo: Trabajo = { id: randomUUID(), tipo, clave, pid: process.pid, empezadoEn: new Date().toISOString(), latidoEn: new Date().toISOString() };
  const ruta = path.join(carpeta(), `${trabajo.id}.json`);
  const escribir = () => {
    try { fs.mkdirSync(carpeta(), { recursive: true }); fs.writeFileSync(`${ruta}.tmp`, JSON.stringify(trabajo)); fs.renameSync(`${ruta}.tmp`, ruta); }
    catch (error) { console.error('[Actividad] No se pudo registrar el latido:', (error as Error).message); }
  };
  escribir();
  if (hayRelevo()) { try { fs.rmSync(ruta, { force: true }); } catch { /* ya no está */ } return null; }
  const reloj = setInterval(() => { trabajo.latidoEn = new Date().toISOString(); escribir(); }, LATIDO_MS);
  reloj.unref?.();
  return { id: trabajo.id, terminar: () => { clearInterval(reloj); try { fs.rmSync(ruta, { force: true }); } catch { /* ya no está */ } } };
}

export function trabajos(ahora = new Date()): { vivos: Trabajo[]; cortados: Trabajo[] } {
  const vivos: Trabajo[] = [], cortados: Trabajo[] = [];
  let nombres: string[] = [];
  try { nombres = fs.readdirSync(carpeta()).filter((n) => n.endsWith('.json')); } catch { /* sin carpeta: no hay trabajos */ }
  for (const n of nombres) {
    try {
      const t = JSON.parse(fs.readFileSync(path.join(carpeta(), n), 'utf-8')) as Trabajo;
      (ahora.getTime() - Date.parse(t.latidoEn) < LATIDO_CADUCA_MS ? vivos : cortados).push(t);
    } catch { /* a medio escribir: se leerá la próxima vez */ }
  }
  return { vivos, cortados };
}

export const hayTrabajoVivo = (tipo?: TipoTrabajo, ahora = new Date()): boolean => trabajos(ahora).vivos.some((t) => !tipo || t.tipo === tipo);

/** Anota los trabajos cortados y retira sus archivos. Devuelve los recogidos. */
export function recogerCortados(ahora = new Date()): Trabajo[] {
  const { cortados } = trabajos(ahora);
  if (!cortados.length) return [];
  const previos = leerJson<{ lista?: Array<Trabajo & { detectadoEn: string }> }>(ARCHIVO_INTERRUPCIONES, {}).lista ?? [];
  escribirJson(ARCHIVO_INTERRUPCIONES, { lista: [...previos, ...cortados.map((t) => ({ ...t, detectadoEn: ahora.toISOString() }))].slice(-50) });
  for (const t of cortados) try { fs.rmSync(path.join(carpeta(), `${t.id}.json`), { force: true }); } catch { /* otro proceso se adelantó */ }
  return cortados;
}
