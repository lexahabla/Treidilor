/**
 * ==============================================================================
 * TREIDILOR — REDIRECCIONES 301 DE LAS CATEGORÍAS ANTIGUAS (reversibles, por datos)
 * ==============================================================================
 * Al pasar a las 7 categorías aprobadas, las 11 antiguas (informatica, sonido, portabilidad…) NO se borran: sus URLs
 * (`/?category=<id>` y `/catalogo?category=<id>`) se redirigen con 301 a la categoría equivalente SOLO cuando:
 *   · la entrada está ACTIVA en `categorias-redirecciones.json` (lo escribe la migración V2; apagarla = revertir);
 *   · la categoría antigua YA NO TIENE fichas (su contenido se trasladó: nunca se oculta antes de tiempo);
 *   · el destino EXISTE, es distinto del origen, TIENE fichas y no es a su vez origen de otra redirección activa
 *     (sin cadenas ni ciclos).
 * Las URLs de fichas (`/producto/<clave>`) no cambian nunca. El resto de parámetros de la URL se conservan.
 * Sin archivo, o con un archivo dañado, no se redirige nada (comportamiento actual). PURO salvo `cargarRedirecciones`.
 * ==============================================================================
 */
import fs from 'node:fs';
import { dataFile } from '../paths';

export interface EntradaRedireccion { desde: string; hacia: string; activa: boolean; motivo?: string }
export interface MapaRedirecciones { version: 1; actualizadoEn?: string; entradas: EntradaRedireccion[] }
export const ARCHIVO_REDIRECCIONES = 'categorias-redirecciones.json';
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

/** Valida y normaliza el mapa: descarta entradas mal formadas, autorredirecciones, duplicados y cadenas/ciclos entre activas. PURA. */
export function validarMapa(raw: unknown): { mapa: Map<string, string>; descartadas: Array<{ desde: string; motivo: string }> } {
  const mapa = new Map<string, string>(); const descartadas: Array<{ desde: string; motivo: string }> = [];
  const entradas = raw && typeof raw === 'object' && Array.isArray((raw as MapaRedirecciones).entradas) ? (raw as MapaRedirecciones).entradas : [];
  const activas = entradas.filter((e) => e && e.activa === true);
  for (const e of activas) {
    const desde = String(e.desde ?? ''); const hacia = String(e.hacia ?? '');
    if (!ID.test(desde) || !ID.test(hacia)) { descartadas.push({ desde, motivo: 'id_no_valido' }); continue; }
    if (desde === hacia) { descartadas.push({ desde, motivo: 'autorredireccion' }); continue; }
    if (mapa.has(desde)) { descartadas.push({ desde, motivo: 'duplicada' }); continue; }
    mapa.set(desde, hacia);
  }
  // sin cadenas ni ciclos: un destino no puede ser origen de otra redirección activa (se anulan ambas partes de la cadena)
  const origenes = new Set(mapa.keys()); // se compara con TODOS los orígenes iniciales: así se anulan los dos lados de un ciclo
  for (const [desde, hacia] of [...mapa]) if (origenes.has(hacia)) { mapa.delete(desde); descartadas.push({ desde, motivo: 'cadena_o_ciclo' }); }
  return { mapa, descartadas };
}

let cache: { mtime: number; mapa: Map<string, string> } | null = null;
/** Mapa activo desde la carpeta de datos (caché por fecha de modificación). Sin archivo o dañado → mapa vacío. */
export function cargarRedirecciones(): Map<string, string> {
  const f = dataFile(ARCHIVO_REDIRECCIONES);
  let mtime = -1; try { mtime = fs.statSync(f).mtimeMs; } catch { cache = null; return new Map(); }
  if (cache && cache.mtime === mtime) return cache.mapa;
  let mapa = new Map<string, string>(); try { mapa = validarMapa(JSON.parse(fs.readFileSync(f, 'utf8'))).mapa; } catch { mapa = new Map(); }
  cache = { mtime, mapa }; return mapa;
}

/**
 * Si la URL pide alguna categoría antigua redirigible, devuelve la ruta+consulta nueva (para un 301); si no, null. PURA.
 * `fichasPorCategoria(id)` = nº de fichas publicadas cuya categoría o subcategoría es `id`; `existe(id)` = la categoría existe.
 */
export function destinoRedireccion(url: URL, mapa: Map<string, string>, existe: (id: string) => boolean, fichasPorCategoria: (id: string) => number): string | null {
  if (!mapa.size || (url.pathname !== '/' && url.pathname !== '/catalogo')) return null;
  const pedidas = url.searchParams.getAll('category'); if (!pedidas.length) return null;
  let cambia = false;
  const nuevas = pedidas.map((c) => {
    const hacia = mapa.get(c);
    if (!hacia || !existe(hacia) || fichasPorCategoria(c) > 0 || fichasPorCategoria(hacia) === 0) return c;
    cambia = true; return hacia;
  });
  if (!cambia) return null;
  const params = new URLSearchParams(url.searchParams); params.delete('category');
  for (const c of [...new Set(nuevas)]) params.append('category', c);
  return `${url.pathname}?${params.toString()}`;
}
