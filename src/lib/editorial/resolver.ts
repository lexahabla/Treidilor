/**
 * TREIDILOR — EDITORIAL Y CAMPAÑAS · RESOLUCIÓN DE PRODUCTOS (solo lectura)
 * Convierte el id de un producto en lo que se puede mostrar HOY: nada se copia a otro catálogo. Un producto retirado, inexistente o sin precio
 * utilizable se marca como no vigente (`vigente: false`) y no se enlaza. El precio solo se muestra si tiene una verificación real contra la tienda
 * de los últimos DIAS_PRECIO_VIGENTE días; si no, se omite (la ficha dice qué se sabe). Nunca se muestra un descuento que no esté verificado.
 */
import { getCatalogProducts, productKey } from '../catalog';
import { shownDiscount, verifiedAtOf } from '../commercialClaims';
import { stockOf } from '../stock';
import { NETWORK_LABELS } from '../../utils/affiliate';
import { detectNetworkId } from '../productNetwork';

export const DIAS_PRECIO_VIGENTE = 14;
type Any = Record<string, any>;

export interface ProductoResuelto {
  id: string;
  vigente: boolean;
  motivo?: string;
  titulo: string;
  clave: string;
  /** Ruta interna de la ficha. */
  ficha: string;
  /** Ruta de salida hacia la tienda (pasarela interna que conserva el enlace afiliado). */
  salida: string;
  imagen: string | null;
  comercio: string;
  red: string;
  categoriaId?: string;
  subcategoriaId?: string;
  /** Solo con verificación vigente. */
  precio: number | null;
  precioVerificadoEn: string | null;
  descuentoVerificado: { pct: number; anterior: number } | null;
  disponibilidad: 'en_stock' | 'agotado' | 'pocas_unidades' | 'no_indicada';
  especificaciones: Record<string, string>;
}

export const fichaDe = (p: Any): string => `/producto/${encodeURIComponent(productKey(p as never))}`;

/** Imagen utilizable: ruta propia o URL https. */
export const imagenSegura = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && (s.startsWith('/') && !s.startsWith('//') || /^https:\/\//i.test(s)) && s.length < 800 ? s : null;
};

export function resolverDesdeFicha(p: Any, ahora = new Date()): ProductoResuelto {
  const id = String(p.id);
  const verificado = verifiedAtOf(p);
  const reciente = verificado && ahora.getTime() - Date.parse(verificado) <= DIAS_PRECIO_VIGENTE * 86_400_000;
  const precioBruto = Number(p.price);
  const precio = reciente && Number.isFinite(precioBruto) && precioBruto > 0 ? precioBruto : null;
  let descuento: ProductoResuelto['descuentoVerificado'] = null;
  if (precio !== null) { try { const d = shownDiscount(p); if (d) descuento = { pct: d.pct, anterior: d.previousPrice }; } catch { /* sin descuento verificable */ } }
  const stock = stockOf(p);
  const red = (() => { try { return detectNetworkId(p as never) || ''; } catch { return ''; } })();
  const especificaciones: Record<string, string> = {};
  for (const [k, v] of Object.entries((p.specs ?? {}) as Any)) {
    if (typeof v === 'string' || typeof v === 'number') { const t = String(v).trim(); if (t && t.length <= 160) especificaciones[k] = t; }
  }
  return {
    id, vigente: true,
    titulo: String(p.title_short || p.title || '').trim(),
    clave: productKey(p as never),
    ficha: fichaDe(p),
    salida: `/checkout/${encodeURIComponent(productKey(p as never))}`,
    imagen: imagenSegura(p.image),
    comercio: String(p.merchant ?? '').trim() || ((NETWORK_LABELS as Record<string, string>)[red] ?? ''),
    red: (NETWORK_LABELS as Record<string, string>)[red] ?? red,
    categoriaId: typeof p.category_id === 'string' ? p.category_id : undefined,
    subcategoriaId: typeof p.subcategory_id === 'string' ? p.subcategory_id : undefined,
    precio, precioVerificadoEn: precio !== null ? verificado : null, descuentoVerificado: descuento,
    disponibilidad: stock.state === 'in_stock' ? 'en_stock' : stock.state === 'out_of_stock' ? 'agotado' : stock.state === 'low_stock' ? 'pocas_unidades' : 'no_indicada',
    especificaciones,
  };
}

/** Mapa id → producto resuelto de todo el catálogo público (una sola pasada por petición). */
export function resolverCatalogo(ahora = new Date()): Map<string, ProductoResuelto> {
  const mapa = new Map<string, ProductoResuelto>();
  for (const p of getCatalogProducts() as unknown as Any[]) { try { mapa.set(String(p.id), resolverDesdeFicha(p, ahora)); } catch { /* ficha ilegible: se ignora */ } }
  return mapa;
}

export function resolverIds(ids: string[], catalogo: Map<string, ProductoResuelto>): ProductoResuelto[] {
  return ids.map((id) => catalogo.get(id) ?? { id, vigente: false, motivo: 'retirado_o_inexistente', titulo: '', clave: id, ficha: '', salida: '', imagen: null, comercio: '', red: '', precio: null, precioVerificadoEn: null, descuentoVerificado: null, disponibilidad: 'no_indicada' as const, especificaciones: {} });
}

export const fechaEs = (iso: string | null | undefined): string => { const t = Date.parse(String(iso ?? '')); return Number.isFinite(t) ? new Date(t).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Madrid' }) : ''; };
export const eur = (n: number): string => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(n);
