/**
 * TREIDILOR — AMAZON CREATORS API · CONTENIDO QUE CADUCA (recuperado de 9a5ee6b, sólo lo que se usa)
 *
 * Licencia §2(h) (Políticas de Amazon.es, 14/04/2026): el contenido de producto se conserva 24 h como máximo y de las imágenes sólo el
 * ENLACE; el ASIN, indefinidamente. La guía técnica pide 1 h para las ofertas. Por eso lo consultado a mano vive EN MEMORIA, con su
 * caducidad: nunca se escribe en disco, lo vencido se borra de verdad y un reinicio lo vacía. No se descarga ninguna imagen.
 */
import type { ItemAmazon } from './items';

const HORA = 3_600_000;
export const VIGENCIA_MS = { ficha: 24 * HORA, oferta: HORA } as const;
/** Tope de productos en memoria; al superarlo salen los consultados hace más tiempo. */
const MAXIMO = 500;

interface Entrada { item: ItemAmazon; en: number; /** Su oferta ya se ha borrado. */ sinOferta?: boolean }
export interface ItemVigente { item: ItemAmazon; caducaEn: string; /** Hasta cuándo valen precio, disponibilidad y vendedor. */ ofertaCaducaEn: string }

const presentar = (e: Entrada): ItemVigente => ({ item: e.item, caducaEn: new Date(e.en + VIGENCIA_MS.ficha).toISOString(), ofertaCaducaEn: new Date(e.en + VIGENCIA_MS.oferta).toISOString() });

export class AlmacenContenido {
  private readonly datos = new Map<string, Entrada>();
  constructor(private readonly maximo = MAXIMO) {}

  guardar(items: ItemAmazon[], ahora: number): void {
    for (const item of items) {
      this.datos.delete(item.asin); // vuelve al final: el orden del mapa es el de consulta
      this.datos.set(item.asin, { item: { ...item }, en: ahora });
    }
    for (const asin of this.datos.keys()) { if (this.datos.size <= this.maximo) break; this.datos.delete(asin); }
  }

  /** ¿Siguen vigentes las ofertas de TODOS estos ASIN? */
  ofertaVigente(asins: string[], ahora: number): boolean {
    return asins.every((a) => { const e = this.datos.get(a); return e !== undefined && ahora - e.en < VIGENCIA_MS.oferta; });
  }

  /** Lo que todavía se puede enseñar. Pasada una hora, sin precio, disponibilidad, vendedor, categoría ni puesto de ventas. */
  vigentes(ahora: number): ItemVigente[] {
    this.purgar(ahora);
    return [...this.datos.values()].map(presentar);
  }

  /** Uno solo, si todavía se puede enseñar. */
  vigente(asin: string, ahora: number): ItemVigente | undefined {
    this.purgar(ahora);
    const e = this.datos.get(asin);
    return e && presentar(e);
  }

  /** Borra de verdad lo vencido (no sólo lo oculta). */
  purgar(ahora: number): void {
    for (const [asin, e] of this.datos) {
      if (ahora - e.en >= VIGENCIA_MS.ficha) this.datos.delete(asin);
      else if (ahora - e.en >= VIGENCIA_MS.oferta && !e.sinOferta) { e.sinOferta = true; Object.assign(e.item, { precio: undefined, precioAnterior: undefined, ahorroPct: undefined, referencia: undefined, moneda: undefined, disponibilidad: 'unknown', condicion: undefined, vendedor: undefined, vendedorId: undefined, posicionVentas: undefined, nodos: [], ofertas: [] }); }
    }
  }

  /** Sin lista, lo olvida todo. Devuelve cuántos había. */
  olvidar(asins?: string[]): number {
    const antes = this.datos.size;
    if (!asins) this.datos.clear(); else asins.forEach((a) => this.datos.delete(a));
    return antes - this.datos.size;
  }
}
