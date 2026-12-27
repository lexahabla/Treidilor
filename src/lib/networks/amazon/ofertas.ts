/**
 * TREIDILOR — AMAZON CREATORS API · PRECIO Y DISPONIBILIDAD OFICIALES, SÓLO DE PASO (permiso `ofertas`, cerrado por defecto)
 *
 * Sólo la oferta DESTACADA, tal como la da Amazon, y como mucho 1 h. Si no hay destacada, si el importe no lo paga cualquiera (Prime,
 * suscripción, precio mínimo anunciado) o si algo no consta, la ficha sigue diciendo «Ver precio en Amazon». No se calculan ni se enseñan
 * descuentos, precios anteriores, mínimos ni existencias; no hay historial ni alertas (Políticas §6(y)).
 * SÓLO en la ficha: un comparador exigiría el precio nuevo y usado más bajo del producto (Requisitos §2(b)) y la API no lo da.
 */
import { dePaso } from './depaso';
import type { ItemAmazon, OfertaAmazon } from './items';

export interface OfertaOficial {
  precio?: number; moneda?: string;
  /** Sólo si no es nuevo. */
  condicion?: string;
  disponibilidad?: string;
  vendedor?: string;
  /** Página del producto en Amazon: el importe enlaza sólo ahí (Licencia §2(c)iii). */
  enlace: string;
  consultadoEn: string; caducaEn: string;
}

const CONDICION: Record<string, string> = { New: '', Used: 'Usado', Refurbished: 'Reacondicionado', Collectible: 'De colección' };
const DISPONIBILIDAD: Record<string, string> = { IN_STOCK: 'En stock en Amazon', IN_STOCK_SCARCE: 'Quedan pocas unidades en Amazon', OUT_OF_STOCK: 'Agotado en Amazon', UNAVAILABLE: 'No disponible en Amazon', PREORDER: 'En reserva en Amazon', LEADTIME: 'Amazon lo envía más tarde', AVAILABLE_DATE: 'Disponible más adelante en Amazon' };

/** Qué se puede decir de un producto. null = nada: se queda «Ver precio en Amazon». */
export function presentable(item: Pick<ItemAmazon, 'ofertas'>): Omit<OfertaOficial, 'enlace' | 'consultadoEn' | 'caducaEn'> | null {
  const o: OfertaAmazon | undefined = item.ofertas.find((x) => x.destacada); if (!o) return null;
  const condicion = o.condicion === undefined ? undefined : CONDICION[o.condicion] ?? o.condicion;
  // Sin saber si es nuevo, o si no lo paga cualquiera, no se enseña el importe.
  const conPrecio = o.precio !== undefined && o.moneda === 'EUR' && !o.restringida && condicion !== undefined && o.disponibilidad !== 'out_of_stock';
  const disponibilidad = DISPONIBILIDAD[o.tipoDisponibilidad ?? ''];
  if (!conPrecio && !disponibilidad) return null;
  return { ...(conPrecio ? { precio: o.precio, moneda: o.moneda } : {}), ...(condicion ? { condicion } : {}), ...(disponibilidad ? { disponibilidad } : {}), ...(o.vendedor ? { vendedor: o.vendedor } : {}) };
}

export async function ofertasOficiales(pedidos: string[]): Promise<Record<string, OfertaOficial>> {
  return Object.fromEntries(Object.entries(await dePaso('ofertas', pedidos)).flatMap(([a, v]) => {
    const o = presentable(v.item);
    return o ? [[a, { ...o, enlace: v.item.enlace, consultadoEn: new Date(Date.parse(v.ofertaCaducaEn) - 3_600_000).toISOString(), caducaEn: v.ofertaCaducaEn }]] : [];
  }));
}
