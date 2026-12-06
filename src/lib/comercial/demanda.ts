/**
 * ==============================================================================
 * TREIDILOR — SEÑALES DE DEMANDA REAL (solo lectura, función pura sobre eventos)
 * ==============================================================================
 * Agrega, por producto, lo que los visitantes hicieron de verdad: sesiones independientes que vieron la ficha y sesiones independientes que
 * salieron hacia el vendedor. Reglas:
 *  · solo cuentan los eventos que ya cuentan para el tráfico (`cuentaParaTrafico`: sin panel, sin duplicados del servidor, sin exclusiones);
 *  · «independiente» = una sesión (o visitante) distinta: repetir clics en la misma sesión no suma;
 *  · ventana móvil de `ventanaDias` y comparación 7 días recientes / 7 anteriores (evolución);
 *  · nunca se estima ni se completa nada: sin eventos, la demanda es 0 y el producto no recibe etiqueta.
 * ==============================================================================
 */
import { cuentaParaTrafico } from '../analyticsFiltros';

export interface EventoDemanda { type?: string; productId?: string; sessionId?: string; visitorId?: string; path?: string; source?: string; createdAt?: string }
export interface Demanda { visitas: number; salidas: number; visitas7: number; visitasPrevias7: number; salidas7: number; ultima: string | null }

const DIA = 86_400_000;

export function calcularDemanda(eventos: readonly EventoDemanda[], ahora: Date = new Date(), ventanaDias = 30): Map<string, Demanda> {
  const desde = ahora.getTime() - ventanaDias * DIA;
  const t7 = ahora.getTime() - 7 * DIA, t14 = ahora.getTime() - 14 * DIA;
  const vistas = new Map<string, Set<string>>(), salidas = new Map<string, Set<string>>();
  const v7 = new Map<string, Set<string>>(), vp7 = new Map<string, Set<string>>(), s7 = new Map<string, Set<string>>();
  const ultima = new Map<string, string>();
  const meter = (m: Map<string, Set<string>>, id: string, s: string) => { let x = m.get(id); if (!x) m.set(id, (x = new Set())); x.add(s); };
  for (const e of eventos) {
    const id = e.productId, ses = e.sessionId || e.visitorId, ts = Date.parse(e.createdAt ?? '');
    if (!id || !ses || !Number.isFinite(ts) || ts < desde || ts > ahora.getTime() + 60_000) continue;
    if (!cuentaParaTrafico(e as never)) continue;
    const esVista = e.type === 'page_view', esSalida = e.type === 'outbound_click';
    if (!esVista && !esSalida) continue;
    if (esVista) { meter(vistas, id, ses); if (ts >= t7) meter(v7, id, ses); else if (ts >= t14) meter(vp7, id, ses); }
    else { meter(salidas, id, ses); if (ts >= t7) meter(s7, id, ses); }
    if (!ultima.has(id) || (e.createdAt as string) > (ultima.get(id) as string)) ultima.set(id, e.createdAt as string);
  }
  const out = new Map<string, Demanda>();
  for (const id of new Set([...vistas.keys(), ...salidas.keys()])) {
    out.set(id, { visitas: vistas.get(id)?.size ?? 0, salidas: salidas.get(id)?.size ?? 0, visitas7: v7.get(id)?.size ?? 0, visitasPrevias7: vp7.get(id)?.size ?? 0, salidas7: s7.get(id)?.size ?? 0, ultima: ultima.get(id) ?? null });
  }
  return out;
}

/** Umbrales mínimos de evidencia para mostrar una etiqueta pública: por debajo no se dice nada. */
export const UMBRAL_ETIQUETA = { visitas7: 20, salidas7: 5 } as const;

/** Etiqueta de demanda SOLO con evidencia propia suficiente; nunca «viral», «popular» ni «más vendido». */
export function etiquetaDemanda(d: Demanda | undefined): string | null {
  if (!d) return null;
  if (d.salidas7 >= UMBRAL_ETIQUETA.salidas7) return 'Muy consultado esta semana';
  if (d.visitas7 >= UMBRAL_ETIQUETA.visitas7) return 'Visto por muchos esta semana';
  return null;
}
