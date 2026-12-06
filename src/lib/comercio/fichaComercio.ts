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
  /** Descripción de la ficha: sólo se extrae para anunciantes con permiso de contenido. */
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
/** Precio tal como lo escriben las tiendas: «64.94», «64,94», «1.299,00». Lo que no se entiende con seguridad es null. */
export function precioNumero(v: unknown): number | null {
  const t = String(v ?? '').trim().replace(/\s|€|EUR/gi, '');
  if (!t) return null;
  const normal = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : /^\d+(,\d+)?$/.test(t) ? t.replace(',', '.') : /^\d+(\.\d+)?$/.test(t) ? t : null;
  if (normal === null) return null;
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}
const numero = (v: unknown): number | null => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
const texto = (v: unknown, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * JSON-LD de plantillas que se equivocan con una coma antes de `}` o `]`. Es lo ÚNICO que se repara (fuera de las cadenas de texto);
 * cualquier otro defecto deja el bloque ilegible y se ignora.
 */
export function leerJsonLd(bloque: string): unknown | null {
  try { return JSON.parse(bloque); } catch { /* se intenta la reparación mínima */ }
  let out = '', enCadena = false, escape = false;
  for (let i = 0; i < bloque.length; i++) {
    const ch = bloque[i];
    if (enCadena) { out += ch; if (escape) escape = false; else if (ch === '\\') escape = true; else if (ch === '"') enCadena = false; continue; }
    if (ch === '"') { enCadena = true; out += ch; continue; }
    if (ch === ',' && /^\s*[}\]]/.test(bloque.slice(i + 1))) continue;
    out += ch;
  }
  try { return JSON.parse(out); } catch { return null; }
}

const DISPONIBLE = /^(InStock|InStoreOnly|LimitedAvailability|OnlineOnly)$/, AGOTADO = /^(OutOfStock|SoldOut|Discontinued)$/;
const disponibilidadDe = (v: unknown): FichaComercio['disponibilidad'] => { const e = String(v ?? '').split('/').pop() ?? ''; return DISPONIBLE.test(e) ? 'in_stock' : AGOTADO.test(e) ? 'out_of_stock' : 'unknown'; };

/** Existencias en microdatos (`itemprop="availability"`), sólo si TODA la página dice lo mismo (una página con relacionados no es inequívoca). */
function disponibilidadEnMicrodatos(html: string): string | null {
  const valores = new Set([...html.matchAll(/<(?:meta|link)\b[^>]*\bitemprop=["']availability["'][^>]*>/gi)].map((m) => m[0].match(/\b(?:content|href)=["']([^"']+)/i)?.[1] ?? '').filter(Boolean));
  return valores.size === 1 ? [...valores][0] : null;
}

const gtinDe = (x: Any) => texto(x?.gtin13 ?? x?.gtin ?? x?.gtin14 ?? x?.gtin8, 20) || null;
const idDeVariante = (o: Any) => String(o?.url ?? o?.['@id'] ?? '').match(/[?&]variant=(\d+)/)?.[1] ?? '';

/** La oferta de la variante pedida: referencia y/o identificador deben coincidir, y sólo puede haber una. */
function ofertaDeVariante(ofertas: Any[], v: VarianteBuscada): Any | null {
  const ref = String(v.referencia ?? '').trim(), id = String(v.id ?? '').trim();
  const c = ofertas.filter((o) => (ref && String(o?.sku ?? '').trim() === ref) || (id && idDeVariante(o) === id));
  if (c.length !== 1) return null;
  const o = c[0];
  if (ref && o.sku && String(o.sku).trim() !== ref) return null;
  if (id && idDeVariante(o) && idDeVariante(o) !== id) return null;
  return o;
}

/**
 * Ficha de producto a partir del HTML. Una sola oferta inequívoca: un `Product` con oferta, o un `ProductGroup` cuyas variantes
 * traen la suya (se elige la pedida por referencia o por identificador de variante). Varios productos con oferta, ofertas agregadas
 * o variantes sin identificar → null: ante la duda no se lee. La descripción sólo se extrae si se pide (anunciante con permiso de contenido).
 */
export function interpretarFicha(html: string, url: string, ahora = new Date(), variante?: VarianteBuscada, conDescripcion = false): FichaComercio | null {
  const nodos: Any[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const j = leerJsonLd(m[1]);
    if (j) for (const r of lista(j)) for (const n of lista((r as Any)?.['@graph'] ?? r)) if (n && typeof n === 'object') nodos.push(n);
  }
  const esProducto = (n: Any) => lista(n['@type']).some((t) => t === 'Product' || t === 'ProductGroup');
  const candidatos = nodos.filter((n) => esProducto(n) && (lista(n.offers).length > 0 || lista(n.hasVariant).length > 0));
  if (candidatos.length !== 1) return null; // ninguna o varias fichas: la identidad no es inequívoca
  const p = candidatos[0];
  const resumen = p.aggregateRating ?? nodos.find((n) => n !== p && esProducto(n) && n.aggregateRating)?.aggregateRating;
  let ofertas = lista(p.offers);
  const esGrupo = !ofertas.length;
  if (esGrupo) ofertas = lista(p.hasVariant).map((v: Any) => { const of0 = lista(v.offers)[0] ?? {}; return { ...of0, sku: v.sku ?? of0.sku, gtin: gtinDe(v) ?? gtinDe(of0), name: v.name, url: of0.url ?? of0['@id'] ?? v['@id'], image: v.image }; });
  if (!ofertas.length || ofertas.some((x: Any) => x?.['@type'] === 'AggregateOffer')) return null;
  const varias = ofertas.length > 1;
  const o = varias ? (variante ? ofertaDeVariante(ofertas, variante) : null) : ofertas[0]; // varias ofertas: sólo la variante identificada
  if (!o) return null;
  const envios = lista(o.shippingDetails);
  const disponibilidad = disponibilidadDe(o.availability ?? disponibilidadEnMicrodatos(html));
  const imagenes = esGrupo ? new Set(ofertas.map((x: Any) => String(x.image ?? '')).filter(Boolean)).size : lista(p.image).length;
  return {
    url,
    nombre: [texto(p.name), varias || esGrupo ? texto(o.name, 80) : ''].filter(Boolean).filter((x, i, l) => l.indexOf(x) === i).join(' · '),
    // Con varias variantes el GTIN del producto es el de una cualquiera: no identifica la pedida.
    gtin: varias || esGrupo ? gtinDe(o) : gtinDe(p),
    sku: texto((varias ? o.sku : p.sku) ?? o.sku ?? p.sku, 60) || null,
    ...(varias ? { varianteConfirmada: true } : {}),
    marca: texto(p.brand?.name ?? p.brand, 80) || null,
    precio: precioNumero(o.price ?? o.lowPrice ?? o.priceSpecification?.price),
    moneda: texto(o.priceCurrency ?? o.priceSpecification?.priceCurrency, 3).toUpperCase() || null,
    disponibilidad,
    enviaA: envios.flatMap((e: Any) => lista(e?.shippingDestination).flatMap((d: Any) => lista(d?.addressCountry).map(String))),
    costeEnvio: numero(envios[0]?.shippingRate?.value),
    imagenes,
    valoracion: numero(resumen?.ratingValue),
    opiniones: numero(resumen?.reviewCount ?? resumen?.ratingCount),
    devolucionDias: numero(o.hasMerchantReturnPolicy?.merchantReturnDays),
    consultadoEn: ahora.toISOString(),
    ...(conDescripcion ? { descripcion: texto(String(p.description ?? '').replace(/<[^>]+>/g, ' '), 1500) } : {}),
  };
}

export async function leerFichaComercio(url: string, a: Anunciante, opts: { fetchImpl?: typeof fetch; ahora?: Date; variante?: VarianteBuscada; conDescripcion?: boolean } = {}): Promise<{ ficha: FichaComercio | null; error?: string }> {
  const limpia = urlDelComercio(url, a);
  if (!limpia) return { ficha: null, error: 'url_fuera_del_dominio_del_comercio' };
  try {
    const r = await (opts.fetchImpl ?? fetch)(a.parametrosFicha ? `${limpia}?${a.parametrosFicha}` : limpia, { headers: { 'user-agent': AGENTE, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (r.status === 404 || r.status === 410) return { ficha: null, error: 'ficha_retirada' };
    if (!r.ok) return { ficha: null, error: `http_${r.status}` };
    if (r.url && !urlDelComercio(r.url, a)) return { ficha: null, error: 'redirige_fuera_del_comercio' };
    const html = (await r.text()).slice(0, 2_000_000);
    const ficha = interpretarFicha(html, limpia, opts.ahora, opts.variante, opts.conDescripcion === true);
    return ficha ? { ficha } : { ficha: null, error: 'sin_datos_estructurados_inequivocos' };
  } catch (error) {
    return { ficha: null, error: `red:${texto((error as Error)?.message, 80)}` };
  }
}
