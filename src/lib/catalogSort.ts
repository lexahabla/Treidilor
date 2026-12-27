import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths';
import { estadoComercial } from './comercial/seleccion';

const SORT_FILE = path.join(DATA_DIR, 'catalog-sort.json');

export const ALLOWED_CATALOG_SORTS = [
  'precio_desc',
  'precio_asc',
  'valoracion',
  'ventas',
  'publicados',
  'score',
  'nombre',
  'categoria',
  'comercio',
  'descuento',
  'default',
  'ranking',
] as const;

export type CatalogSortOption = (typeof ALLOWED_CATALOG_SORTS)[number];

/**
 * Criterios de orden "exacto" (agrupación o tal cual se guardan) que deben librarse
 * del motor de Diversidad (`catalogDiversity.ts`). Aplicar diversidad encima de ellos
 * anularía el propio criterio elegido: p. ej. "Categoría" existe justamente para
 * agrupar, y la diversidad dispersa a propósito los consecutivos de la misma categoría.
 * Score/Ventas/Valoración/Descuento SÍ se diversifican (son rankings, no agrupaciones).
 *
 * Usada en `src/pages/index.astro` (tienda pública) y `src/pages/upayp1b4.astro`
 * (tabla de productos del panel). El `<script is:inline>` del panel no puede importar
 * este módulo: su copia local debe mantenerse en sync manualmente con esta lista.
 */
export const DIVERSITY_EXEMPT_SORTS: string[] = [
  'precio_desc',
  'precio_asc',
  'publicados',
  'nombre',
  'categoria',
  'comercio',
  'default',
  'ranking',
];

export function getGlobalCatalogSort(): CatalogSortOption {
  try {
    if (fs.existsSync(SORT_FILE)) {
      const content = fs.readFileSync(SORT_FILE, 'utf-8');
      const data = JSON.parse(content);
      if (data && typeof data.sort === 'string') {
        const trimmed = data.sort.trim().toLowerCase();
        if (ALLOWED_CATALOG_SORTS.includes(trimmed as CatalogSortOption)) {
          return trimmed as CatalogSortOption;
        }
      }
    }
  } catch {
    // Fallback silencioso
  }
  return 'ranking';
}

export function setGlobalCatalogSort(sort: string): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const trimmed = sort.trim().toLowerCase();
    const cleanSort = ALLOWED_CATALOG_SORTS.includes(trimmed as CatalogSortOption)
      ? trimmed
      : 'ranking';
    fs.writeFileSync(
      SORT_FILE,
      JSON.stringify({ sort: cleanSort, updatedAt: new Date().toISOString() }, null, 2),
      'utf-8'
    );
  } catch (err) {
    console.error('[catalogSort] Error al guardar ordenación global del catálogo:', err);
  }
}

// ─── Puntuaciones y cálculos para la ordenación pública ───────────────────────
export const scoreOfProduct = (p: any): number => {
  const convScore = Number(p.conversion_score);
  if (Number.isFinite(convScore) && convScore > 0) return convScore;
  const ratingScore = (p.rating ?? 0) / 5;
  const reviewScore = Math.min(Math.log10((p.reviewsCount ?? 0) + 1) / 4, 1);
  const discountScore =
    p.originalPrice && p.originalPrice > p.price
      ? (p.originalPrice - p.price) / p.originalPrice
      : 0;
  return (ratingScore * 0.6 + reviewScore * 0.3 + discountScore * 0.1) * 100;
};

export const salesOfProduct = (p: any): number => {
  const s30 = Number(p.sales30d);
  if (Number.isFinite(s30) && s30 > 0) return s30;
  const pop = Number(p.popularity);
  if (Number.isFinite(pop) && pop > 0) return pop;
  if (p.extra && typeof p.extra === 'object') {
    const rawSales = (p.extra as Record<string, unknown>)['Ventas (30 días)'];
    const numSales = Number(rawSales);
    if (Number.isFinite(numSales) && numSales > 0) return numSales;
  }
  return Number(p.reviewsCount ?? 0);
};

export const ratingOfProduct = (p: any): number => {
  const r = Number(p.rating ?? 0);
  const rc = Number(p.reviewsCount ?? 0);
  return r * 100000 + rc;
};

/** Sin importe publicado u oculto: al final, nunca como «el más barato». */
const precioAsc = (p: any): number => (p.precioOculto !== true && Number(p.price) > 0 ? Number(p.price) : Number.MAX_SAFE_INTEGER);

export const discountPctOfProduct = (p: any): number => {
  const orig = Number(p.originalPrice) || 0;
  const curr = Number(p.price) || 0;
  if (orig <= 0 || curr <= 0 || orig <= curr) return 0;
  return Math.round(((orig - curr) / orig) * 100);
};

/**
 * Criterios basados en puntuación: una ficha sin valoración ni importe publicables (Amazon) no puntúa. En vez de caer al final (o de
 * encabezar un empate por su id) se INTERCALA en proporción a su número, a partir de `desde`: posición neutra que no depende de ningún
 * dato guardado. Entre ellas manda el orden estable del id. Sin fichas así, la lista sale tal cual.
 */
function intercalarSinDatos<T>(ordenados: T[], desde = 0): T[] {
  const sinDatos = ordenados.filter((p: any) => p?.precioOculto === true).sort((a: any, b: any) => (String(a.id) < String(b.id) ? -1 : 1));
  if (!sinDatos.length) return ordenados;
  const conDatos = ordenados.filter((p: any) => p?.precioOculto !== true);
  const out = conDatos.slice(0, desde);
  const resto = conDatos.slice(desde);
  const total = resto.length + sinDatos.length;
  let r = 0; let s = 0;
  for (let n = 0; n < total; n++) out.push(s < sinDatos.length && (r >= resto.length || (n + 1) * sinDatos.length >= (s + 0.5) * total) ? sinDatos[s++] : resto[r++]);
  return out;
}

/**
 * Ordena una lista de productos según cualquiera de los 11 criterios soportados
 */
export function sortCatalogProducts<T = any>(products: T[], sortKey: string): T[] {
  const list = [...products];
  const normalized =
    sortKey === 'precio-desc'
      ? 'precio_desc'
      : sortKey === 'precio-asc'
        ? 'precio_asc'
        : sortKey;

  switch (normalized) {
    case 'precio_desc':
      return list.sort((a: any, b: any) => (b.precioOculto === true ? 0 : Number(b.price) || 0) - (a.precioOculto === true ? 0 : Number(a.price) || 0));

    case 'precio_asc':
      return list.sort((a: any, b: any) => precioAsc(a) - precioAsc(b));

    case 'valoracion':
      return list.sort((a: any, b: any) => ratingOfProduct(b) - ratingOfProduct(a));

    case 'ventas':
      return list.sort((a: any, b: any) => salesOfProduct(b) - salesOfProduct(a));

    case 'publicados': {
      const isPub = (p: any) =>
        p.ia_status === 'completed' &&
        p.link_status === 'active' &&
        Boolean(p.category_id || p.category)
          ? 1
          : Boolean(p.category_id || p.category)
            ? 0.5
            : 0;
      return intercalarSinDatos(list.sort(
        (a: any, b: any) => isPub(b) - isPub(a) || scoreOfProduct(b) - scoreOfProduct(a)
      ));
    }

    case 'ranking': {
      // Criterio comercial único + demanda real: los elegibles primero, en el orden estable del ranking; después el resto por puntuación.
      let pos = new Map<string, number>();
      try { pos = estadoComercial().posicion; } catch { /* sin ranking: orden por puntuación */ }
      const posOf = (p: any) => pos.get(String(p.id)) ?? Number.MAX_SAFE_INTEGER;
      const ordenados = list.sort((a: any, b: any) => posOf(a) - posOf(b) || scoreOfProduct(b) - scoreOfProduct(a) || (String(a.id) < String(b.id) ? -1 : 1));
      return intercalarSinDatos(ordenados, ordenados.filter((p: any) => pos.has(String(p.id)) && p.precioOculto !== true).length);
    }

    case 'score':
      return intercalarSinDatos(list.sort((a: any, b: any) => scoreOfProduct(b) - scoreOfProduct(a)));

    case 'nombre':
      return list.sort((a: any, b: any) =>
        String(a.title || '').localeCompare(String(b.title || ''), 'es')
      );

    case 'categoria':
      return list.sort((a: any, b: any) =>
        String(a.category || '').localeCompare(String(b.category || ''), 'es')
      );

    case 'comercio':
      return list.sort((a: any, b: any) =>
        String(a.merchant || a.network_label || '').localeCompare(
          String(b.merchant || b.network_label || ''),
          'es'
        )
      );

    case 'descuento':
      return list.sort(
        (a: any, b: any) => discountPctOfProduct(b) - discountPctOfProduct(a)
      );

    case 'default':
      return list;

    default:
      return intercalarSinDatos(list.sort((a: any, b: any) => scoreOfProduct(b) - scoreOfProduct(a)));
  }
}
