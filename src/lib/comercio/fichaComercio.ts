/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · FICHA PÚBLICA DEL COMERCIO
 * ==============================================================================
 * Revalida precio, existencias, identidad y envío leyendo los datos
 * estructurados (schema.org/Product) de la ficha del propio comercio.
 * Sólo https y sólo el dominio declarado del anunciante (también tras
 * redirecciones). Nunca se visita un enlace de afiliado. No completa nada que la
 * ficha no declare.
 * ==============================================================================
 */
import type { Anunciante } from './anunciantes';

export interface FichaComercio {
  url: string;
  nombre: string;
  gtin: string | null;
  sku: string | null;
  marca: string | null;
  precio: number | null;
  moneda: string | null;
  disponibilidad: 'in_stock' | 'out_of_stock' | 'unknown';
  enviaA: string[];
  costeEnvio: number | null;
  imagenes: number;
  valoracion: number | null;
  opiniones: number | null;
  devolucionDias: number | null;
  consultadoEn: string;
}

export const AGENTE = 'TreidilorBot/1.0 (+https://treidilor.com)';
type Any = Record<string, any>;

export function urlDelComercio(url: string, a: Anunciante): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (u.protocol !== 'https:' || host !== a.dominio || u.username || u.password || u.port) return null;
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
}

const lista = (v: unknown): any[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const numero = (v: unknown): number | null => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
const texto = (v: unknown, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function interpretarFicha(html: string, url: string, ahora = new Date()): FichaComercio | null {
  const productos: Any[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      for (const j of lista(JSON.parse(m[1]))) for (const n of lista(j?.['@graph'] ?? j)) if (lista(n?.['@type']).includes('Product')) productos.push(n);
    } catch { /* bloque ilegible: se ignora */ }
  }
  if (productos.length !== 1) return null; // ninguna o varias fichas: la identidad no es inequívoca
  const p = productos[0];
  const ofertas = lista(p.offers);
  if (ofertas.length !== 1 || ofertas[0]?.['@type'] === 'AggregateOffer') return null; // varias ofertas = variantes: no se elige una
  const o = ofertas[0];
  const estado = String(o.availability ?? '').split('/').pop() ?? '';
  const envios = lista(o.shippingDetails);
  return {
    url,
    nombre: texto(p.name),
    gtin: texto(p.gtin13 ?? p.gtin ?? p.gtin14 ?? p.gtin8, 20) || null,
    sku: texto(p.sku, 60) || null,
    marca: texto(p.brand?.name ?? p.brand, 80) || null,
    precio: numero(o.price),
    moneda: texto(o.priceCurrency, 3).toUpperCase() || null,
    disponibilidad: estado === 'InStock' ? 'in_stock' : estado === 'OutOfStock' || estado === 'SoldOut' ? 'out_of_stock' : 'unknown',
    enviaA: envios.flatMap((e: Any) => lista(e?.shippingDestination).flatMap((d: Any) => lista(d?.addressCountry).map(String))),
    costeEnvio: numero(envios[0]?.shippingRate?.value),
    imagenes: lista(p.image).length,
    valoracion: numero(p.aggregateRating?.ratingValue),
    opiniones: numero(p.aggregateRating?.reviewCount ?? p.aggregateRating?.ratingCount),
    devolucionDias: numero(o.hasMerchantReturnPolicy?.merchantReturnDays),
    consultadoEn: ahora.toISOString(),
  };
}

export async function leerFichaComercio(url: string, a: Anunciante, opts: { fetchImpl?: typeof fetch; ahora?: Date } = {}): Promise<{ ficha: FichaComercio | null; error?: string }> {
  const limpia = urlDelComercio(url, a);
  if (!limpia) return { ficha: null, error: 'url_fuera_del_dominio_del_comercio' };
  try {
    const r = await (opts.fetchImpl ?? fetch)(limpia, { headers: { 'user-agent': AGENTE, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (r.status === 404 || r.status === 410) return { ficha: null, error: 'ficha_retirada' };
    if (!r.ok) return { ficha: null, error: `http_${r.status}` };
    if (r.url && !urlDelComercio(r.url, a)) return { ficha: null, error: 'redirige_fuera_del_comercio' };
    const html = (await r.text()).slice(0, 2_000_000);
    const ficha = interpretarFicha(html, limpia, opts.ahora);
    return ficha ? { ficha } : { ficha: null, error: 'sin_datos_estructurados_inequivocos' };
  } catch (error) {
    return { ficha: null, error: `red:${texto((error as Error)?.message, 80)}` };
  }
}
