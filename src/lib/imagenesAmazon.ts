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

import { esImagenDeAmazon, ilustracionDeCategoria } from './amazonCumplimiento';

export const imagenesAmazonOcultas = (): boolean => /^(?:true|1|on|si|sí)$/i.test(String(process.env.AMAZON_IMAGENES_OCULTAS ?? '').trim());

/** Imagen que se puede publicar: la misma o, si es de Amazon y están ocultas, la ilustración. */
export function imagenPublicable<T>(url: T, categoria?: unknown): T | string {
  return esImagenDeAmazon(url) && imagenesAmazonOcultas() ? ilustracionDeCategoria(categoria) : url;
}
