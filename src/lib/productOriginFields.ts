/**
 * Campos de ORIGEN de una ficha nueva. Causa demostrada de las 26 fichas de AliExpress sin red, moneda, disponibilidad ni sincronización: el alta (`/api/admin/add-product`) solo guardaba
 * `network`, `currency` e `inStock` si el llamante los enviaba; las altas mínimas (título, descripción, precio y enlaces) los dejaban vacíos.
 *
 *  · `network` SE DEDUCE (misma función pura que C4: dominio del enlace, marcadores de red, ASIN o comercio conocido): es una derivación de datos que la ficha ya trae, no un dato inventado.
 *    Un valor explícito del llamante manda siempre.
 *  · `currency` e `inStock` NO se deducen ni se rellenan por defecto: si la fuente no los entrega, la ficha lo declara en `missingOriginFields` (y los controles de calidad lo señalan).
 *  · `lastPriceSync` solo lo fija una lectura real de precio; aquí no se inventa.
 */
import type { Product } from './productStore';
import { detectNetworkId } from './productNetwork';

export type OriginField = 'network' | 'currency' | 'inStock';

/** Red deducida si la ficha no la trae; `''` si no hay señal suficiente. Nunca sobrescribe una red explícita. */
export function deriveNetwork(product: Partial<Product>): string {
  const explicit = String(product.network ?? '').trim();
  if (explicit) return explicit;
  return detectNetworkId(product as Product);
}

/** Aplica la deducción de red (único campo que se puede derivar con seguridad). Devuelve el nombre del campo completado, o `null`. */
export function completeOriginFields(product: Product): OriginField | null {
  if (String(product.network ?? '').trim()) return null;
  const network = deriveNetwork(product);
  if (!network) return null;
  product.network = network;
  return 'network';
}

/** Campos de origen que la ficha no tiene (tras completar la red): se declaran, no se rellenan. */
export function missingOriginFields(product: Partial<Product>): OriginField[] {
  const missing: OriginField[] = [];
  if (!String(product.network ?? '').trim()) missing.push('network');
  if (!String(product.currency ?? '').trim()) missing.push('currency');
  if (typeof product.inStock !== 'boolean') missing.push('inStock');
  return missing;
}

export const ORIGIN_FIELD_LABELS: Record<OriginField, string> = { network: 'red', currency: 'moneda', inStock: 'disponibilidad' };
