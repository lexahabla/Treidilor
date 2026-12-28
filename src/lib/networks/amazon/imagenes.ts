/**
 * TREIDILOR — AMAZON CREATORS API · FOTOS OFICIALES, SÓLO DE PASO (permiso `imagenes`, cerrado por defecto)
 *
 * Licencia §2(h): de una imagen sólo se puede tener el ENLACE, y 24 h como máximo. Lo guarda en memoria y lo renueva `depaso.ts`; lo entrega
 * `/api/amazon/imagenes` y el navegador lo pone sobre la ilustración propia. No se descarga ninguna imagen.
 */
import { dePaso } from './depaso';

export interface ImagenOficial { url: string; /** Las demás vistas del producto. */ otras: string[]; /** Página del producto en Amazon, a la que debe llevar. */ enlace: string; caducaEn: string }

export async function imagenesOficiales(pedidos: string[]): Promise<Record<string, ImagenOficial>> {
  return Object.fromEntries(Object.entries(await dePaso('imagenes', pedidos)).map(([a, v]) => [a, { url: v.item.imagen!, otras: v.item.imagenes.slice(0, 9), enlace: v.item.enlace, caducaEn: v.caducaEn }]));
}
