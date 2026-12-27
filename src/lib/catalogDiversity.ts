/**
 * ==============================================================================
 * TREIDILOR — CATALOG DIVERSITY & ALTERNATION ENGINE
 * ==============================================================================
 * Regla de Alternancia y Diversidad:
 * 1. Al renderizar la lista u ordenación, el sistema debe alternar los tipos de
 *    productos para no repetir nunca el mismo producto (o modelo idéntico) en la
 *    misma línea/fila (mínimo de distancia rowSize, ej: 4 columnas en grid).
 * 2. Si la variedad del catálogo lo permite, distribuye el contenido para
 *    evitar duplicidades dentro de una misma página (pageSize, ej: 40 en web, 50 en admin).
 * 3. Mantiene al máximo el orden de clasificación primario (Score, Ventas, Valoración).
 * ==============================================================================
 */

export interface DiversityOptions {
  /** Número de productos por fila/línea visible (por defecto 4 en rejilla desktop). */
  rowSize?: number;
  /** Número de productos por página (por defecto 40 en web, 50 en admin). */
  pageSize?: number;
}

/**
 * Obtiene una clave que identifica el modelo exacto del producto para detectar
 * duplicidades idénticas (mismo ASIN, mismo Item ID, mismo duplicate_group o título normalizado).
 */
export function getProductModelKey(product: any): string {
  if (!product) return '';
  if (product.duplicate_group) return `dg:${product.duplicate_group}`;
  if (product.sourceId) return `src:${String(product.sourceId).trim().toLowerCase()}`;
  if (product.asin) return `asin:${String(product.asin).trim().toLowerCase()}`;

  // Comprobar ASIN o Item ID en las URLs
  const urlHaystack = `${product.affiliateUrl || ''} ${product.buyNowUrl || ''}`;
  const asinMatch = urlHaystack.match(/\b(B[0-9A-Z]{9}|[0-9]{9}[0-9A-Z])\b/i);
  if (asinMatch) return `asin:${asinMatch[1].toUpperCase()}`;

  const aliMatch =
    urlHaystack.match(/\/(?:item|goods)\/(?:.*?\/)?(?:ae01|item)?(?:_)?(\d{6,20})\.html/i) ||
    urlHaystack.match(/[?&](?:itemId|productId|productIds)=(\d{6,20})/i);
  if (aliMatch) return `ali:${aliMatch[1]}`;

  // Clave de texto normalizada basada en los términos distintivos del título
  const rawTitle = String(product.title_short || product.title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  const stopWords = new Set([
    'de', 'la', 'el', 'en', 'con', 'para', 'y', 'a', 'o', 'un', 'una', 'unos', 'unas',
    'por', 'del', 'al', 'los', 'las', 'the', 'and', 'for', 'with', 'in', 'on', 'at', 'to'
  ]);
  const tokens = rawTitle
    .split(/\s+/)
    .filter((w) => w.length > 1 && !stopWords.has(w))
    .slice(0, 4)
    .join(' ');

  return tokens ? `tok:${tokens}` : `id:${String(product.id || '')}`;
}

/**
 * Obtiene el tipo o categoría del producto para la alternancia de tipos en la fila.
 */
export function getProductTypeKey(product: any): string {
  if (!product) return 'otros';
  const raw = String(
    product.subcategory_id ||
    product.productType ||
    product.category ||
    product.category_id ||
    'otros'
  )
    .trim()
    .toLowerCase();
  return raw || 'otros';
}

/**
 * Aplica la regla de alternancia y diversidad sobre un listado de productos
 * previamente ordenado según el criterio de preferencia.
 */
export function applyCatalogDiversity<T = any>(
  products: T[],
  options?: DiversityOptions
): T[] {
  if (!Array.isArray(products) || products.length <= 1) {
    return products ? [...products] : [];
  }

  const rowSize = Math.max(1, options?.rowSize ?? 4);
  const pageSize = Math.max(rowSize, options?.pageSize ?? 40);

  // Las claves se calculan una sola vez por producto: hacerlo en cada posición multiplicaba el coste por el tamaño del catálogo.
  const pool = products.map((item) => ({ item, modelo: getProductModelKey(item), tipo: getProductTypeKey(item) }));
  const quedanPorTipo = new Map<string, number>();
  for (const x of pool) quedanPorTipo.set(x.tipo, (quedanPorTipo.get(x.tipo) ?? 0) + 1);
  const result: Array<(typeof pool)[number]> = [];
  const currentPageModels = new Set<string>();

  while (pool.length > 0) {
    const nextIdx = result.length;
    // Al comenzar una nueva página, se limpia el conjunto de modelos vistos en la página
    if (nextIdx > 0 && nextIdx % pageSize === 0) currentPageModels.clear();

    const prev = result[nextIdx - 1] ?? null;
    // Modelos presentes en la misma línea/fila actual
    const recentRowModels = new Set<string>();
    for (let k = nextIdx - (nextIdx % rowSize); k < nextIdx; k++) recentRowModels.add(result[k].modelo);
    // Si todo lo que queda es del mismo tipo que el anterior, no se busca otro tipo.
    const hayOtroTipo = !prev || (quedanPorTipo.get(prev.tipo) ?? 0) < pool.length;

    /*
     * Un solo recorrido; gana el primer producto de la prioridad más alta que exista:
     *  0. fuera de la fila, sin repetir en la página y de tipo distinto al anterior
     *  1. fuera de la fila y sin repetir en la página
     *  2. fuera de la fila y de tipo distinto al anterior
     *  3. fuera de la fila (estricto: no repetir en la misma línea)
     *  4. distinto al inmediatamente anterior
     * Si no hay ninguno, el siguiente del orden recibido.
     */
    const mejor = [-1, -1, -1, -1, -1];
    const tope = hayOtroTipo ? 0 : 1;
    for (let i = 0; i < pool.length && mejor[tope] < 0; i++) {
      const { modelo, tipo } = pool[i];
      if (prev && modelo === prev.modelo) continue;
      if (mejor[4] < 0) mejor[4] = i;
      if (recentRowModels.has(modelo)) continue;
      if (mejor[3] < 0) mejor[3] = i;
      const otroTipo = !prev || tipo !== prev.tipo;
      if (otroTipo && mejor[2] < 0) mejor[2] = i;
      if (currentPageModels.has(modelo)) continue;
      if (mejor[1] < 0) mejor[1] = i;
      if (otroTipo) mejor[0] = i;
    }
    const [chosen] = pool.splice(mejor.find((i) => i >= 0) ?? 0, 1);
    quedanPorTipo.set(chosen.tipo, quedanPorTipo.get(chosen.tipo)! - 1);
    result.push(chosen);
    currentPageModels.add(chosen.modelo);
  }

  return result.map((x) => x.item);
}
