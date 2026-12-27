/**
 * ==============================================================================
 * TREIDILOR — CRITERIO ÚNICO DE ELEGIBILIDAD COMERCIAL (PCV: «Producto Comercial Válido»)
 * ==============================================================================
 * Una sola función pura decide si un producto puede mostrarse como destacado. La usan la portada (todos los bloques de producto), las
 * historias, el ranking del catálogo y los contadores del panel: NO existe ningún otro filtro comercial paralelo.
 *
 * Un producto es elegible si cumple TODO esto (no se rebaja ningún control para llegar a un número):
 *   · no retirado y con título claro;
 *   · imagen utilizable (ruta propia o https);
 *   · descripción en español de al menos 80 caracteres;
 *   · precio > 0 VERIFICADO contra la tienda en los últimos 14 días (`verifiedAtOf`; la captura del proveedor no cuenta);
 *   · sin incidencia abierta que ponga en duda la oferta (`comercio/incidencias.ts`);
 *   · disponibilidad no negativa (`inStock !== false`);
 *   · comercio/vendedor indicado;
 *   · enlace de afiliación reconocible (en eBay, el de SALIDA: nuestra campaña, atribución completa y el anuncio de la ficha) y estado de enlace activo (o sin estado: nunca «roto»/«inactivo»);
 *   · categoría asignada.
 * Devuelve además los motivos de exclusión para que el panel pueda explicar «por qué no» sin inventar nada.
 * ==============================================================================
 */
import { verifiedAtOf } from '../commercialClaims';
import { estaEnEspanol } from '../comercio/idioma';
import { falloDeSalida } from '../purchaseUrl';
import { isSafeImageUrl } from '../homeLayout/validate';

export const DIAS_PRECIO_VIGENTE = 14;
export const MIN_DESCRIPCION = 80;

export type MotivoExclusion =
  | 'retirado' | 'sin_titulo' | 'sin_imagen' | 'descripcion_corta' | 'descripcion_no_espanol' | 'precio_sin_verificar'
  | 'precio_caducado' | 'oferta_en_duda' | 'sin_precio' | 'agotado' | 'sin_vendedor' | 'enlace_no_afiliado' | 'enlace_atribucion_incompleta' | 'enlace_no_corresponde' | 'enlace_inactivo' | 'sin_categoria';

export interface Elegibilidad { elegible: boolean; motivos: MotivoExclusion[]; verificadoEn: string | null }

type Any = Record<string, any>;

export function evaluarElegibilidad(p: Any, ahora: Date = new Date()): Elegibilidad {
  const motivos: MotivoExclusion[] = [];
  if (p.retirado) motivos.push('retirado');
  if (!String(p.title ?? '').trim()) motivos.push('sin_titulo');
  if (!isSafeImageUrl(String(p.image ?? '').trim())) motivos.push('sin_imagen');
  const desc = String(p.description ?? p.shortDescription ?? '').replace(/\s+/g, ' ').trim();
  if (desc.length < MIN_DESCRIPCION) motivos.push('descripcion_corta');
  else if (!estaEnEspanol(desc)) motivos.push('descripcion_no_espanol');
  const precio = Number(p.price);
  const verificado = verifiedAtOf(p);
  if (!(Number.isFinite(precio) && precio > 0)) motivos.push('sin_precio');
  else if (!verificado) motivos.push('precio_sin_verificar');
  else if (ahora.getTime() - Date.parse(verificado) > DIAS_PRECIO_VIGENTE * 86_400_000) motivos.push('precio_caducado');
  if (p.ofertaEnDuda) motivos.push('oferta_en_duda'); // marca de la reverificación: el precio guardado ya no está demostrado
  if (p.inStock === false) motivos.push('agotado');
  if (!String(p.merchant ?? p.network ?? p.network_label ?? '').trim() || /\[object/i.test(String(p.merchant ?? ''))) motivos.push('sin_vendedor');
  const salida = falloDeSalida(p);
  if (salida) motivos.push(salida);
  const estado = String(p.link_status ?? '').trim().toLowerCase();
  if (estado && estado !== 'active') motivos.push('enlace_inactivo');
  if (!String(p.category_id ?? '').trim() && !String(p.category ?? '').trim()) motivos.push('sin_categoria');
  return { elegible: motivos.length === 0, motivos, verificadoEn: verificado };
}

/** Las mismas fichas en el mismo orden. `getCatalogProducts()` entrega cada vez una lista nueva con los mismos objetos: comparar la lista en sí no acertaría nunca. */
export const mismasFichas = (a: readonly unknown[], b: readonly unknown[]): boolean => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));

/** Recuento de motivos de exclusión (un producto puede sumar en varios) para explicar el inventario en el panel. */
export function resumirExclusiones(productos: Any[], ahora: Date = new Date()): { total: number; elegibles: number; motivos: Record<string, number> } {
  const motivos: Record<string, number> = {};
  let elegibles = 0;
  for (const p of productos) {
    const e = evaluarElegibilidad(p, ahora);
    if (e.elegible) elegibles += 1;
    for (const m of e.motivos) motivos[m] = (motivos[m] ?? 0) + 1;
  }
  return { total: productos.length, elegibles, motivos };
}
