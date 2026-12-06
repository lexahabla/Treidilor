/**
 * Ajustes del motor comercial editables desde el panel (`comercial-ajustes.json`). Valores acotados; un archivo ausente o ilegible usa los
 * valores por defecto. No contiene secretos.
 */
import { leerJson, escribirJson } from '../abastecimiento/almacen';

export interface AjustesComerciales {
  /** Productos distintos que la portada intenta mostrar (solo elegibles). */
  objetivoPortada: number;
  /** Rellenar la portada con el ranking cuando los bloques editados no llegan al objetivo. */
  completarPortada: boolean;
  /** Generar historias por categoría (solo con productos elegibles suficientes) además de las del editor. */
  historiasAuto: boolean;
  minimoHistoria: number;
  maxHistorias: number;
  ventanaDias: number;
  maxSeguidosComercio: number;
}
export const AJUSTES_POR_DEFECTO: AjustesComerciales = { objetivoPortada: 30, completarPortada: true, historiasAuto: true, minimoHistoria: 3, maxHistorias: 7, ventanaDias: 30, maxSeguidosComercio: 2 };
const ARCHIVO = 'comercial-ajustes.json';
const acotar = (v: unknown, min: number, max: number, def: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };

export function normalizarAjustes(v: Partial<AjustesComerciales> | null | undefined): AjustesComerciales {
  const d = AJUSTES_POR_DEFECTO, x = v ?? {};
  return {
    objetivoPortada: acotar(x.objetivoPortada, 6, 60, d.objetivoPortada),
    completarPortada: x.completarPortada === undefined ? d.completarPortada : x.completarPortada === true,
    historiasAuto: x.historiasAuto === undefined ? d.historiasAuto : x.historiasAuto === true,
    minimoHistoria: acotar(x.minimoHistoria, 1, 12, d.minimoHistoria),
    maxHistorias: acotar(x.maxHistorias, 0, 12, d.maxHistorias),
    ventanaDias: acotar(x.ventanaDias, 7, 90, d.ventanaDias),
    maxSeguidosComercio: acotar(x.maxSeguidosComercio, 1, 6, d.maxSeguidosComercio),
  };
}
export const leerAjustes = (): AjustesComerciales => normalizarAjustes(leerJson<Partial<AjustesComerciales>>(ARCHIVO, {}));
export function guardarAjustes(parcial: Partial<AjustesComerciales>): AjustesComerciales {
  const nuevo = normalizarAjustes({ ...leerAjustes(), ...parcial });
  escribirJson(ARCHIVO, { ...nuevo, actualizadoEn: new Date().toISOString() });
  return nuevo;
}
