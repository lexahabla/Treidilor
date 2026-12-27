/**
 * TREIDILOR — AMAZON CREATORS API · MIGRACIÓN DE LAS FICHAS ANTIGUAS (SÓLO SIMULACIÓN, archivo PURO: no lee ni escribe nada)
 *
 * Las fichas de Amazon anteriores llegaron por importaciones JSON y ScraperAPI, y guardan contenido que la Licencia no deja conservar (§2(h)).
 * Aquí se decide qué se queda (ASIN, enlace, categoría y texto editorial propio), qué se aparta y cómo se deshace. `apartar` devuelve también
 * lo apartado: `reponer` deja la ficha idéntica. Lo usa `scripts/amazon/migracion-simulada.mjs` sobre una COPIA de los datos.
 */
import { afirmaDatoDeAmazon } from '../../amazonVistaPublica';
import { esAmazonRestringido, esImagenDeAmazon } from '../../amazonCumplimiento';
import { asinDe } from '../../imagenesAmazon';

type Any = Record<string, any>;
/** Datos de Amazon con plazo (24 h o 1 h) o que no se pueden usar (valoraciones): no se conservan. */
export const CAMPOS_DE_AMAZON = ['price', 'originalPrice', 'priceHistory', 'rating', 'reviewsCount', 'inStock', 'lastPriceSync', 'freeShipping', 'shippingInfo', 'shippingDays', 'sales30d', 'conversion_score', 'badge', 'fulfillmentProvider', 'specs'] as const;
export const EXTRA_DE_AMAZON = ['priceReading', 'refresh', 'observations', 'offerSeller', 'priceSignal', 'fieldSources', 'variantAttributes'] as const;

export type Procedencia = 'importacion_json' | 'scraperapi' | 'creators_api' | 'manual';
export function procedenciaDe(p: Any): Procedencia {
  const e = p.extra ?? {};
  if (e.scraperApiSource || /scraper/i.test(String(e.importSource ?? ''))) return 'scraperapi';
  if (e.importMeta || e.importSource) return 'importacion_json';
  return p.altaOculta || p.retirado?.motivo === 'alta_oculta_pendiente_de_revision' ? 'creators_api' : 'manual';
}

export interface FilaMigracion {
  id: string; asin: string | null; procedencia: Procedencia; publicada: boolean;
  enlace: { valido: boolean; etiqueta: string | null; atribucionDeLaApi: boolean };
  /** `nombre_antiguo`: la subcategoría es buena, pero el nombre de categoría guardado es de la clasificación anterior. */
  categoria: 'completa' | 'sin_subcategoria' | 'sin_categoria' | 'nombre_antiguo';
  /** Otras fichas con el mismo ASIN. */
  duplicadas: string[];
  seAparta: string[]; seQueda: string[];
  /** Lo que tiene que mirar una persona: no se puede decidir con lo guardado. */
  porRevisar: string[];
}

export interface CategoriaMin { id: string; name: string; parentId?: string | null }

export function analizar(p: Any, productos: Any[], categorias: CategoriaMin[]): FilaMigracion {
  const asin = asinDe(p) ?? null; let u: URL | null = null; try { u = new URL(String(p.affiliateUrl)); } catch { u = null; }
  const valido = Boolean(u && asin && u.protocol === 'https:' && u.hostname === 'www.amazon.es' && new RegExp(`/dp/${asin}(?:/|$)`).test(u.pathname));
  const sub = categorias.find((c) => c.id === p.subcategory_id && c.parentId), raiz = sub ? categorias.find((c) => c.id === sub.parentId) : categorias.find((c) => !c.parentId && (c.id === p.category_id || c.name === p.category));
  const { apartado } = apartar(p), textos = [p.title, p.title_short, p.description, p.verdict, p.techSheet, ...(p.pros ?? []), ...(p.cons ?? [])].filter((x) => typeof x === 'string' && x.trim());
  const porRevisar = [
    'Título y textos: comprobar que son propios (lo guardado no dice quién los escribió).',
    ...(textos.some(afirmaDatoDeAmazon) ? ['Hay frases con precios, ofertas o valoraciones: ya no se enseñan, pero conviene reescribirlas.'] : []),
    ...(u?.searchParams.get('linkCode') ? [] : ['El enlace no lleva la atribución de la API: se renueva con una consulta oficial.']),
  ];
  return {
    id: String(p.id), asin, procedencia: procedenciaDe(p), publicada: !p.retirado,
    enlace: { valido, etiqueta: u?.searchParams.get('tag') ?? null, atribucionDeLaApi: Boolean(u?.searchParams.get('linkCode')) },
    categoria: !raiz ? 'sin_categoria' : !sub ? 'sin_subcategoria' : p.category === raiz.name && (!p.category_id || p.category_id === raiz.id) ? 'completa' : 'nombre_antiguo',
    duplicadas: productos.filter((q) => q.id !== p.id && asin && esAmazonRestringido(q) && asinDe(q) === asin).map((q) => String(q.id)),
    seAparta: Object.keys(apartado).sort(), seQueda: ['title', 'description', 'verdict', 'pros', 'cons', 'techSheet', 'affiliateUrl', 'category', 'subcategory_id'].filter((k) => p[k] && (!Array.isArray(p[k]) || p[k].length)), porRevisar,
  };
}

/** `clave.subclave` → valor original. Con `orden`, para que al reponer la ficha quede idéntica byte a byte. */
export interface Apartado { [ruta: string]: unknown }
export function apartar(p: Any): { ficha: Any; apartado: Apartado; orden: string[]; ordenExtra: string[] } {
  const apartado: Apartado = {}, ficha: Any = { ...p }; const quitar = (k: string) => { if (k in ficha) { apartado[k] = ficha[k]; delete ficha[k]; } };
  CAMPOS_DE_AMAZON.forEach(quitar);
  if (esImagenDeAmazon(p.image)) quitar('image');
  if (Array.isArray(p.gallery) && p.gallery.some(esImagenDeAmazon)) { quitar('gallery'); const propias = p.gallery.filter((x: unknown) => !esImagenDeAmazon(x)); if (propias.length) ficha.gallery = propias; }
  if (p.extra && typeof p.extra === 'object') { ficha.extra = { ...p.extra }; for (const k of EXTRA_DE_AMAZON) if (k in ficha.extra) { apartado[`extra.${k}`] = ficha.extra[k]; delete ficha.extra[k]; } }
  // El esquema de la ficha exige precio e imagen: 0 y vacío, igual que un alta oculta. La tienda enseña «Ver precio en Amazon» y la ilustración.
  ficha.price = 0; if (!('image' in ficha)) ficha.image = '';
  return { ficha, apartado, orden: Object.keys(p), ordenExtra: Object.keys(p.extra ?? {}) };
}
export function reponer(ficha: Any, copia: Pick<ReturnType<typeof apartar>, 'apartado' | 'orden' | 'ordenExtra'>): Any {
  const todo: Any = { ...ficha }, extra: Any = { ...(ficha.extra ?? {}) };
  for (const [k, v] of Object.entries(copia.apartado)) if (k.startsWith('extra.')) extra[k.slice(6)] = v; else todo[k] = v;
  if (ficha.extra) todo.extra = Object.fromEntries(copia.ordenExtra.map((k) => [k, extra[k]]));
  return Object.fromEntries(copia.orden.map((k) => [k, todo[k]]));
}
