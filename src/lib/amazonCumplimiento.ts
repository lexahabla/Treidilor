/**
 * ==============================================================================
 * TREIDILOR — FICHAS DE AMAZON: QUÉ SE PUEDE PUBLICAR (26/12/2026)
 * ==============================================================================
 * Programa de Afiliados de Amazon.es: el precio y la disponibilidad sólo pueden mostrarse si los sirve Amazon (su enlace o la Creators API)
 * y están vigentes; las valoraciones, estrellas y reseñas de Amazon no pueden mostrarse «ni utilizarse de cualquier otra forma».
 *
 * Hoy ningún dato guardado cumple eso (proceden de importaciones JSON y de ScraperAPI), así que la política es CONSTANTE: ninguna ficha de
 * Amazon publica importes, disponibilidad ni valoraciones. No depende de ningún dato de la ficha: cambiarla exige cambiar esta constante y
 * sus pruebas. Nada se borra: el archivo de datos no cambia, sólo la lectura pública (ver `amazonVistaPublica.ts`).
 *
 * Sin dependencias: lo usan módulos de servidor y los guiones del navegador.
 * ==============================================================================
 */

type Any = Record<string, any>;

export const AMAZON_DATOS_PUBLICABLES = false as const;
export const TEXTO_PRECIO_AMAZON = 'Ver precio en Amazon';
export const TEXTO_STOCK_AMAZON = 'Disponibilidad en Amazon';

const HOST_AMAZON = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:amazon\.[a-z]{2,3}(?:\.[a-z]{2})?|amzn\.(?:to|eu|com)|a\.co)(?:[/?#:]|$)/i;

export const esUrlAmazon = (v: unknown): boolean => HOST_AMAZON.test(String(v ?? '').trim());
/** Clave de red de Amazon («amazon», «amazon_es», «Amazon.es»). */
export const esRedAmazon = (v: unknown): boolean => /^amazon(?:$|[^a-z])/i.test(String(v ?? '').trim());

const HOST_IMAGEN = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:media-amazon|ssl-images-amazon|images-amazon)\.com(?:[/?#:]|$)/i;
/** ¿La imagen está alojada en los servidores de Amazon? */
export const esImagenDeAmazon = (v: unknown): boolean => HOST_IMAGEN.test(String(v ?? '').trim());

const ILUSTRACIONES: Array<[RegExp, string]> = [[/foto|v[ií]deo|c[aá]mara/i, 'foto'], [/sonido|audio|auricular|altavo/i, 'sonido'], [/gaming|juego|consola/i, 'gaming'], [/inform|port[aá]til|ordenador|tablet/i, 'informatica']];
/** Ilustración propia (public/ilustraciones) que sustituye a una imagen que no se puede publicar. */
export const ilustracionDeCategoria = (categoria?: unknown): string => `/ilustraciones/producto-${ILUSTRACIONES.find(([re]) => re.test(String(categoria ?? '')))?.[1] ?? 'general'}.svg`;
export const esIlustracion = (v: unknown): boolean => String(v ?? '').startsWith('/ilustraciones/producto-');

/** NAVEGADOR: imagen guardada por un visitante. `Layout.astro` marca `<html data-imagenes-amazon="ocultas">` cuando no se publican. */
export function imagenGuardada(url: unknown): string {
  const ocultas = typeof document !== 'undefined' && document.documentElement.dataset.imagenesAmazon === 'ocultas';
  return ocultas && esImagenDeAmazon(url) ? ilustracionDeCategoria() : String(url ?? '');
}

/**
 * NAVEGADOR: ¿el importe que el visitante guardó en Mi Radar no se muestra? Siempre en Amazon; en eBay, cuando la caducidad está activa
 * (`<html data-ebay-caducidad="activa">`), porque es una copia sin fecha y eBay sólo admite 6 horas de retraso.
 */
export function importeGuardadoOculto(guardado: unknown): boolean {
  const activa = typeof document !== 'undefined' && document.documentElement.dataset.ebayCaducidad === 'activa';
  return esGuardadoDeAmazon(guardado) || (activa && /^ebay/i.test(String((guardado as Any)?.store ?? '')));
}
export const textoGuardadoOculto = (guardado: unknown): string => `Ver precio en ${esGuardadoDeAmazon(guardado) ? 'Amazon' : 'eBay'}`;

/** ¿Es una ficha de Amazon? Red Amazon o enlace de compra a un dominio de Amazon. */
export function esAmazonRestringido(product: unknown): boolean {
  const p = (product ?? {}) as Any;
  return esRedAmazon(p.network) || esUrlAmazon(p.affiliateUrl) || esUrlAmazon(p.buyNowUrl);
}

/** ¿El importe de esta ficha no se publica? */
export function precioOculto(product: unknown): boolean {
  return (product as Any)?.precioOculto === true || (esAmazonRestringido(product) && !AMAZON_DATOS_PUBLICABLES);
}

/** Tienda en la que se consulta el dato que aquí no se publica. Amazon, salvo que la vista indique otra (eBay sin renovar: lib/ebay/caducidad.ts). */
export const tiendaDelPrecio = (product: unknown): string => String((product as Any)?.precioOcultoTienda || 'Amazon');
export const textoSinPrecio = (product: unknown): string => `Ver precio en ${tiendaDelPrecio(product)}`;
export const textoSinStock = (product: unknown): string => `Disponibilidad en ${tiendaDelPrecio(product)}`;

/** Texto del precio para pintar: el importe formateado o «Ver precio en Amazon» (o en la tienda que corresponda). */
export function textoPrecio(product: unknown, formatear: (importe: number) => string): string {
  return precioOculto(product) ? textoSinPrecio(product) : formatear(Number((product as Any)?.price));
}

/**
 * Producto GUARDADO por un visitante (Mi Radar): conserva el importe que tenía al guardarlo. Se reconoce por el id de la ficha
 * («amazon-…»), por un ASIN suelto o por su enlace. Sólo se usa para pintar: lo guardado no cambia.
 */
export function esGuardadoDeAmazon(guardado: unknown): boolean {
  const g = (guardado ?? {}) as Any;
  const compra = String(g.buyUrl ?? '');
  return /^amazon-/i.test(String(g.id ?? '')) || /^B0[A-Z0-9]{8}$/.test(String(g.id ?? '')) || esUrlAmazon(compra) || /\/checkout\/amazon-/i.test(compra);
}
