/**
 * ==============================================================================
 * TREIDILOR — RANKING DINÁMICO Y ROTACIÓN POR DEMANDA (función pura y determinista)
 * ==============================================================================
 * Ordena productos YA ELEGIBLES (ver `elegibilidad.ts`; este módulo nunca decide elegibilidad). Puntuación (0-100):
 *   · calidad (hasta 40): frescura de la verificación del precio, bajada de precio verificada y valoración observada;
 *   · demanda real (hasta 45): sesiones independientes que vieron la ficha y que salieron al vendedor (escala logarítmica) + evolución
 *     (7 días recientes frente a los 7 anteriores);
 *   · exploración (hasta 15): los productos nuevos o sin datos de demanda reciben un impulso estable por día (semilla = fecha + id) para
 *     que entren en rotación sin depender del azar en cada recarga.
 * Después, diversidad: como mucho 2 seguidos del mismo vendedor y un tope por raíz de categoría en el tramo visible.
 * Estabilidad: misma semilla (día) y mismos datos ⇒ mismo orden; paginar o recargar no reordena. El orden cambia al día siguiente o cuando
 * cambian los datos reales (demanda, precios, disponibilidad).
 * ==============================================================================
 */
import type { Demanda } from './demanda';

export interface ItemRanking {
  id: string; comercio: string; raiz: string; verificadoEn: string | null; descuentoPct: number; valoracion: number; alta: string | null;
}
export interface OpcionesRanking { ahora?: Date; semilla?: string; maxSeguidosComercio?: number; topeRaiz?: number; tramo?: number }
export interface DetalleRanking { puntos: number; calidad: number; demanda: number; exploracion: number }

const DIA = 86_400_000;
const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };

export function puntuar(it: ItemRanking, d: Demanda | undefined, semilla: string, ahora: Date): DetalleRanking {
  const edad = it.verificadoEn ? Math.max(0, (ahora.getTime() - Date.parse(it.verificadoEn)) / DIA) : 14;
  const calidad = Math.round((Math.max(0, 14 - edad) / 14 * 15 + Math.min(it.descuentoPct, 30) / 30 * 15 + Math.max(0, Math.min(it.valoracion, 5)) / 5 * 10) * 100) / 100;
  let demanda = 0;
  if (d) {
    demanda = Math.min(35, 7 * Math.log2(1 + d.visitas) + 12 * Math.log2(1 + d.salidas));
    if (d.visitas7 >= 3 && d.visitas7 > d.visitasPrevias7) demanda += Math.min(10, (d.visitas7 - d.visitasPrevias7) * 2);
    demanda = Math.round(Math.min(45, demanda) * 100) / 100;
  }
  const nuevo = it.alta ? ahora.getTime() - Date.parse(it.alta) <= 14 * DIA : false;
  const sinDatos = !d || d.visitas < 3;
  const exploracion = sinDatos || nuevo ? Math.round(hash(`${semilla}|${it.id}`) * 15 * 100) / 100 : 0;
  return { puntos: Math.round((calidad + demanda + exploracion) * 100) / 100, calidad, demanda, exploracion };
}

export function rankear(items: readonly ItemRanking[], demanda: ReadonlyMap<string, Demanda>, opc: OpcionesRanking = {}): { ids: string[]; detalle: Map<string, DetalleRanking> } {
  const ahora = opc.ahora ?? new Date();
  const semilla = opc.semilla ?? ahora.toISOString().slice(0, 10);
  const maxSeg = opc.maxSeguidosComercio ?? 2, tramo = opc.tramo ?? 30;
  const topeRaiz = opc.topeRaiz ?? Math.max(2, Math.ceil(tramo * 0.4));
  const detalle = new Map<string, DetalleRanking>();
  for (const it of items) detalle.set(it.id, puntuar(it, demanda.get(it.id), semilla, ahora));
  const orden = [...items].sort((a, b) => (detalle.get(b.id)!.puntos - detalle.get(a.id)!.puntos) || (a.id < b.id ? -1 : 1));
  // Diversidad voraz: se toma el mejor que no rompa las reglas; si nada las cumple, se relajan (nunca se pierde un producto elegible).
  const out: ItemRanking[] = [], resto = [...orden], porRaiz = new Map<string, number>();
  while (resto.length) {
    const ult = out.slice(-maxSeg);
    const bloqueaComercio = ult.length === maxSeg && ult.every((x) => x.comercio === ult[0].comercio) ? ult[0].comercio : null;
    let i = resto.findIndex((x) => x.comercio !== bloqueaComercio && (out.length >= tramo || (porRaiz.get(x.raiz) ?? 0) < topeRaiz));
    if (i < 0) i = resto.findIndex((x) => x.comercio !== bloqueaComercio);
    if (i < 0) i = 0;
    const [x] = resto.splice(i, 1);
    out.push(x); porRaiz.set(x.raiz, (porRaiz.get(x.raiz) ?? 0) + 1);
  }
  return { ids: out.map((x) => x.id), detalle };
}
