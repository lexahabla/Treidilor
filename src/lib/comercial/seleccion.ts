/**
 * ==============================================================================
 * TREIDILOR — SELECCIÓN COMERCIAL DEL CATÁLOGO (criterio único + ranking por demanda, con caché)
 * ==============================================================================
 * `estadoComercial()` es el ÚNICO punto que decide qué productos son elegibles y en qué orden se destacan. Portada, historias, catálogo y
 * panel lo consumen; ninguno filtra por su cuenta. Caché de 10 minutos mientras las fichas sean las mismas: el orden no cambia al paginar ni al
 * recargar, y se renueva solo cuando cambian los datos o pasa el tiempo.
 * ==============================================================================
 */
import { getCatalogProducts } from '../catalog';
import { getAnalyticsEvents } from '../analytics';
import { resolverRaizComercial } from '../categoriasComerciales';
import { evaluarElegibilidad, mismasFichas, type Elegibilidad } from './elegibilidad';
import { calcularDemanda, etiquetaDemanda, type Demanda, type EventoDemanda } from './demanda';
import { rankear, type DetalleRanking, type ItemRanking } from './ranking';
import { leerAjustes, type AjustesComerciales } from './ajustes';
import { shownDiscount } from '../commercialClaims';

type Any = Record<string, any>;
export interface EstadoComercial {
  generadoEn: string;
  total: number;
  elegibles: number;
  /** Ids elegibles ordenados por el ranking (estable durante el día y la caché). */
  orden: string[];
  posicion: Map<string, number>;
  detalle: Map<string, DetalleRanking>;
  demanda: Map<string, Demanda>;
  raiz: Map<string, string>;
  porRaiz: Record<string, number>;
  exclusiones: Record<string, number>;
  etiquetas: Map<string, string>;
}
export interface DepsComercial { productos?: Any[]; eventos?: EventoDemanda[]; ahora?: Date; ajustes?: AjustesComerciales }

export const raizDeProducto = (p: Any): string => resolverRaizComercial(String(p.category_id ?? '')) ?? resolverRaizComercial(String(p.category ?? '')) ?? 'otras';

export function calcularEstado(deps: DepsComercial = {}): EstadoComercial {
  const ahora = deps.ahora ?? new Date();
  const productos = deps.productos ?? (getCatalogProducts() as unknown as Any[]);
  const ajustes = deps.ajustes ?? leerAjustes();
  const demanda = calcularDemanda(deps.eventos ?? (getAnalyticsEvents() as EventoDemanda[]), ahora, ajustes.ventanaDias);
  const items: ItemRanking[] = [], raiz = new Map<string, string>(), exclusiones: Record<string, number> = {}, vistos = new Set<string>();
  for (const p of productos) {
    const e: Elegibilidad = evaluarElegibilidad(p, ahora);
    // Sin duplicado: la misma ficha (título normalizado y comercio) no entra dos veces.
    const dup = `${String(p.merchant ?? p.network ?? '').toLowerCase()}|${String(p.title ?? '').toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, ' ').trim().slice(0, 70)}`;
    if (e.elegible && vistos.has(dup)) { exclusiones.duplicado = (exclusiones.duplicado ?? 0) + 1; continue; }
    for (const m of e.motivos) exclusiones[m] = (exclusiones[m] ?? 0) + 1;
    if (!e.elegible) continue;
    vistos.add(dup);
    const id = String(p.id), r = raizDeProducto(p);
    raiz.set(id, r);
    let desc = 0; try { desc = shownDiscount(p)?.pct ?? 0; } catch { desc = 0; }
    items.push({ id, comercio: String(p.merchant ?? p.network ?? ''), raiz: r, verificadoEn: e.verificadoEn, descuentoPct: desc, valoracion: Number(p.rating) || 0, alta: p.extra?.importMeta?.importedAt ?? null });
  }
  const { ids, detalle } = rankear(items, demanda, { ahora, maxSeguidosComercio: ajustes.maxSeguidosComercio, tramo: ajustes.objetivoPortada });
  const porRaiz: Record<string, number> = {};
  for (const id of ids) porRaiz[raiz.get(id)!] = (porRaiz[raiz.get(id)!] ?? 0) + 1;
  const etiquetas = new Map<string, string>();
  for (const id of ids) { const t = etiquetaDemanda(demanda.get(id)); if (t) etiquetas.set(id, t); }
  return { generadoEn: ahora.toISOString(), total: productos.length, elegibles: ids.length, orden: ids, posicion: new Map(ids.map((id, i) => [id, i])), detalle, demanda, raiz, porRaiz, exclusiones, etiquetas };
}

let cache: { clave: readonly unknown[]; ts: number; estado: EstadoComercial } | null = null;
const TTL_MS = 10 * 60_000;
export function estadoComercial(deps: DepsComercial = {}): EstadoComercial {
  if (deps.productos || deps.eventos) return calcularEstado(deps);
  const productos = getCatalogProducts() as unknown as Any[];
  const ahora = deps.ahora?.getTime() ?? Date.now();
  if (cache && ahora >= cache.ts && ahora - cache.ts < TTL_MS && mismasFichas(cache.clave, productos)) return cache.estado;
  const estado = calcularEstado({ ...deps, productos });
  cache = { clave: productos, ts: ahora, estado };
  return estado;
}
export const olvidarCacheComercial = () => { cache = null; };
