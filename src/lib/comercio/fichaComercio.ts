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
  /** Descripción que publica la propia ficha (sin marcado). */
  descripcion?: string;
  /** true = la ficha tiene varias variantes y se ha identificado la del feed por su referencia. */
  varianteConfirmada?: boolean;
}

export interface VarianteBuscada { referencia?: string; id?: string }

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

/** La oferta de la variante pedida: referencia y/o identificador deben coincidir, y sólo puede haber una. */
function ofertaDeVariante(ofertas: Any[], v: VarianteBuscada): Any | null {
  const ref = String(v.referencia ?? '').trim(), id = String(v.id ?? '').trim();
  const idDe = (o: Any) => String(o?.url ?? '').match(/[?&]variant=(\d+)/)?.[1] ?? '';
  const c = ofertas.filter((o) => (ref && String(o?.sku ?? '').trim() === ref) || (id && idDe(o) === id));
  if (c.length !== 1) return null;
  const o = c[0];
  if (ref && o.sku && String(o.sku).trim() !== ref) return null;
  if (id && idDe(o) && idDe(o) !== id) return null;
  return o;
}

export function interpretarFicha(html: string, url: string, ahora = new Date(), variante?: VarianteBuscada): FichaComercio | null {
  const productos: Any[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      for (const j of lista(JSON.parse(m[1]))) for (const n of lista(j?.['@graph'] ?? j)) if (lista(n?.['@type']).includes('Product')) productos.push(n);
    } catch { /* bloque ilegible: se ignora */ }
  }
  if (productos.length !== 1) return null; // ninguna o varias fichas: la identidad no es inequívoca
  const p = productos[0];
  const ofertas = lista(p.offers);
  if (!ofertas.length || ofertas.some((x: Any) => x?.['@type'] === 'AggregateOffer')) return null;
  const varias = ofertas.length > 1;
  const o = varias ? (variante ? ofertaDeVariante(ofertas, variante) : null) : ofertas[0]; // varias ofertas: sólo la variante identificada
  if (!o) return null;
  const estado = String(o.availability ?? '').split('/').pop() ?? '';
  const envios = lista(o.shippingDetails);
  return {
    url,
    nombre: [texto(p.name), varias ? texto(o.name, 80) : ''].filter(Boolean).join(' · '),
    // Con varias variantes el GTIN del producto es el de una cualquiera: no identifica la pedida.
    gtin: varias ? texto(o.gtin13 ?? o.gtin, 20) || null : texto(p.gtin13 ?? p.gtin ?? p.gtin14 ?? p.gtin8, 20) || null,
    sku: texto((varias ? o.sku : p.sku) ?? p.sku, 60) || null,
    ...(varias ? { varianteConfirmada: true } : {}),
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
    descripcion: texto(String(p.description ?? '').replace(/<[^>]+>/g, ' '), 1500),
  };
}

export async function leerFichaComercio(url: string, a: Anunciante, opts: { fetchImpl?: typeof fetch; ahora?: Date; variante?: VarianteBuscada } = {}): Promise<{ ficha: FichaComercio | null; error?: string }> {
  const limpia = urlDelComercio(url, a);
  if (!limpia) return { ficha: null, error: 'url_fuera_del_dominio_del_comercio' };
  try {
    const r = await (opts.fetchImpl ?? fetch)(a.parametrosFicha ? `${limpia}?${a.parametrosFicha}` : limpia, { headers: { 'user-agent': AGENTE, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (r.status === 404 || r.status === 410) return { ficha: null, error: 'ficha_retirada' };
    if (!r.ok) return { ficha: null, error: `http_${r.status}` };
    if (r.url && !urlDelComercio(r.url, a)) return { ficha: null, error: 'redirige_fuera_del_comercio' };
    const html = (await r.text()).slice(0, 2_000_000);
    const ficha = interpretarFicha(html, limpia, opts.ahora, opts.variante);
    return ficha ? { ficha } : { ficha: null, error: 'sin_datos_estructurados_inequivocos' };
  } catch (error) {
    return { ficha: null, error: `red:${texto((error as Error)?.message, 80)}` };
  }
}
