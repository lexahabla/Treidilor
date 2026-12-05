/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · AMAZON (vía oficial)
 * ==============================================================================
 * Dos cosas, sin scraping ni servicios de pago:
 *  1. ASIN descubiertos en las fuentes de la investigación (URL de amazon.es que
 *     devuelve el buscador): se convierten en registros JSON para el importador
 *     universal. Sin precio ni existencias no son publicables.
 *  2. Creators API oficial (credenciales ya configuradas): si Amazon admite la
 *     cuenta, aporta título, precio, disponibilidad, características, imágenes,
 *     enlace de afiliado y posición en ventas. Mientras responda
 *     `AssociateNotEligible` no se insiste más que una vez por ciclo.
 * Documentación: affiliate-program.amazon.com/creatorsapi/docs (leída 05/12/2026).
 * No imprime ni guarda credenciales ni tokens.
 * ==============================================================================
 */
import type { Fuente, Investigacion } from './investigacion';

const URL_TOKEN = 'https://api.amazon.co.uk/auth/o2/token'; // credenciales 3.2 (Europa)
const URL_BUSQUEDA = 'https://creatorsapi.amazon/catalog/v1/searchItems';
const TIENDA = 'www.amazon.es';
const RECURSOS = ['itemInfo.title', 'itemInfo.byLineInfo', 'itemInfo.features', 'images.primary.large', 'offersV2.listings.price', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.merchantInfo', 'browseNodeInfo.websiteSalesRank'];

export interface AsinDetectado { asin: string; titulo: string; url: string; fuente: string; fecha: string | null }

/** ASIN presentes en las URL de amazon.es que la investigación ya ha devuelto. */
export function asinsDeInvestigacion(inv: Investigacion): AsinDetectado[] {
  const out = new Map<string, AsinDetectado>();
  for (const c of Object.values(inv.consultas)) for (const f of c.fuentes as Fuente[]) {
    const m = f.url.match(/^https:\/\/(?:www\.)?amazon\.es\/(?:[^?#]*\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?#]|$)/);
    if (m && !out.has(m[1])) out.set(m[1], { asin: m[1], titulo: f.titulo.replace(/\s*[:|-]\s*Amazon\.es.*$/i, '').trim(), url: `https://www.amazon.es/dp/${m[1]}`, fuente: c.clave, fecha: c.consultadoEn });
  }
  return [...out.values()];
}

/** Registro para el importador JSON universal. Sólo lo observado: sin precio no se inventa ninguno. */
export const registroDeAsin = (a: AsinDetectado) => ({ platform: 'amazon', externalId: a.asin, title: a.titulo, url: a.url, availability: 'unknown', currency: 'EUR', capturedAt: a.fecha ?? undefined });

export type EstadoAmazon = 'ok' | 'sin_credenciales' | 'no_elegible' | 'error';
export interface ResultadoAmazon { estado: EstadoAmazon; mensaje: string; productos: Array<Record<string, unknown>> }

let token: { valor: string; caduca: number } | null = null;
export const olvidarToken = () => { token = null; };

type Any = Record<string, any>;

/** Producto canónico desde un resultado oficial. Un dato ausente queda ausente. */
export function productoDeItem(x: Any, ahora = new Date()): Record<string, unknown> | null {
  const asin = String(x?.asin ?? '');
  const titulo = String(x?.itemInfo?.title?.displayValue ?? '').trim();
  const enlace = String(x?.detailPageURL ?? '');
  if (!/^[A-Z0-9]{10}$/.test(asin) || !titulo || !/^https:\/\/www\.amazon\.es\//.test(enlace)) return null;
  const l = (x?.offersV2?.listings ?? []).find((y: Any) => y?.isBuyBoxWinner) ?? x?.offersV2?.listings?.[0];
  const precio = Number(l?.price?.money?.amount);
  const tipo = String(l?.availability?.type ?? 'UNKNOWN');
  const caracteristicas = (x?.itemInfo?.features?.displayValues ?? []).map(String).join(' ').slice(0, 1500);
  return {
    network: 'amazon', externalId: asin, title: titulo, affiliateUrl: enlace, directUrl: `https://www.amazon.es/dp/${asin}`, price: Number.isFinite(precio) && precio > 0 ? precio : 0,
    currency: String(l?.price?.money?.currency ?? 'EUR'), availability: tipo === 'IN_STOCK' || tipo === 'IN_STOCK_SCARCE' ? 'in_stock' : tipo === 'OUT_OF_STOCK' || tipo === 'UNAVAILABLE' ? 'out_of_stock' : 'unknown',
    condition: l?.condition?.value ?? null, brand: x?.itemInfo?.byLineInfo?.brand?.displayValue ?? undefined, description: caracteristicas || undefined,
    mainImage: x?.images?.primary?.large?.url ?? '', merchantName: l?.merchantInfo?.name ?? 'Amazon.es', mercado: 'ES', posicionVentas: x?.browseNodeInfo?.websiteSalesRank?.salesRank ?? null, syncedAt: ahora.toISOString(),
  };
}

export async function buscarAmazon(palabras: string, opts: { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv; ahora?: Date } = {}): Promise<ResultadoAmazon> {
  const env = opts.env ?? process.env;
  const [id, secreto, etiqueta] = ['AMAZON_ACCESS_KEY', 'AMAZON_SECRET_KEY', 'AMAZON_ASSOCIATE_TAG'].map((k) => String(env[k] ?? '').trim());
  if (!id.startsWith('amzn1.') || !secreto || !etiqueta) return { estado: 'sin_credenciales', mensaje: 'Faltan las credenciales de la Creators API o la etiqueta de afiliado.', productos: [] };
  const f = opts.fetchImpl ?? fetch;
  try {
    if (!token || token.caduca < Date.now() + 60_000) {
      const r = await f(URL_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: id, client_secret: secreto, scope: 'creatorsapi::default' }), signal: AbortSignal.timeout(20_000) });
      const j = (await r.json().catch(() => ({}))) as Any;
      if (!r.ok || !j.access_token) return { estado: 'error', mensaje: `Amazon no emitió el token (HTTP ${r.status}).`, productos: [] };
      token = { valor: String(j.access_token), caduca: Date.now() + Number(j.expires_in ?? 3600) * 1000 };
    }
    const r = await f(URL_BUSQUEDA, { method: 'POST', headers: { Authorization: `Bearer ${token.valor}`, 'Content-Type': 'application/json', 'x-marketplace': TIENDA }, body: JSON.stringify({ partnerTag: etiqueta, marketplace: TIENDA, keywords: palabras.slice(0, 100), itemCount: 10, resources: RECURSOS }), signal: AbortSignal.timeout(25_000) });
    const j = (await r.json().catch(() => ({}))) as Any;
    if (r.status === 403 && j.reason === 'AssociateNotEligible') return { estado: 'no_elegible', mensaje: 'La cuenta de afiliado no cumple todavía los requisitos de ventas de la Creators API (AssociateNotEligible).', productos: [] };
    if (!r.ok) return { estado: 'error', mensaje: `Creators API HTTP ${r.status}: ${String(j.reason ?? j.type ?? '').slice(0, 80)}`, productos: [] };
    const productos = ((j.searchResult?.items ?? []) as Any[]).map((x) => productoDeItem(x, opts.ahora)).filter(Boolean) as Array<Record<string, unknown>>;
    return { estado: 'ok', mensaje: `${productos.length} producto(s).`, productos };
  } catch (error) {
    return { estado: 'error', mensaje: `Amazon no respondió: ${String((error as Error).message).slice(0, 80)}`, productos: [] };
  }
}
