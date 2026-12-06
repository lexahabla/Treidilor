/**
 * ==============================================================================
 * TREIDILOR — PORTADA DINÁMICA: relleno por ranking, deduplicado e historias por categoría (funciones puras)
 * ==============================================================================
 * Trabajan sobre la instantánea `ReferenceSources` (la misma que usa el editor) y el criterio comercial único (`ProductInfo.elegible`).
 * Nunca se muestra un producto no elegible para «llegar» al objetivo: si no hay suficientes, la portada muestra los que hay.
 * ==============================================================================
 */
import type { ProductInfo, ReferenceSources } from '../homeLayout/sources';
import type { AjustesComerciales } from './ajustes';

/** Raíz de categoría de un producto (la propia categoría si ya es raíz) o null si no se puede determinar. */
export function raizDe(p: ProductInfo, src: Pick<ReferenceSources, 'categories'>): string | null {
  const id = p.subcategoryId ?? p.categoryId;
  if (!id) return null;
  const c = src.categories.get(id);
  if (!c) return null;
  return c.parentId && src.categories.has(c.parentId) ? c.parentId : c.id;
}

/** Ids elegibles aún no usados, en orden de ranking, hasta `cuantos`. */
export function completarConRanking(src: ReferenceSources, yaMostrados: ReadonlySet<string>, cuantos: number): string[] {
  const out: string[] = [];
  if (!src.ranking || cuantos <= 0) return out;
  const orden = [...src.ranking.entries()].sort((a, b) => a[1] - b[1]);
  for (const [id] of orden) {
    const p = src.products.get(id);
    if (!p || !p.title || p.price === null || p.elegible === false || src.retiredIds.has(id) || yaMostrados.has(id)) continue;
    out.push(id);
    if (out.length >= cuantos) break;
  }
  return out;
}

export interface HistoriaDinamica { id: string; name: string; categoriaId: string; productos: string[]; total: number }

/** Una historia por raíz de categoría con al menos `minimoHistoria` productos elegibles; las mejores del ranking primero. */
export function historiasPorCategoria(src: ReferenceSources, ajustes: Pick<AjustesComerciales, 'minimoHistoria' | 'maxHistorias'>, excluirCategorias: ReadonlySet<string> = new Set()): HistoriaDinamica[] {
  if (!src.ranking?.size || ajustes.maxHistorias <= 0) return [];
  const porRaiz = new Map<string, string[]>();
  const orden = [...src.ranking.entries()].sort((a, b) => a[1] - b[1]);
  for (const [id] of orden) {
    const p = src.products.get(id);
    if (!p || p.elegible === false || !p.title || p.price === null || !p.image || src.retiredIds.has(id)) continue;
    const r = raizDe(p, src);
    if (!r) continue;
    (porRaiz.get(r) ?? porRaiz.set(r, []).get(r)!).push(id);
  }
  const out: HistoriaDinamica[] = [];
  for (const [raiz, ids] of [...porRaiz.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))) {
    if (ids.length < ajustes.minimoHistoria || excluirCategorias.has(raiz)) continue;
    const cat = src.categories.get(raiz);
    if (!cat) continue;
    out.push({ id: `auto-${raiz}`.slice(0, 80), name: cat.name, categoriaId: raiz, productos: ids.slice(0, 4), total: ids.length });
    if (out.length >= ajustes.maxHistorias) break;
  }
  return out;
}
