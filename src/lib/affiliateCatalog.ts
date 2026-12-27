/**
 * Lectura del catálogo unificado de afiliados (DATA_DIR/affiliate-catalog.json).
 *
 * El catálogo de afiliados vive en el volumen (no en git). Este módulo es la
 * única fuente de verdad para leerlo desde la lógica de negocio (el endpoint
 * /api/admin/catalog reutiliza readAffiliateCatalog()).
 */
import fs from 'node:fs';
import path from 'node:path';
import { dataFile } from './paths';
import { normalizeCatalogProducts } from './networks/connectors/base';
import { stampFirstSeen } from './aliCatalogMerge';
import { normalizeSourceId } from './offerIdentity';

const CATALOG_FILE = dataFile('affiliate-catalog.json');

export interface AffiliateCatalogSnapshot {
  syncedAt: string;
  products: any[];
}

export function readAffiliateCatalog(): AffiliateCatalogSnapshot | null {
  try {
    if (!fs.existsSync(CATALOG_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf-8')) as Partial<AffiliateCatalogSnapshot>;
    if (!parsed || !Array.isArray(parsed.products)) return null;
    const syncedAt = typeof parsed.syncedAt === 'string' ? parsed.syncedAt : '';
    return {
      syncedAt,
      // Lo que ya no se puede conservar (Amazon: 24 h) no llega a ningún consumidor y sale del disco en la siguiente escritura.
      products: normalizeCatalogProducts(parsed.products, syncedAt).filter((p) => !p.caducaEn || Date.parse(p.caducaEn) > Date.now()),
    };
  } catch {
    return null;
  }
}

/** Escritura atómica con copia `.bak`. Lanza si no puede. */
function escribir(snapshot: AffiliateCatalogSnapshot): void {
  fs.mkdirSync(path.dirname(CATALOG_FILE), { recursive: true });
  const tmp = `${CATALOG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snapshot), 'utf-8');
  if (fs.existsSync(CATALOG_FILE)) fs.copyFileSync(CATALOG_FILE, `${CATALOG_FILE}.bak`);
  fs.renameSync(tmp, CATALOG_FILE);
  cache = null;
}

/** Quita de la caché, de CUALQUIER red, los productos con estas claves `red:externalId` (sin claves, la vacía). Lanza si no puede escribir. */
export function quitarDelCatalogoAfiliados(claves?: Set<string>): { quitados: number; quedan: number } {
  const previo = readAffiliateCatalog();
  if (!previo) {
    if (fs.existsSync(CATALOG_FILE) && claves) throw new Error('La caché de afiliados existe pero no se puede leer: no se ha tocado.');
    return { quitados: 0, quedan: 0 };
  }
  const products = claves ? previo.products.filter((p) => !claves.has(claveCache(p))) : [];
  const quitados = previo.products.length - products.length;
  if (quitados) escribir({ syncedAt: claves ? previo.syncedAt : '', products });
  return { quitados, quedan: products.length };
}

export interface OpcionesFusion {
  ahora?: string;
  /** Claves `red:externalId` que nunca se retiran (publicados). */
  conservar?: Set<string>;
  /** Retira los no conservados sin sincronizar desde hace más de estos días. */
  retencionDias?: number;
  maximo?: number;
}

export interface ResultadoFusion { guardado: boolean; total: number; nuevos: number; actualizados: number; retirados: number; mensaje?: string; /** `red:externalId` de los que no estaban */ clavesNuevas?: string[] }

const claveCache = (p: { network?: unknown; externalId?: unknown }) => `${p.network}:${p.externalId}`;

/**
 * ÚNICA forma de añadir descubiertos a la caché: relee en el momento de escribir (sin `await` entre leer y escribir, así dos
 * sincronizaciones no se pisan) y escribe de forma atómica con copia `.bak`. Si la caché existe y no se puede leer, NO la sobrescribe.
 */
export function fusionarEnCatalogoAfiliados(productos: any[], opciones: OpcionesFusion = {}): ResultadoFusion {
  const ahora = opciones.ahora ?? new Date().toISOString();
  const previo = readAffiliateCatalog();
  if (!previo && fs.existsSync(CATALOG_FILE)) return { guardado: false, total: 0, nuevos: 0, actualizados: 0, retirados: 0, mensaje: 'La caché de afiliados existe pero no se puede leer: no se ha sobrescrito.' };
  const existentes = previo?.products ?? [];
  const mapa = new Map<string, any>(existentes.map((p) => [claveCache(p), p]));
  const recibidos = new Set<string>();
  let nuevos = 0;
  let actualizados = 0;
  const clavesNuevas: string[] = [];
  for (const p of productos) {
    if (!p || p.estimated === true || !p.externalId || !p.network || p.network === 'amazon') continue; // lo de Amazon caduca a las 24 h: vive en memoria (networks/amazon/contenido.ts)
    const k = claveCache(p);
    if (!recibidos.has(k)) { if (mapa.has(k)) actualizados += 1; else { nuevos += 1; clavesNuevas.push(k); } }
    recibidos.add(k);
    const anterior = mapa.get(k);
    const igual = anterior && anterior.price === p.price && anterior.currency === p.currency;
    mapa.set(k, igual && ((anterior.verificacion && !p.verificacion) || (anterior.comprobacion && !p.comprobacion))
      ? { ...p, ...(anterior.verificacion && !p.verificacion ? { verificacion: anterior.verificacion } : {}), ...(anterior.comprobacion && !p.comprobacion ? { comprobacion: anterior.comprobacion } : {}) } : p);
  }
  let lista = stampFirstSeen([...mapa.values()], existentes, previo?.syncedAt, ahora);
  const antes = lista.length;
  const retirable = (p: any) => !recibidos.has(claveCache(p)) && !opciones.conservar?.has(claveCache(p));
  if (opciones.retencionDias) {
    const limite = Date.parse(ahora) - opciones.retencionDias * 86_400_000;
    lista = lista.filter((p: any) => !retirable(p) || !(Date.parse(p.syncedAt ?? '') < limite));
  }
  if (opciones.maximo && lista.length > opciones.maximo) {
    const sobran = new Set(lista.filter(retirable).sort((a: any, b: any) => String(a.syncedAt ?? '').localeCompare(String(b.syncedAt ?? ''))).slice(0, lista.length - opciones.maximo).map(claveCache));
    lista = lista.filter((p: any) => !sobran.has(claveCache(p)));
  }
  try {
    escribir({ syncedAt: ahora, products: lista });
  } catch (error) {
    return { guardado: false, total: existentes.length, nuevos: 0, actualizados: 0, retirados: 0, mensaje: `No se pudo escribir la caché: ${(error as Error).message}` };
  }
  return { guardado: true, total: lista.length, nuevos, actualizados, retirados: antes - lista.length, clavesNuevas };
}

/** Días desde la última BÚSQUEDA con envío al mercado: pasado este plazo, renovar el precio por id ya no mantiene vivo el candidato. */
export const DIAS_EVIDENCIA_ENVIO = 30;
export interface RenovacionAnuncio { precio: number; moneda: string; precioOriginal?: number; descuento?: number; comision?: number; enlaceAfiliado: string; ventas?: number; sku?: string }

/**
 * Renueva por identificador anuncios que YA están en la caché (precio, enlace, comisión y fecha). No añade ni quita ninguno: el anuncio que
 * la red no devuelve se queda como estaba y caduca solo. Conserva la fecha de la última búsqueda (`encontradoEn`), que es la que acredita
 * el envío. Si el precio cambia, la verificación comercial deja de valer y se quita, igual que al volver a encontrarlo en una búsqueda.
 */
export function renovarEnCatalogoAfiliados(network: string, datos: ReadonlyMap<string, RenovacionAnuncio>, ahora = new Date()): { guardado: boolean; renovados: number; precioCambiado: number; mensaje?: string } {
  const previo = readAffiliateCatalog();
  if (!previo) return { guardado: false, renovados: 0, precioCambiado: 0, mensaje: 'No se puede leer la caché de afiliados.' };
  let renovados = 0, precioCambiado = 0;
  const products = previo.products.map((p: any) => {
    const d = String(p.network) === network ? datos.get(String(p.externalId)) : undefined;
    if (!d || !(d.precio > 0) || d.moneda !== p.currency || !d.enlaceAfiliado) return p;
    const encontradoEn = String(p.encontradoEn ?? p.syncedAt ?? '');
    if (!(ahora.getTime() - Date.parse(encontradoEn) <= DIAS_EVIDENCIA_ENVIO * 86_400_000)) return p;
    renovados += 1;
    const cambia = d.precio !== p.price;
    if (cambia) precioCambiado += 1;
    const { verificacion, comprobacion, ...resto } = p;
    return { ...resto, ...(cambia ? {} : { ...(verificacion ? { verificacion } : {}), ...(comprobacion ? { comprobacion } : {}) }),
      price: d.precio, originalPrice: d.precioOriginal && d.precioOriginal > d.precio ? d.precioOriginal : d.precio,
      discountPercentage: d.precioOriginal && d.precioOriginal > d.precio ? Math.round((1 - d.precio / d.precioOriginal) * 10_000) / 100 : 0,
      affiliateUrl: d.enlaceAfiliado, ...(d.comision !== undefined ? { commissionRate: d.comision, estimatedCommission: Math.round(d.precio * d.comision) / 100 } : {}),
      ...(d.ventas !== undefined ? { sales: d.ventas } : {}), ...(d.sku ? { skuCotizado: d.sku } : {}), encontradoEn, syncedAt: ahora.toISOString() };
  });
  if (!renovados) return { guardado: true, renovados, precioCambiado };
  try { escribir({ syncedAt: previo.syncedAt, products }); } catch (error) { return { guardado: false, renovados: 0, precioCambiado: 0, mensaje: `No se pudo escribir la caché: ${(error as Error).message}` }; }
  return { guardado: true, renovados, precioCambiado };
}

/**
 * Guarda (o quita, con `null`) la verificación comercial de UN anuncio de la caché. Relee en el momento de escribir y escribe de forma
 * atómica con copia `.bak`, como `fusionarEnCatalogoAfiliados`, que la conserva mientras el precio y la moneda no cambien.
 */
export function anotarVerificacionEnCatalogo(network: string, externalId: string, verificacion: Record<string, unknown> | null, campo: 'verificacion' | 'comprobacion' = 'verificacion'): { ok: boolean; mensaje: string } {
  const previo = readAffiliateCatalog();
  if (!previo) return { ok: false, mensaje: 'No se puede leer la caché de afiliados.' };
  const objetivo = normalizeSourceId(externalId);
  let encontrados = 0;
  const lista = previo.products.map((p: any) => {
    if (String(p.network) !== network || !objetivo || normalizeSourceId(String(p.externalId ?? '')) !== objetivo) return p;
    encontrados += 1;
    if (verificacion) return { ...p, [campo]: verificacion };
    const { [campo]: _quitada, ...resto } = p;
    return resto;
  });
  if (!encontrados) return { ok: false, mensaje: 'El anuncio ya no está en la caché de afiliados (la próxima ronda puede haberlo retirado).' };
  try {
    const tmp = `${CATALOG_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ syncedAt: previo.syncedAt, products: lista }), 'utf-8');
    fs.copyFileSync(CATALOG_FILE, `${CATALOG_FILE}.bak`);
    fs.renameSync(tmp, CATALOG_FILE);
  } catch (error) {
    return { ok: false, mensaje: `No se pudo escribir la caché: ${(error as Error).message}` };
  }
  cache = null;
  return { ok: true, mensaje: 'Guardado en la caché de afiliados.' };
}

// Caché en memoria del mapa externalId → description (el catálogo no cambia
// dentro de un reproceso; evita releer 1.3 MB en cada uno de los 69 productos).
let cache: Map<string, string> | null = null;
let cacheAt = 0;
const CACHE_TTL_MS = 60_000;

function buildCache(): Map<string, string> {
  const map = new Map<string, string>();
  const snap = readAffiliateCatalog();
  if (snap) {
    for (const p of snap.products) {
      const id = String(p.externalId || '').trim();
      const desc = String(p.description || '').trim();
      if (id && desc) {
        map.set(id, desc);
        if (p.network) map.set(`${String(p.network).trim().toLowerCase()}:${id}`, desc);
      }
    }
  }
  return map;
}

/**
 * Devuelve la descripción original del catálogo de afiliados para un producto,
 * a partir de su red (`network`) y su id externo (`externalId`/`sourceId`).
 */
export function findAffiliateDescription(network: string, externalId: string): string | undefined {
  const now = Date.now();
  if (!cache || now - cacheAt > CACHE_TTL_MS) {
    cache = buildCache();
    cacheAt = now;
  }
  const id = String(externalId || '').trim();
  if (!id) return undefined;
  const net = String(network || '').trim().toLowerCase();
  return (net && cache.get(`${net}:${id}`)) || cache.get(id);
}
