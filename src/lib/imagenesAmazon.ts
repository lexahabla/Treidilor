/**
 * ==============================================================================
 * TREIDILOR — IMÁGENES DE AMAZON SIN ACREDITAR: SUSTITUCIÓN REVERSIBLE (Amazon Compliance 02) · capa de LECTURA
 * ==============================================================================
 * La Licencia de Amazon, §2(h), limita a 24 h los enlaces a sus imágenes. Las guardadas en el catálogo proceden de importaciones antiguas, no
 * de la Creators API. `AMAZON_IMAGENES_OCULTAS=true` deja de publicarlas y muestra una ilustración propia por categoría.
 *
 * APAGADO por defecto: sin la variable no cambia nada. Los originales no se tocan ni se descargan: sólo cambia lo que se publica, y al
 * retirar la variable vuelven a verse. En el navegador (Mi Radar guarda la imagen de cada producto) decide `imagenGuardada`.
 * ==============================================================================
 */

import { esAmazonRestringido, esIlustracion, esImagenDeAmazon, ilustracionDeCategoria } from './amazonCumplimiento';
import { puertaAmazon } from './networks/amazon/puertas';

export const imagenesAmazonOcultas = (): boolean => /^(?:true|1|on|si|sí)$/i.test(String(process.env.AMAZON_IMAGENES_OCULTAS ?? '').trim());

export function asinDe(product: unknown): string | undefined {
  const p = (product ?? {}) as { asin?: unknown; sourceId?: unknown };
  return [p.asin, p.sourceId].map((v) => String(v ?? '').trim().toUpperCase()).find((v) => /^[A-Z0-9]{10}$/.test(v));
}

/**
 * Atributos del `<img>` de una ficha de Amazon que enseña su ilustración: el navegador pedirá la foto oficial. Vacío con el permiso cerrado.
 * `listado`: la tarjeta enlaza a nuestra ficha y la Licencia §2(c)iii pide que el contenido de Amazon enlace sólo a Amazon; tiene interruptor propio.
 */
export function atributosImagenOficial(product: unknown, listado = false): Record<string, string> {
  if (listado && String(process.env.AMAZON_CREATORS_IMAGENES_LISTADOS ?? '').trim() !== 'true') return {};
  if (!puertaAmazon('imagenes').abierta || !esAmazonRestringido(product) || !esIlustracion((product as { image?: unknown }).image)) return {};
  const asin = asinDe(product);
  return asin ? { 'data-imagen-oficial': asin } : {};
}

/** Atributos del bloque de precio de una ficha de Amazon: el navegador pedirá la oferta oficial. Vacío con el permiso cerrado. */
export function atributosOfertaOficial(product: unknown): Record<string, string> {
  const asin = puertaAmazon('ofertas').abierta && esAmazonRestringido(product) ? asinDe(product) : undefined;
  return asin ? { 'data-oferta-oficial': asin } : {};
}

/** Imagen que se puede publicar: la misma o, si es de Amazon y están ocultas, la ilustración. */
export function imagenPublicable<T>(url: T, categoria?: unknown): T | string {
  return esImagenDeAmazon(url) && imagenesAmazonOcultas() ? ilustracionDeCategoria(categoria) : url;
}
