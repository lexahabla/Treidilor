/**
 * ==============================================================================
 * TREIDILOR — CATEGORÍAS COMERCIALES (navegación pública)
 * ==============================================================================
 * Navegación basada en las 7 raíces comerciales aprobadas por el propietario
 * (taxonomía en `src/lib/taxonomia/arbol.ts`). Las 11 categorías históricas de
 * producción se mapean a estas raíces mediante el campo `legado` y siguen
 * siendo accesibles (sus URLs no cambian, sus productos no quedan huérfanos).
 *
 * Requisitos:
 *  - Solo mostrar en la navegación comercial raíces y subcategorías con
 *    productos reales.
 *  - No presentar las categorías históricas como raíces comerciales
 *    independientes.
 *  - Mantener accesibles los productos asignados a categorías antiguas.
 *  - Calcular conteos reales sin duplicar productos.
 *  - No generar enlaces hacia categorías inexistentes o páginas vacías.
 *  - Conservar URLs históricas, indexación y compatibilidad SEO.
 *  - No modificar `categories.json` ni `products.json` reales.
 *  - No cambiar identificadores ni slugs de productos.
 *
 * Archivo PURO: solo lectura sobre `categories.ts`, `taxonomia/arbol.ts` y
 * `catalogListing.ts`. No escribe en disco, no llama a red.
 * ==============================================================================
 */

import { RAICES_APROBADAS, CATEGORIAS_LEGADO, TAXONOMIA, MINIMO_SUBCATEGORIA_VISIBLE } from './taxonomia/arbol';
import { getCategories, type Category } from './categories';
import { getCatalogProducts } from './catalog';
import { makeCategoryResolver } from './catalogListing';
import { evaluarElegibilidad, mismasFichas } from './comercial/elegibilidad';
import { anuncioDe, tiendasConocidas, vendedorDe } from './comercial/vendedor';

/**
 * Mapeo explícito de categoría histórica (slug) → raíz aprobada (id).
 * Construido a partir del campo `legado` de la taxonomía (arbol.ts).
 * Las 11 categorías históricas de producción (CATEGORIAS_LEGADO) se mapean
 * a las 7 raíces aprobadas.
 */
const LEGADO_A_RAIZ: Map<string, string> = new Map([
  // electronica-tecnologia (raíz 1)
  ['informatica', 'electronica-tecnologia'],
  ['portabilidad', 'electronica-tecnologia'],
  ['sonido', 'electronica-tecnologia'],
  ['fotografia-video', 'electronica-tecnologia'],
  ['gaming', 'electronica-tecnologia'],
  ['informatica--portatiles', 'electronica-tecnologia'],
  // hogar-cocina (raíz 3)
  ['hogar', 'hogar-cocina'],
  // electrodomesticos (raíz 2)
  ['hogar--calefaccion', 'electrodomesticos'],
  // motor-movilidad (raíz 6)
  ['movilidad', 'motor-movilidad'],
  // jardin-bricolaje-herramientas (raíz 4)
  ['herramientas-bricolaje', 'jardin-bricolaje-herramientas'],
  // deportes-outdoor (raíz 5)
  ['accesorios-de-viaje', 'deportes-outdoor'],
]);

/** Verifica que el mapeo cubra todas las categorías históricas. */
for (const legado of CATEGORIAS_LEGADO) {
  if (!LEGADO_A_RAIZ.has(legado)) {
    throw new Error(`categoriasComerciales: categoría histórica '${legado}' no tiene mapeo a raíz aprobada`);
  }
}

/** ¿Es un slug de categoría histórica? */
export function esCategoriaHistorica(slug: string): boolean {
  return CATEGORIAS_LEGADO.includes(slug);
}

/** Resuelve la raíz aprobada a la que pertenece una categoría (histórica o aprobada). */
export function resolverRaizAprobada(categoriaSlugOId: string): string | null {
  if (RAICES_APROBADAS.includes(categoriaSlugOId)) return categoriaSlugOId;
  return LEGADO_A_RAIZ.get(categoriaSlugOId) ?? null;
}

/**
 * Categorías de producción que NO son una raíz aprobada ni una antigua, pero cuelgan de una (la raíz de electrónica se creó antes con
 * el id `electronica-y-tecnologia`; la aprobada es `electronica-tecnologia`). Sólo se usa para CONTAR y mostrar raíces: ningún dato cambia.
 */
const ALIAS_DE_RAIZ: Map<string, string> = new Map([['electronica-y-tecnologia', 'electronica-tecnologia']]);

/**
 * Como `resolverRaizAprobada`, pero además reconoce el alias anterior y las subcategorías con id «<raíz>--<subcategoría>»
 * (las que crea la taxonomía dinámica). No sustituye a la anterior: la navegación de cabecera sigue usando esa.
 */
export function resolverRaizComercial(categoriaSlugOId: string): string | null {
  const id = String(categoriaSlugOId ?? '');
  const padre = id.split('--')[0];
  return resolverRaizAprobada(id) ?? resolverRaizAprobada(padre) ?? ALIAS_DE_RAIZ.get(padre) ?? null;
}

/** Id de la categoría real que representa una raíz aprobada en categories.json (la propia raíz o su alias anterior); null si no hay ninguna. */
export function idRealDeRaiz(raiz: string, categorias: Array<{ id: string; slug: string; parentId: string | null }> = getCategories()): string | null {
  // Sólo la propia raíz o su alias anterior: una categoría HISTÓRICA (informatica, sonido…) que mapea a la raíz no la representa.
  return (categorias.find((c) => !c.parentId && c.id === raiz) ?? categorias.find((c) => !c.parentId && ALIAS_DE_RAIZ.get(c.id) === raiz))?.id ?? null;
}

/** Raíz aprobada a la que representa una categoría como propia (la raíz misma o su alias anterior); null para históricas y subcategorías. */
export function raizPropiaDeCategoria(id: string): string | null {
  return (RAICES_APROBADAS as readonly string[]).includes(id) ? id : ALIAS_DE_RAIZ.get(id) ?? null;
}

/**
 * Traduce un id del árbol aprobado (raíz, subcategoría o familia) al que existe de verdad en categories.json: la raíz de electrónica
 * conserva su id anterior y sus subcategorías cuelgan de él. Ningún identificador existente cambia.
 */
export function idEnCatalogo(idArbol: string, categorias: Array<{ id: string; slug: string; parentId: string | null }> = getCategories()): string {
  const [raiz, ...resto] = String(idArbol ?? '').split('--');
  return [idRealDeRaiz(raiz, categorias) ?? raiz, ...resto].join('--');
}

/** Inverso de `idEnCatalogo`: del id guardado en categories.json o en una ficha al id del árbol aprobado. */
export function idEnArbol(idCatalogo: string): string {
  const [raiz, ...resto] = String(idCatalogo ?? '').split('--');
  return [raizPropiaDeCategoria(raiz) ?? raiz, ...resto].join('--');
}

/** Slug de la categoría real que representa una raíz aprobada en categories.json (la propia raíz o su alias anterior). */
export function slugRealDeRaiz(raiz: string, categorias: Array<{ id: string; slug: string; parentId: string | null }> = getCategories()): string {
  const real = idRealDeRaiz(raiz, categorias);
  return categorias.find((c) => c.id === real)?.slug ?? raiz;
}

/** Nombre de visualización de una raíz aprobada. */
export function nombreRaizAprobada(id: string): string {
  const nodo = TAXONOMIA.find((n) => n.id === id && n.nivel === 1);
  return nodo?.nombre ?? id;
}

/** Icono de una raíz aprobada. */
export function iconoRaizAprobada(id: string): string {
  const iconosPorDefecto: Record<string, string> = {
    'electronica-tecnologia': '💻',
    'electrodomesticos': '🏠',
    'hogar-cocina': '🍳',
    'jardin-bricolaje-herramientas': '🛠️',
    'deportes-outdoor': '🏃',
    'motor-movilidad': '🚗',
    'belleza-salud-cuidado-personal': '💄',
  };
  return iconosPorDefecto[id] ?? '📦';
}

/** Productos del catálogo (lista real, puede estar vacía en local). */
export function obtenerProductos(): Array<Record<string, any>> {
  return getCatalogProducts() as Array<Record<string, any>>;
}

/** Resuelve las categorías (slugs) de un producto usando el resolver del catálogo. */
export function categoriasDeProducto(producto: Record<string, any>): string[] {
  const resolver = makeCategoryResolver(getCategories());
  return resolver.idsOf(producto as never);
}

/** ¿Pertenece un producto a una raíz aprobada dada? */
export function productoPerteneceARaiz(producto: Record<string, any>, raizId: string): boolean {
  const cats = categoriasDeProducto(producto);
  return cats.some((c) => resolverRaizAprobada(c) === raizId);
}

/** Conteo real de productos por raíz aprobada (sin duplicar). */
export function conteosPorRaiz(): Map<string, number> {
  const productos = obtenerProductos();
  const conteos = new Map<string, number>();
  for (const raiz of RAICES_APROBADAS) conteos.set(raiz, 0);
  for (const p of productos) {
    const cats = categoriasDeProducto(p);
    const raices = new Set(cats.map((c) => resolverRaizComercial(c)).filter(Boolean));
    for (const raiz of raices) conteos.set(raiz, (conteos.get(raiz) ?? 0) + 1);
  }
  return conteos;
}

/** Raíces aprobadas que tienen al menos un producto real. */
export function raícesConProductos(): Array<{ id: string; nombre: string; conteo: number }> {
  const conteos = conteosPorRaiz();
  return RAICES_APROBADAS
    .map((id) => ({ id, nombre: nombreRaizAprobada(id), conteo: conteos.get(id) ?? 0 }))
    .filter((r) => r.conteo > 0);
}

/** Todas las categorías históricas que mapean a una raíz aprobada dada. */
export function categoríasHistóricasDeRaiz(raizId: string): string[] {
  return CATEGORIAS_LEGADO.filter((slug) => resolverRaizAprobada(slug) === raizId);
}

/** Verifica que una raíz aprobada tenga productos (para no mostrar páginas vacías). */
export function raízTieneProductos(raizId: string): boolean {
  return (conteosPorRaiz().get(raizId) ?? 0) > 0;
}

/** Filtra productos que pertenecen a una raíz aprobada dada. */
export function filtrarProductosPorRaiz(
  productos: Array<Record<string, any>>,
  raizId: string
): Array<Record<string, any>> {
  return productos.filter((p) => productoPerteneceARaiz(p, raizId));
}

/** Mapea las opciones de una faceta de categoría (slugs/ids de categories.json) a raíces comerciales aprobadas y agrega sus conteos.
 * Las categorías que no resuelven a raíz aprobada se descartan (no son raíces comerciales).
 * Devuelve solo raíces con conteo > 0, ordenadas por conteo descendente y luego por nombre.
 */
export function opcionesCategoriaPorRaiz(
  opciones: Array<{ value: string; label: string; count: number }>
): Array<{ id: string; label: string; count: number }> {
  const porRaiz = new Map<string, { label: string; count: number }>();
  for (const o of opciones) {
    const raiz = resolverRaizAprobada(String(o.value));
    if (!raiz) continue;
    const existente = porRaiz.get(raiz) ?? { label: nombreRaizAprobada(raiz), count: 0 };
    existente.count += o.count;
    porRaiz.set(raiz, existente);
  }
  return [...porRaiz.entries()]
    .map(([id, v]) => ({ id, label: v.label, count: v.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));
}

/** Indica si un slug de categoría de la URL es una categoría histórica (debe conservar su semántica histórica, no interceptarse como raíz comercial). */
export function esCategoriaHistoricaUrl(slug: string | null): slug is string {
  return typeof slug === 'string' && esCategoriaHistorica(slug);
}

/** Resuelve la raíz comercial aprobada para un slug de categoría de la URL.
 * Devuelve la raíz si es una categoría histórica o una raíz aprobada; null si no corresponde a ninguna raíz comercial. */
export function raizParaUrl(slug: string): string | null {
  return resolverRaizAprobada(slug);
}

/**
 * Categorías que la web pública puede mostrar. Una raíz aprobada se ve si tiene fichas (cuentan las de sus categorías históricas).
 * Una subcategoría SÓLO se ve con al menos 3 productos comercialmente válidos (criterio único de elegibilidad, un anuncio cuenta
 * una vez) de al menos 2 vendedores distintos. El panel de administración sigue viendo todas.
 */
export { MINIMO_SUBCATEGORIA_VISIBLE };
export const MINIMO_VENDEDORES_VISIBLE = 2;

/** Productos válidos y vendedores distintos por categoría asignada. */
export function validosPorCategoria(categorias: Category[] = getCategories(), productos: Array<Record<string, any>> = obtenerProductos(), ahora?: Date): Map<string, { validos: number; vendedores: number }> {
  // La cabecera de cada página lo pide con las mismas fichas: se reutiliza durante un minuto. Con una fecha dada se calcula siempre.
  if (ahora) return contarValidos(categorias, productos, ahora);
  const ts = Date.now(), arbol = JSON.stringify(categorias);
  if (!(conteoMemo && ts >= conteoMemo.ts && ts - conteoMemo.ts < 60_000 && conteoMemo.arbol === arbol && mismasFichas(conteoMemo.productos, productos))) {
    conteoMemo = { productos, arbol, ts, conteo: contarValidos(categorias, productos, new Date(ts)) };
  }
  return conteoMemo.conteo;
}
let conteoMemo: { productos: readonly unknown[]; arbol: string; ts: number; conteo: Map<string, { validos: number; vendedores: number }> } | null = null;

function contarValidos(categorias: Category[], productos: Array<Record<string, any>>, ahora: Date): Map<string, { validos: number; vendedores: number }> {
  const resolver = makeCategoryResolver(categorias);
  const tiendas = tiendasConocidas();
  const acumulado = new Map<string, { anuncios: Set<string>; tiendas: Set<string> }>();
  for (const p of productos) {
    if (!evaluarElegibilidad(p, ahora).elegible) continue;
    const ids = [...resolver.idsOf(p as never), String(p.category_id ?? ''), String(p.subcategory_id ?? '')].filter(Boolean);
    const vendedor = vendedorDe(p, tiendas);
    for (const id of new Set(ids)) {
      const a = acumulado.get(id) ?? { anuncios: new Set<string>(), tiendas: new Set<string>() };
      a.anuncios.add(anuncioDe(p.sourceId) || String(p.id));
      if (vendedor) a.tiendas.add(vendedor);
      acumulado.set(id, a);
    }
  }
  return new Map([...acumulado].map(([id, a]) => [id, { validos: a.anuncios.size, vendedores: a.tiendas.size }]));
}

export interface SubcategoriaDeAdministracion {
  /** Raíz aprobada bajo la que se muestra. */
  raiz: string;
  id: string; slug: string; nombre: string; href: string;
  validos: number; vendedores: number;
  /** 3 productos comercialmente válidos de 2 vendedores. Si no, la web la muestra «En preparación». */
  disponible: boolean;
}

export const EN_PREPARACION = 'En preparación';

/**
 * Las MISMAS subcategorías que hay en administración (`categories.json`), en su mismo orden y con su mismo nombre. Se muestran todas;
 * la regla 3/2 sólo decide su estado comercial.
 */
export function subcategoriasDeAdministracion(categorias: Category[] = getCategories(), productos: Array<Record<string, any>> = obtenerProductos(), ahora?: Date): SubcategoriaDeAdministracion[] {
  const conteos = validosPorCategoria(categorias, productos, ahora);
  const out: SubcategoriaDeAdministracion[] = [];
  for (const cat of categorias) {
    if (!cat.parentId) continue;
    const raiz = resolverRaizComercial(cat.parentId);
    if (!raiz) continue;
    const n = conteos.get(cat.id) ?? conteos.get(cat.slug) ?? { validos: 0, vendedores: 0 };
    out.push({
      raiz, id: cat.id, slug: cat.slug, nombre: cat.name, href: `/?category=${encodeURIComponent(cat.slug)}#catalogo`,
      validos: n.validos, vendedores: n.vendedores,
      disponible: n.validos >= MINIMO_SUBCATEGORIA_VISIBLE && n.vendedores >= MINIMO_VENDEDORES_VISIBLE,
    });
  }
  return out;
}

export function categoriasVisibles(categorias: Category[] = getCategories(), productos: Array<Record<string, any>> = obtenerProductos(), minimoSub = MINIMO_SUBCATEGORIA_VISIBLE, ahora?: Date): Category[] {
  const resolver = makeCategoryResolver(categorias);
  const conFichas = new Set<string>();
  for (const p of productos) {
    for (const id of [...resolver.idsOf(p as never), String(p.category_id ?? ''), String(p.subcategory_id ?? '')].filter(Boolean)) {
      conFichas.add(id);
      const raiz = resolverRaizAprobada(id);
      if (raiz) conFichas.add(raiz);
    }
  }
  const validos = validosPorCategoria(categorias, productos, ahora);
  const cumple = (c: Category) => [c.id, c.slug].some((k) => (validos.get(k)?.validos ?? 0) >= minimoSub && (validos.get(k)?.vendedores ?? 0) >= MINIMO_VENDEDORES_VISIBLE);
  const visibles = categorias.filter((c) => (c.parentId ? cumple(c) : conFichas.has(c.id) || conFichas.has(c.slug)));
  const padres = new Set(visibles.map((c) => c.parentId).filter(Boolean));
  return categorias.filter((c) => visibles.includes(c) || padres.has(c.id));
}

/** Re-exporta las 7 raíces aprobadas para uso en componentes públicos. */
export { RAICES_APROBADAS };
