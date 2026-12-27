/**
 * TREIDILOR — ALTA OCULTA DE FICHAS CON CONTENIDO DE TERCEROS QUE NO SE PUEDE GUARDAR (hoy, Amazon)
 *
 * Convierte resultados TEMPORALES del catálogo unificado en fichas RETIRADAS del escaparate (`retirado`, el mismo mecanismo de la
 * reverificación: catalog.ts no las sirve). Sólo guarda lo que se puede conservar: ASIN, enlace de afiliado propio y categoría de
 * TREIDILOR. Ni título, descripción, imágenes, precio o disponibilidad de Amazon, ni IA, ni descarga de la página: el contenido lo
 * escribe después una persona en la revisión editorial. Aquí no se publica nada.
 *
 * Con el permiso `alta_oculta` cerrado hace exactamente las mismas comprobaciones y dice qué crearía, sin escribir (simulación).
 */
import { getCategories } from './categories';
import { deletionBlockMessage, loadDeletedSnapshot, matchDeletedProduct } from './deletedIdentity';
import { getConnector } from './networks';
import { puertaAmazon } from './networks/amazon/puertas';
import { findDuplicateProduct, readProductsFromFile, updateCatalog, type Product } from './productStore';

export const MOTIVO_ALTA_OCULTA = 'alta_oculta_pendiente_de_revision';
const MAXIMO = 100;

type ProductoOculto = Product & { retirado: { motivo: string; en: string } };

/** Ficha creada por aquí y todavía sin revisar: sin contenido propio, no debe ir a la IA ni rellenarse sola. */
export const esAltaOculta = (p: unknown): boolean => (p as Partial<ProductoOculto> | null)?.retirado?.motivo === MOTIVO_ALTA_OCULTA;
/** Nacida del alta oculta, siga oculta o ya publicada: su contenido lo escribe una persona. Ni leer la página de Amazon, ni IA, ni fotos de relleno. */
export const nacidaDeAltaOculta = (p: unknown): boolean => esAltaOculta(p) || (p as { altaOculta?: boolean } | null)?.altaOculta === true;

export interface PeticionAlta { network: string; externalIds: string[]; categoryId: string; subcategoryId?: string; simular?: boolean }
export interface ResultadoAlta {
  simulado: boolean;
  /** Por qué no se ha escrito (permiso cerrado), en claro. */
  motivo?: string;
  fichas: Array<{ externalId: string; id: string }>;
  duplicados: Array<{ externalId: string; id: string }>;
  rechazados: Array<{ externalId: string; motivo: string }>;
  categoria: string;
  subcategoria?: string;
}

/** `/dp/ASIN` con TODOS los parámetros del enlace oficial (etiqueta y atribución); sólo se quita el texto de la ruta, que es contenido. */
export function enlaceConservable(oficial: string, asin: string): string {
  const url = new URL(oficial);
  url.pathname = `/dp/${asin}`;
  url.hash = '';
  return url.toString();
}

export function altaOculta(peticion: PeticionAlta, ahora = new Date()): ResultadoAlta {
  const ids = [...new Set(peticion.externalIds.map((x) => String(x).trim().toUpperCase()))].filter(Boolean);
  if (!ids.length) throw new Error('Selecciona al menos un producto.');
  if (ids.length > MAXIMO) throw new Error(`Máximo ${MAXIMO} productos por alta.`);
  const temporales = peticion.network === 'amazon' ? getConnector('amazon')?.temporales?.() : undefined;
  if (!temporales) throw new Error('El alta oculta es sólo para productos de Amazon; el resto se añade con el alta normal.');
  const categorias = getCategories();
  const categoria = categorias.find((c) => c.id === peticion.categoryId && !c.parentId);
  const sub = peticion.subcategoryId ? categorias.find((c) => c.id === peticion.subcategoryId && c.parentId === peticion.categoryId) : undefined;
  if (!categoria) throw new Error('Elige la categoría destino.');
  if (peticion.subcategoryId && !sub) throw new Error('La subcategoría no pertenece a la categoría elegida.');

  const puerta = puertaAmazon('alta_oculta');
  const simulado = peticion.simular === true || !puerta.abierta;
  const eliminados = loadDeletedSnapshot();
  const calcular = (productos: Product[]): { nuevas: ProductoOculto[]; r: ResultadoAlta } => {
    const r: ResultadoAlta = { simulado, ...(puerta.abierta ? {} : { motivo: puerta.motivos.join('; ') }), fichas: [], duplicados: [], rechazados: [], categoria: categoria.name, ...(sub ? { subcategoria: sub.name } : {}) };
    const nuevas: ProductoOculto[] = [];
    for (const asin of ids) {
      const t = temporales.find((p) => p.externalId === asin);
      if (!t) { r.rechazados.push({ externalId: asin, motivo: 'Ya no está en memoria (caduca a las 24 h): vuelve a buscarlo.' }); continue; }
      const id = `amazon-${asin.toLowerCase()}`;
      const affiliateUrl = enlaceConservable(t.affiliateUrl, asin);
      const duplicado = productos.find((p) => p.id === id) ?? findDuplicateProduct(productos, { sourceId: asin, urls: [affiliateUrl] });
      if (duplicado) { r.duplicados.push({ externalId: asin, id: duplicado.id }); continue; }
      const borrado = matchDeletedProduct({ id, platform: 'amazon', sourceId: asin, urls: [affiliateUrl] }, { includeGtin: false, snapshot: eliminados });
      if (borrado) { r.rechazados.push({ externalId: asin, motivo: deletionBlockMessage(borrado) }); continue; }
      nuevas.push({
        id, title: `Producto de Amazon ${asin} (pendiente de revisión)`, description: '', price: 0, image: '',
        category: categoria.name, category_id: categoria.id, ...(sub ? { subcategory_id: sub.id } : {}),
        merchant: 'Amazon', network: 'amazon', currency: 'EUR', affiliateUrl, asin, sourceId: asin, pros: [], cons: [],
        retirado: { motivo: MOTIVO_ALTA_OCULTA, en: ahora.toISOString() },
      });
      r.fichas.push({ externalId: asin, id });
    }
    return { nuevas, r };
  };
  if (simulado) return calcular(readProductsFromFile()).r;
  return updateCatalog((productos) => {
    const { nuevas, r } = calcular(productos);
    productos.unshift(...nuevas);
    return { changed: nuevas.length > 0, result: r };
  }).result;
}
