/**
 * TREIDILOR — EDITORIAL · DATOS ESTRUCTURADOS Y URLS
 * Article + BreadcrumbList (+ ItemList cuando hay productos). Nunca incluye precios, valoraciones, reseñas ni disponibilidad: solo lo que es
 * contenido editorial. Los productos aparecen como elementos de lista con su URL de ficha.
 */
import type { Articulo } from './tipos';
import type { ProductoResuelto } from './resolver';

export const urlArticulo = (slug: string) => `/guias/${encodeURIComponent(slug)}`;

export function datosEstructurados(a: Articulo, base: string, productos: ProductoResuelto[], imagen: string | null): unknown[] {
  const abs = (r: string) => (/^https?:\/\//i.test(r) ? r : base + r);
  const url = abs(urlArticulo(a.slug));
  const articulo: Record<string, unknown> = {
    '@context': 'https://schema.org', '@type': 'Article',
    headline: (a.seoTitulo || a.titulo).slice(0, 110), description: a.resumen,
    datePublished: a.publicadoEn ?? a.creadoEn, dateModified: a.actualizadoEn,
    mainEntityOfPage: url, inLanguage: 'es-ES',
    author: { '@type': 'Organization', name: 'Redacción Treidilor' },
    publisher: { '@type': 'Organization', name: 'Treidilor', url: base },
    ...(imagen ? { image: [abs(imagen)] } : {}),
  };
  const migas = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: base + '/' },
      { '@type': 'ListItem', position: 2, name: 'Guías', item: abs('/guias') },
      { '@type': 'ListItem', position: 3, name: a.titulo, item: url },
    ],
  };
  const vigentes = productos.filter((p) => p.vigente && p.ficha);
  const lista = vigentes.length ? [{
    '@context': 'https://schema.org', '@type': 'ItemList', name: a.titulo,
    itemListElement: vigentes.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.titulo, url: abs(p.ficha) })),
  }] : [];
  return [articulo, migas, ...lista];
}
