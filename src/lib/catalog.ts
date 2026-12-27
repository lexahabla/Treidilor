/**
 * ==============================================================================
 * TREIDILOR — CATALOG LOADER
 * ==============================================================================
 *
 * Loads products from:
 *   1. src/data/products.json  (dynamic, API-sourced or admin-managed)
 *   2. src/data/products.ts    (static, curated editorial entries)
 *
 * All products are validated against the Zod schema at load time.
 * Invalid entries are logged and skipped (graceful degradation).
 * ==============================================================================
 */

import fs from 'node:fs';
import { products as staticProducts, type Product } from '../data/products';
import { validateProducts, validateSingleProduct } from './validateProducts';
import { dataFile } from './paths';
import { readJsonArrayFile } from './jsonStore';
import { readDeletedIds, DELETED_FILE_PATH } from './deletedProducts';
import { withResolvedBrand } from './brandResolve';
import { sinRolesDePrecio, vistaPublica } from './amazonVistaPublica';
import { conCaducidadEbay } from './ebay/caducidad';
import { dudaDe, vistaEnDuda } from './comercio/ofertaEnDuda';

const DATA_FILE_PATH = dataFile('products.json');

/**
 * Caché en memoria del catálogo normalizado, invalidada por la fecha de
 * modificación de `products.json` + `deleted-product-ids.json`.
 *
 * `getCatalogProducts()` se llama decenas de veces por petición (home, ficha,
 * búsqueda, marketing insights, y sobre todo el dashboard de Tráfico y Ventas,
 * que la invoca una vez por cada producto de su "top 5/10" y por cada mes en
 * curso). Sin caché, cada llamada releía products.json del disco Y
 * revalidaba con Zod TODO el catálogo desde cero — con un catálogo grande
 * esto bloqueaba el event loop de Node varios segundos y hacía que ese
 * dashboard (y el resto del sitio, por ser un único proceso) tardara mucho
 * en cargar o pareciera "caído". Al no cambiar los ficheros entre peticiones
 * normales, se reutiliza el resultado tal cual (misma salida, cero coste).
 */
let catalogCache: { products: Product[]; internos: Product[]; key: string; duplicados?: Map<string, Product> } | null = null;

/**
 * Duplicados históricos (clase 1, misma publicación importada varias veces): la ficha secundaria lleva
 * `extra.duplicadoDe = <id de la canónica>`. Si la canónica existe y NO es a su vez secundaria (sin cadenas), la
 * secundaria se oculta de listados, sitemap y alternativas, y su URL responde 301 a la canónica
 * (`canonicaDeDuplicado`). Si la marca apunta a algo inexistente o encadenado, se ignora y la ficha sigue visible.
 * No borra nada: quitar la marca restaura la ficha.
 */
function separarDuplicados(products: Product[]): { visibles: Product[]; duplicados: Map<string, Product> } {
  const porId = new Map(products.map((p) => [p.id, p] as const));
  const marca = (p: Product): string => {
    const v = (p.extra as Record<string, unknown> | undefined)?.duplicadoDe;
    return typeof v === 'string' ? v.trim() : '';
  };
  const duplicados = new Map<string, Product>();
  for (const p of products) {
    const destino = marca(p);
    if (!destino || destino === p.id) continue;
    const canonica = porId.get(destino);
    if (!canonica || marca(canonica)) continue;
    duplicados.set(p.id.toLowerCase(), canonica);
    if (p.slug && p.slug.trim()) duplicados.set(p.slug.trim().toLowerCase(), canonica);
  }
  if (!duplicados.size) return { visibles: products, duplicados };
  return { visibles: products.filter((p) => !duplicados.has(p.id.toLowerCase())), duplicados };
}

function statMtime(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

/** Nested objects that must be merged field-by-field instead of replaced. */
const NESTED_KEYS = [
  'pricing',
  'conversionHooks',
  'investigation',
  'affiliate',
  'alternatives',
] as const;

/** A value is "unset" when it would degrade the curated data. */
function isUnset(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

/**
 * Merges a live (products.json) product over a curated (products.ts) one.
 * JSON wins for live fields (price, availability, pros/cons), but curated
 * structured fields such as satisfactionScore, brand and productType survive
 * when the JSON entry does not define them.
 */
function mergeProducts(base: Product, overlay: Product): Product {
  const merged: Record<string, unknown> = { ...base };

  for (const [key, value] of Object.entries(overlay)) {
    if (isUnset(value)) continue;

    if ((NESTED_KEYS as readonly string[]).includes(key) && value && typeof value === 'object') {
      const baseNested = (base as unknown as Record<string, unknown>)[key];
      merged[key] = baseNested && typeof baseNested === 'object'
        ? { ...baseNested, ...value }
        : value;
      continue;
    }

    merged[key] = value;
  }

  return merged as unknown as Product;
}

/**
 * Catálogo PÚBLICO: es el que usa cualquier página, componente o API que llegue a un visitante. Las fichas de Amazon salen sin importe,
 * disponibilidad ni valoraciones (`amazonVistaPublica.ts`); las demás, tal cual.
 */
export function getCatalogProducts(): Product[] {
  const base = cargarCatalogo().products;
  const vigentes = conCaducidadEbay(base); // sin EBAY_* activo devuelve la misma lista
  if (vigentes === base) return [...base];
  if (vistaEbayMemo?.origen !== vigentes) {
    const ocultas = new Set(vigentes.filter((p) => (p as { precioOculto?: boolean }).precioOculto).map((p) => p.id));
    vistaEbayMemo = { origen: vigentes, salida: vigentes.map((p) => sinRolesDePrecio(p, (id) => ocultas.has(id))) };
  }
  return [...vistaEbayMemo.salida];
}
let vistaEbayMemo: { origen: Product[]; salida: Product[] } | null = null;

/**
 * Las mismas fichas con sus datos guardados completos. SÓLO para procesos internos que no publican (alertas, historial, métricas del
 * panel, agentes con token y la redirección de salida): con la vista pública leerían un precio 0 en Amazon. Nunca para pintar una página.
 */
export function getCatalogProductsInterno(): Product[] {
  return [...cargarCatalogo().internos];
}

function cargarCatalogo(): NonNullable<typeof catalogCache> {
  // Caché por mtime: si ninguno de los dos ficheros cambió desde la última
  // llamada, se devuelve el resultado ya calculado (ver comentario arriba).
  // La fecha entra en la clave: un precio caduca aunque nadie escriba en el catálogo.
  const cacheKey = `${statMtime(DATA_FILE_PATH)}:${statMtime(DELETED_FILE_PATH)}:${new Date().toISOString().slice(0, 10)}`;
  if (catalogCache && catalogCache.key === cacheKey) return catalogCache;

  // Lectura tolerante: si el JSON está a medio escribir, `readJsonArrayFile`
  // reintenta y devuelve la última versión válida (antes devolvía `[]` y la
  // web se quedaba sin catálogo).
  const rawJson = readJsonArrayFile<unknown>(DATA_FILE_PATH);

  const mergedRaw: unknown[] = [];
  const liveIds = new Set<string>();
  // Marcas internas que la validación descarta por no conocerlas: la de la reverificación y la de las fichas de Amazon nacidas del alta oculta.
  const marcas = new Map<string, { ofertaEnDuda?: unknown; altaOculta?: true }>();

  const deletedIds = new Set(readDeletedIds());

  for (const entry of rawJson) {
    if (!entry || typeof entry !== 'object') continue;
    const probe = validateSingleProduct(entry);
    if (!probe) continue;
    // Respetar tombstones: un producto borrado desde el admin no debe reaparecer.
    if (deletedIds.has(probe.id)) continue;
    // Retirada reversible del escaparate (reverificación comercial): la ficha se conserva, pero no se sirve.
    if ((entry as { retirado?: unknown }).retirado) { liveIds.add(probe.id); continue; }
    // Auditoría "Test & Proof": los productos rechazados SÍ se publican en la
    // web pública (el propietario lo pidió para poder ver todos sus productos
    // asignados a categorías). El filtro de rechazo queda desactivado.
    // if (String((entry as Product).audit_status || '').trim() === 'rejected') continue;

    const { ofertaEnDuda, altaOculta } = entry as { ofertaEnDuda?: unknown; altaOculta?: unknown };
    if (ofertaEnDuda || altaOculta === true) marcas.set(probe.id, { ...(ofertaEnDuda ? { ofertaEnDuda } : {}), ...(altaOculta === true ? { altaOculta } : {}) });
    const live = entry as Product;
    const curated = staticProducts.find((sp) => sp.id === probe.id);

    // La marca es el fabricante, nunca el comercio: las fichas guardadas antes de la regla se corrigen también al leer.
    mergedRaw.push(withResolvedBrand((curated ? mergeProducts(curated, live) : live) as any));
    liveIds.add(probe.id);
  }

  const curatedOnly = staticProducts.filter((sp) => !liveIds.has(sp.id) && !deletedIds.has(sp.id));

  // Normalizes merged entries (flat -> schema -> flat) before handing them
  // to the components, so structured trust metrics are available everywhere.
  const merged = [...validateProducts(mergedRaw), ...curatedOnly];

  console.log(
    `[Catalog] Loaded ${merged.length} products (${mergedRaw.length} live + ${curatedOnly.length} curated)`
  );

  const separados = separarDuplicados(merged);
  const visibles = marcas.size ? separados.visibles.map((p) => (marcas.has(p.id) ? { ...p, ...marcas.get(p.id) } : p)) : separados.visibles;
  const { duplicados } = separados;
  const publicos = visibles.map((p) => vistaPublica(dudaDe(p) ? vistaEnDuda(p) : p));
  const ocultas = new Set(publicos.filter((p) => (p as { precioOculto?: boolean }).precioOculto).map((p) => p.id));
  catalogCache = { products: publicos.map((p) => sinRolesDePrecio(p, (id) => ocultas.has(id))), internos: visibles, key: cacheKey, duplicados };
  return catalogCache;
}

/**
 * Clave de ruta canónica de un producto: slug si existe (contrato n8n), id si no.
 * Se usa en /producto/[slug], /checkout/[id] y /api/redirect?id=.
 */
/**
 * Invalida el caché en memoria del catálogo (`catalogCache`). Se debe llamar
 * después de cualquier escritura en `products.json` (alta, edición, borrado,
 * importación JSON de Amazon, etc.) para que `getCatalogProducts()` devuelva
 * los datos frescos en la próxima petición en lugar del snapshot en memoria.
 */
export function invalidateCatalogCache(): void {
  catalogCache = null;
}

/**
 * Si `key` (slug o id) es una ficha secundaria de un duplicado histórico, devuelve la clave de ruta de su canónica
 * (para responder 301); si no, `null`.
 */
export function canonicaDeDuplicado(key?: string | null): string | null {
  const raw = (key ?? '').trim().toLowerCase();
  if (!raw) return null;
  getCatalogProducts();
  const mapa = catalogCache?.duplicados;
  if (!mapa?.size) return null;
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch {}
  const canonica = mapa.get(raw) ?? mapa.get(decoded);
  return canonica ? productKey(canonica) : null;
}

export function productKey(product: Product): string {
  return (product.slug && product.slug.trim()) || product.id;
}

/**
 * Resuelve un producto por slug, id o slug del id.
 * Mantiene compatibles las URLs antiguas (/producto/sony-wh-1000xm5) y las
 * nuevas basadas en slug (/producto/auriculares-wireless-pro).
 */
export function findCatalogProduct(key?: string | null): Product | undefined {
  return buscarFicha(key, getCatalogProducts(), (p) => conCaducidadEbay([vistaPublica(dudaDe(p) ? vistaEnDuda(p) : p)])[0]);
}

/** Como `findCatalogProduct`, con los datos guardados completos. Mismas restricciones de uso que `getCatalogProductsInterno`. */
export function findCatalogProductInterno(key?: string | null): Product | undefined {
  return buscarFicha(key, getCatalogProductsInterno(), (p) => p);
}

function buscarFicha(key: string | null | undefined, products: Product[], vista: (p: Product) => Product | undefined): Product | undefined {
  const raw = (key ?? '').trim();
  if (!raw) return undefined;
  const needle = raw.toLowerCase();
  let decodedNeedle = needle;
  try {
    decodedNeedle = decodeURIComponent(needle);
  } catch {}

  const found = (
    products.find((p) => (p.slug ?? '').toLowerCase() === needle) ??
    products.find((p) => p.id.toLowerCase() === needle) ??
    products.find((p) => (p.slug ?? '').toLowerCase() === decodedNeedle) ??
    products.find((p) => p.id.toLowerCase() === decodedNeedle)
  );
  if (found) return found;

  // Fallback: búsqueda tolerante directa en products.json para que los productos
  // en borrador o pendientes de auditoría puedan visualizarse individualmente
  // desde el panel de administración.
  try {
    const rawJson = readJsonArrayFile<any>(DATA_FILE_PATH);
    const rawMatch = rawJson.find((p) => {
      if (!p || typeof p !== 'object') return false;
      const pid = String(p.id ?? '').toLowerCase();
      const pslug = String(p.slug ?? '').toLowerCase();
      return pslug === needle || pid === needle || pslug === decodedNeedle || pid === decodedNeedle;
    });
    if (rawMatch && !rawMatch.retirado) {
      const probe = validateSingleProduct(rawMatch);
      return vista((rawMatch.ofertaEnDuda ? { ...(probe ?? rawMatch), ofertaEnDuda: rawMatch.ofertaEnDuda } : probe ?? rawMatch) as Product);
    }
  } catch (err) {
    console.warn('[Catalog] Error en fallback de findCatalogProduct:', err);
  }

  return undefined;
}
