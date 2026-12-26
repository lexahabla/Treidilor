/**
 * TREIDILOR — eBay Refresh 01 · cliente de la Browse API oficial (getItem) con permiso OAuth reutilizado.
 *
 * Sólo lee. Usa las credenciales ya guardadas en el panel de Redes; nunca las escribe ni las incluye en errores o registros. El permiso de
 * aplicación se guarda en memoria hasta 5 minutos antes de caducar y se pide UNA vez aunque haya varias lecturas a la vez; ante un 401 se
 * renueva una sola vez. No reintenta por su cuenta: clasifica el fallo y el motor (`vigilancia.ts`) decide.
 */
import { createHash } from 'node:crypto';
import { getMergedCredentialValues } from '../networks/credentials';
import { cabecerasEbay } from '../networks/connectors/ebay';
import { MERCADO_POR_DEFECTO, mercadoEbay } from '../networks/mercados';

const URL_PERMISO = 'https://api.ebay.com/identity/v1/oauth2/token';
const URL_ANUNCIO = 'https://api.ebay.com/buy/browse/v1/item/';
const URL_ANUNCIO_ANTIGUO = `${URL_ANUNCIO}get_item_by_legacy_id?legacy_item_id=`;
const URL_CUOTA = 'https://api.ebay.com/developer/analytics/v1_beta/rate_limit/?api_context=buy&api_name=browse';
const ESPERA_MS = 15_000;

export type TipoFallo = 'no_encontrado' | 'credenciales' | 'cuota' | 'temporal' | 'respuesta_invalida';
export class FalloEbay extends Error {
  constructor(readonly tipo: TipoFallo, mensaje: string, readonly http: number | null = null, readonly esperarMs: number | null = null) { super(mensaje); this.name = 'FalloEbay'; }
}

export interface Lectura {
  itemId: string;
  titulo: string;
  precio: number;
  moneda: string;
  /** eBay convirtió el importe desde otra moneda: no es el precio del anuncio. */
  convertido: boolean;
  /** Precio anterior que declara el propio anuncio (null = no declara ninguno). */
  precioAnterior: number | null;
  /** null = eBay no lo indica (NO es «agotado»). */
  disponible: boolean | null;
  envio: number | null;
  vendedor: string | null;
  estado: string | null;
  grupo: string | null;
  fin: string | null;
}

export type Buscar = typeof fetch;
let permiso: { valor: string; caduca: number; huella: string } | null = null;
let pidiendo: Promise<string> | null = null;
/** Sólo pruebas: olvida el permiso guardado. */
export const olvidarPermiso = (): void => { permiso = null; pidiendo = null; };

async function pedir(url: string, init: RequestInit, buscar: Buscar): Promise<Response> {
  try { return await buscar(url, { ...init, signal: AbortSignal.timeout(ESPERA_MS) }); }
  catch (e) { throw new FalloEbay('temporal', (e as Error)?.name === 'TimeoutError' ? 'eBay no respondió a tiempo' : 'Sin conexión con eBay'); }
}

const segundos = (r: Response): number | null => {
  const v = r.headers.get('retry-after'); if (!v) return null;
  const n = Number(v); const ms = Number.isFinite(n) ? n * 1000 : Date.parse(v) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 24 * 3_600_000) : null;
};

/** Permiso de aplicación (client credentials). `anotar` cuenta la petición en el registro de consumo. */
export async function permisoEbay(buscar: Buscar = fetch, ahora = Date.now(), anotar: () => void = () => {}): Promise<string> {
  const c = getMergedCredentialValues('ebay');
  if (!c.clientId || !c.clientSecret) throw new FalloEbay('credenciales', 'Faltan las credenciales de eBay');
  const huella = createHash('sha256').update(`${c.clientId}:${c.clientSecret}`).digest('hex');
  if (permiso && permiso.huella === huella && permiso.caduca > ahora) return permiso.valor;
  pidiendo ??= (async () => {
    anotar();
    const r = await pedir(URL_PERMISO, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope' }, buscar);
    if (r.status === 429) throw new FalloEbay('cuota', 'eBay limita las peticiones de permiso (HTTP 429)', 429, segundos(r));
    if (r.status >= 500) throw new FalloEbay('temporal', `eBay no concede el permiso ahora (HTTP ${r.status})`, r.status);
    if (!r.ok) throw new FalloEbay('credenciales', `eBay rechazó las credenciales (HTTP ${r.status})`, r.status);
    const d = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
    if (!d.access_token) throw new FalloEbay('respuesta_invalida', 'eBay no devolvió el permiso');
    permiso = { valor: d.access_token, huella, caduca: ahora + Math.max(60, Number(d.expires_in ?? 7200) - 300) * 1000 };
    return d.access_token;
  })().finally(() => { pidiendo = null; });
  return pidiendo;
}

async function conPermiso(url: string, cabeceras: (t: string) => Record<string, string>, buscar: Buscar, anotar: () => void): Promise<Response> {
  for (let intento = 0; ; intento++) {
    const t = await permisoEbay(buscar, Date.now(), anotar);
    anotar();
    const r = await pedir(url, { headers: cabeceras(t) }, buscar);
    if (r.status !== 401 || intento) return r;
    if (permiso?.valor === t) permiso = null; // caducado o revocado: se renueva una vez
  }
}

const num = (v: unknown): number | null => { const n = Number(String(v ?? '').replace(',', '.')); return v !== undefined && v !== null && v !== '' && Number.isFinite(n) ? n : null; };

/** Interpreta la respuesta de getItem. Exportada para pruebas. */
export function interpretar(d: Record<string, any>): Lectura {
  const precio = num(d?.price?.value);
  if (!d?.itemId || precio === null || precio <= 0 || !d.price?.currency) throw new FalloEbay('respuesta_invalida', 'La respuesta de eBay no trae un precio válido');
  const estados = (Array.isArray(d.estimatedAvailabilities) ? d.estimatedAvailabilities : []).map((a: any) => a?.estimatedAvailabilityStatus).filter(Boolean);
  const anterior = num(d.marketingPrice?.originalPrice?.value);
  const envios = (Array.isArray(d.shippingOptions) ? d.shippingOptions : []).filter((s: any) => (s?.shippingCost?.currency ?? 'EUR') === 'EUR').map((s: any) => num(s?.shippingCost?.value)).filter((n: number | null): n is number => n !== null && n >= 0);
  return {
    itemId: String(d.itemId), titulo: String(d.title ?? ''), precio, moneda: String(d.price.currency).toUpperCase(), convertido: Boolean(d.price.convertedFromCurrency),
    precioAnterior: anterior !== null && anterior > precio ? anterior : null,
    disponible: estados.some((s: string) => s === 'IN_STOCK' || s === 'LIMITED_STOCK') ? true : estados.includes('OUT_OF_STOCK') ? false : null,
    envio: envios.length ? Math.min(...envios) : null, vendedor: d.seller?.username ? String(d.seller.username) : null, estado: d.condition ? String(d.condition) : null,
    grupo: d.primaryItemGroup?.itemGroupId ? String(d.primaryItemGroup.itemGroupId) : null, fin: d.itemEndDate ? String(d.itemEndDate) : null,
  };
}

/** Lee UN anuncio (`v1|…|…` o identificador antiguo). Lanza `FalloEbay` ya clasificado. */
export async function leerAnuncio(id: string, buscar: Buscar = fetch, anotar: () => void = () => {}): Promise<Lectura> {
  const url = /^v1\|\d+\|\d+$/.test(id) ? URL_ANUNCIO + encodeURIComponent(id) : URL_ANUNCIO_ANTIGUO + encodeURIComponent(id);
  const r = await conPermiso(url, (t) => cabecerasEbay(t, mercadoEbay(MERCADO_POR_DEFECTO)!), buscar, anotar);
  if (r.ok) { const d = await r.json().catch(() => null); if (!d) throw new FalloEbay('respuesta_invalida', 'eBay devolvió una respuesta ilegible'); return interpretar(d); }
  const cuerpo = (await r.json().catch(() => ({}))) as { errors?: Array<{ errorId?: number }> };
  const codigo = cuerpo.errors?.[0]?.errorId ?? null;
  // Sólo se da por retirado si eBay lo dice de ese anuncio (11001). Un 404 sin ese código puede ser un fallo de la ruta.
  if (r.status === 404 && codigo === 11001) throw new FalloEbay('no_encontrado', 'eBay no encuentra el anuncio', 404);
  if (r.status === 401 || r.status === 403) throw new FalloEbay('credenciales', `eBay no autoriza la consulta (HTTP ${r.status})`, r.status);
  if (r.status === 429) throw new FalloEbay('cuota', 'eBay limita las consultas (HTTP 429)', 429, segundos(r));
  if (r.status >= 500) throw new FalloEbay('temporal', `eBay no está disponible (HTTP ${r.status})`, r.status);
  throw new FalloEbay('respuesta_invalida', `eBay respondió HTTP ${r.status}${codigo ? ` (error ${codigo})` : ''}`, r.status);
}

/** Cuota real de Browse API según eBay; null si no se puede consultar. No descuenta de esa cuota. */
export async function cuotaEbay(buscar: Buscar = fetch): Promise<{ limite: number; quedan: number; renueva: string } | null> {
  try {
    const r = await conPermiso(URL_CUOTA, (t) => ({ Authorization: `Bearer ${t}` }), buscar, () => {});
    if (!r.ok) return null;
    const d = (await r.json()) as { rateLimits?: Array<{ resources?: Array<{ name?: string; rates?: Array<{ limit?: number; remaining?: number; reset?: string }> }> }> };
    const x = d.rateLimits?.flatMap((a) => a.resources ?? []).find((a) => a.name === 'buy.browse')?.rates?.[0];
    return x && Number.isFinite(x.limit) && Number.isFinite(x.remaining) ? { limite: x.limit!, quedan: x.remaining!, renueva: String(x.reset ?? '') } : null;
  } catch { return null; } // si es por credenciales, lo dirá la primera lectura, que sí pausa y avisa
}
