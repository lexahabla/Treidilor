/**
 * TREIDILOR — DATOS COMERCIALES DE UN CANDIDATO: valor para ordenar y celda para enseñar (PURO, sin DOM)
 *
 * Cada celda dice de dónde sale su dato: `oficial` (lo da la red), `calculado` (con datos de la red), `estimado` (con una tarifa o una
 * referencia, sin confirmar) o `informe` (ventas propias acreditadas). Lo que no se sabe es «n. d.», nunca 0.
 */
import type { UnifiedProduct } from '../lib/networks/types';
import type { VentasPorProducto, VentasPropias } from '../lib/ventasAfiliados/consulta';
import { claveIdPlataforma, plataformaDeRed } from '../lib/ventasAfiliados/modelo';

export type Procedencia = 'oficial' | 'calculado' | 'estimado' | 'informe';
/** `titulo` es la explicación completa: en la tabla va como ayuda y en el detalle se lee sin ratón. */
export interface Celda { texto: string; procedencia?: Procedencia; titulo: string }
export type CeldasComerciales = Record<'descuento' | 'comisionPct' | 'comisionEur' | 'ventasRed' | 'puesto' | 'ventasPropias', Celda>;

const ND = 'n. d.';
const num = (n: number, decimales = 2): string => n.toLocaleString('es-ES', { maximumFractionDigits: decimales });
const dinero = (n: number, moneda = 'EUR'): string => n.toLocaleString('es-ES', { style: 'currency', currency: /^[A-Z]{3}$/.test(moneda) ? moneda : 'EUR' });
const rango = (a: number, b: number, f: (n: number) => string): string => (a === b ? f(a) : `${f(a)} – ${f(b)}`);
const esAmazon = (p: UnifiedProduct): boolean => plataformaDeRed(p.network) === 'amazon';

/* ───────────────────────────── Ventas propias ───────────────────────────── */

export type VentasDeProducto =
  | { estado: 'sin_informes' | 'sin_cobertura' }
  | { estado: 'cero' }
  | { estado: 'con_ventas'; unidades30: number | null; comision30: number; unidades: number | null; comision: number; /** Comisión neta acreditada por unidad vendida. */ porVenta: number | null };

const enEuros = (l: VentasPropias[]): VentasPropias | undefined => l.find((v) => v.moneda === 'EUR');

/** Qué dicen los informes importados de este producto. «No sale» sólo es 0 si un informe cubre los 30 días y lo identifica todo. */
export function ventasDe(p: UnifiedProduct, ventas: VentasPorProducto | null | undefined): VentasDeProducto {
  const red = plataformaDeRed(p.network);
  const plataforma = red === 'otra' ? undefined : ventas?.plataformas[red]; // «otra» mezcla redes: sus ids no identifican la red
  if (!plataforma || plataforma.estado === 'sin_datos') return { estado: 'sin_informes' };
  // eBay: la API da «v1|123|0» y los informes, «123».
  const ids = [p.externalId, /^v1\|(\d+)\|/.exec(p.externalId)?.[1]].filter((x): x is string => Boolean(x));
  const v = ids.map((id) => ventas!.productos[claveIdPlataforma(red, id)]).find(Boolean);
  const historico = v && enEuros(v.historico);
  if (!v || !historico) return { estado: plataforma.ceroFiable && !v ? 'cero' : 'sin_cobertura' };
  const reciente = enEuros(v.dias30);
  if (!reciente && !plataforma.ceroFiable) return { estado: 'con_ventas', unidades30: null, comision30: 0, unidades: historico.unidades, comision: historico.comision, porVenta: porUnidad(historico) };
  return { estado: 'con_ventas', unidades30: reciente ? reciente.unidades : 0, comision30: reciente?.comision ?? 0, unidades: historico.unidades, comision: historico.comision, porVenta: porUnidad(historico) };
}
const porUnidad = (v: VentasPropias): number | null => (v.unidades && v.unidades > 0 ? Math.round((v.comision / v.unidades) * 100) / 100 : null);

/** Unidades propias de los últimos 30 días; `null` = no se sabe. */
export const unidadesPropias = (p: UnifiedProduct, ventas?: VentasPorProducto | null): number | null => {
  const v = ventasDe(p, ventas);
  return v.estado === 'cero' ? 0 : v.estado === 'con_ventas' ? v.unidades30 : null;
};
/** Comisión real por venta; `null` si no hay ventas acreditadas (sin ventas no hay rentabilidad que medir). */
export const rentabilidadPropia = (p: UnifiedProduct, ventas?: VentasPorProducto | null): number | null => {
  const v = ventasDe(p, ventas);
  return v.estado === 'con_ventas' ? v.porVenta : null;
};

/* ───────────────────────────── Celdas de la tabla ───────────────────────────── */

function celdaDescuento(p: UnifiedProduct, pct: number | null): Celda {
  const d = p.comercial?.descuento;
  if (d) return { texto: `${num(d.pct)} %`, procedencia: d.origen, titulo: `${d.origen === 'oficial' ? 'Porcentaje que declara Amazon' : 'Calculado con los dos precios de Amazon'}. Se compara con: ${d.referencia}. No es necesariamente una rebaja reciente.` };
  if (pct != null && pct > 0) return { texto: `${num(pct)} %`, titulo: 'Según los precios que da la red.' };
  if (esAmazon(p)) return { texto: '—', titulo: p.price > 0 ? 'Sin descuento: Amazon no da un precio de referencia para esta oferta.' : 'Sin precio vigente no hay descuento que enseñar.' };
  return { texto: '—', titulo: 'La red no da un precio anterior con el que comparar.' };
}

const deReferencia = (p: UnifiedProduct): boolean => plataformaDeRed(p.network) === 'ebay';

function celdaComisionPct(p: UnifiedProduct, pct: number | null): Celda {
  const c = p.comercial?.comision;
  if (c && c.estado !== 'no_disponible') {
    return { texto: rango(c.pctMin!, c.pctMax!, (n) => num(n)) + ' %', procedencia: 'estimado', titulo: `Estimación con la tarifa pública de Amazon.es, leída el ${c.consultada.split('-').reverse().join('/')} (confianza ${c.confianza}). Tarifas posibles: ${c.categorias.join(', ')}. ${c.motivo} No está garantizada: la real es la de los informes de Afiliados.` };
  }
  if (esAmazon(p)) return { texto: ND, titulo: c ? `Sin estimación. ${c.motivo}` : 'Amazon no da la comisión por producto. Vuelve a consultarlo para estimarla con su categoría.' };
  if (pct == null) return { texto: ND, titulo: 'La red no ha dado la comisión de este producto.' };
  return deReferencia(p)
    ? { texto: `${num(pct)} %`, procedencia: 'estimado', titulo: 'Porcentaje de referencia fijado en TREIDILOR: eBay no da la comisión por producto.' }
    : { texto: `${num(pct)} %`, procedencia: 'oficial', titulo: 'Comisión que declara la red.' };
}

function celdaComisionEur(p: UnifiedProduct, eur: number | null): Celda {
  const c = p.comercial?.comision;
  if (c?.eurMin != null && c.eurMax != null) {
    return { texto: rango(c.eurMin, c.eurMax, (n) => dinero(n)), procedencia: 'estimado', titulo: `Estimación: ${rango(c.pctMin!, c.pctMax!, (n) => num(n))} % del precio sin IVA (tipo posible: ${rango(c.ivaMin!, c.ivaMax!, (n) => num(n))} %). Amazon paga sobre lo cobrado sin impuestos, envío ni descuentos, y nada si se devuelve.` };
  }
  if (esAmazon(p)) return { texto: ND, titulo: c && c.estado !== 'no_disponible' ? 'Sin precio vigente no hay importe que estimar.' : 'Sin comisión estimada no hay importe.' };
  if (eur == null) return { texto: ND, titulo: 'Falta el precio o la comisión de la red.' };
  return { texto: dinero(eur, p.currency), procedencia: deReferencia(p) ? 'estimado' : 'calculado', titulo: `Precio por comisión${deReferencia(p) ? ' de referencia' : ''}, sin descontar impuestos. La real es la de los informes de la red.` };
}

function celdaPuesto(p: UnifiedProduct): Celda {
  const r = p.comercial?.puesto;
  const partes = [r?.general && `n.º ${num(r.general)} en toda la tienda`, r?.categoria && `n.º ${num(r.categoria.puesto)} en «${r.categoria.nombre}»`].filter(Boolean);
  if (partes.length) return { texto: `n.º ${num(r!.general ?? r!.categoria!.puesto)}`, procedencia: 'oficial', titulo: `Puesto en los más vendidos de Amazon: ${partes.join(' y ')}. Cuanto más bajo, más se vende; no son unidades.` };
  return { texto: esAmazon(p) ? ND : '—', titulo: esAmazon(p) ? 'Amazon no ha dado su puesto, o ha caducado (vale una hora).' : 'Sólo Amazon da este dato.' };
}

function celdaVentasRed(p: UnifiedProduct, ventas: number | null): Celda {
  if (ventas != null) return { texto: num(ventas, 0), procedencia: 'oficial', titulo: 'Ventas o alcance que publica la red, de todos sus vendedores. No son ventas de TREIDILOR.' };
  return { texto: ND, titulo: esAmazon(p) ? 'Amazon no da las unidades vendidas. Mira el «Puesto Amazon».' : 'La red no publica las ventas de este producto.' };
}

function celdaVentasPropias(p: UnifiedProduct, ventas?: VentasPorProducto | null): Celda {
  const v = ventasDe(p, ventas);
  if (v.estado === 'sin_informes') return { texto: ND, titulo: 'Sin informes de esta red: impórtalos en «Ventas y comisiones». No significa que no se haya vendido.' };
  if (v.estado === 'sin_cobertura') return { texto: ND, titulo: 'Los informes importados no permiten saberlo: no cubren los últimos 30 días completos o no identifican todos los productos.' };
  if (v.estado !== 'con_ventas') return { texto: '0', procedencia: 'informe', titulo: 'Ninguna venta en los últimos 30 días, según el informe importado.' };
  const uds = (n: number | null) => (n == null ? 'unidades no indicadas' : `${num(n, 0)} ud.`);
  return {
    texto: v.unidades30 == null ? ND : num(v.unidades30, 0), procedencia: 'informe',
    titulo: `Ventas de TREIDILOR según los informes. Últimos 30 días: ${v.unidades30 == null ? 'sin dato' : `${uds(v.unidades30)}, ${dinero(v.comision30)} de comisión`}. En total: ${uds(v.unidades)}, ${dinero(v.comision)}${v.porVenta == null ? '' : ` (${dinero(v.porVenta)} por venta)`}.`,
  };
}

/** Todas las celdas de una fila. Los valores ya leídos se pasan para no duplicar la lectura de `aliCatalogFilters.ts`. */
export function celdasComerciales(p: UnifiedProduct, leido: { descuento: number | null; comisionPct: number | null; comisionEur: number | null; ventas: number | null }, ventas?: VentasPorProducto | null): CeldasComerciales {
  return {
    descuento: celdaDescuento(p, leido.descuento),
    comisionPct: celdaComisionPct(p, leido.comisionPct),
    comisionEur: celdaComisionEur(p, leido.comisionEur),
    ventasRed: celdaVentasRed(p, leido.ventas),
    puesto: celdaPuesto(p),
    ventasPropias: celdaVentasPropias(p, ventas),
  };
}
