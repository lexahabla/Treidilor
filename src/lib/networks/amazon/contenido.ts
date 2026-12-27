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

interface Entrada { item: ItemAmazon; en: number }
export interface ItemVigente { item: ItemAmazon; caducaEn: string }

export class AlmacenContenido {
  private readonly datos = new Map<string, Entrada>();

  guardar(items: ItemAmazon[], ahora: number): void {
    for (const item of items) {
      this.datos.delete(item.asin); // vuelve al final: el orden del mapa es el de consulta
      this.datos.set(item.asin, { item: { ...item }, en: ahora });
    }
    for (const asin of this.datos.keys()) { if (this.datos.size <= MAXIMO) break; this.datos.delete(asin); }
  }

  /** Lo que todavía se puede enseñar. Pasada una hora, sin precio, disponibilidad ni vendedor. */
  vigentes(ahora: number): ItemVigente[] {
    this.purgar(ahora);
    return [...this.datos.values()].map((e) => ({ item: e.item, caducaEn: new Date(e.en + VIGENCIA_MS.ficha).toISOString() }));
  }

  /** Borra de verdad lo vencido (no sólo lo oculta). */
  purgar(ahora: number): void {
    for (const [asin, e] of this.datos) {
      if (ahora - e.en >= VIGENCIA_MS.ficha) this.datos.delete(asin);
      else if (ahora - e.en >= VIGENCIA_MS.oferta) Object.assign(e.item, { precio: undefined, precioAnterior: undefined, moneda: undefined, disponibilidad: 'unknown', condicion: undefined, vendedor: undefined, vendedorId: undefined });
    }
  }

  /** Sin lista, lo olvida todo. Devuelve cuántos había. */
  olvidar(asins?: string[]): number {
    const antes = this.datos.size;
    if (!asins) this.datos.clear(); else asins.forEach((a) => this.datos.delete(a));
    return antes - this.datos.size;
  }
}
