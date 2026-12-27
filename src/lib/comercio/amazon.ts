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
 * La comunicación (credenciales, token, límites y errores) está en `networks/amazon/cliente.ts`, compartida con el panel (26/12/2026).
 * No imprime ni guarda credenciales ni tokens.
 * ==============================================================================
 */
import type { Fuente, Investigacion } from './investigacion';
import { searchItems } from '../networks/amazon/cliente';
import { resolverCredencialesAmazon } from '../networks/amazon/credenciales';
import { AmazonCreatorsError } from '../networks/amazon/errores';
import { RECURSOS, leerItem, type ItemAmazon } from '../networks/amazon/items';
import { olvidarTokens } from '../networks/amazon/tokens';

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

export const olvidarToken = olvidarTokens;

const producto = (i: ItemAmazon, ahora: Date): Record<string, unknown> => ({
  network: 'amazon', externalId: i.asin, title: i.titulo, affiliateUrl: i.enlace, directUrl: `https://www.amazon.es/dp/${i.asin}`, price: i.precio ?? 0,
  currency: i.moneda ?? 'EUR', availability: i.disponibilidad, condition: i.condicion ?? null, brand: i.marca, description: i.caracteristicas.join(' ').slice(0, 1500) || undefined,
  mainImage: i.imagen ?? '', merchantName: i.vendedor ?? '', mercado: 'ES', posicionVentas: i.posicionVentas ?? null, syncedAt: ahora.toISOString(),
});

/** Producto canónico desde un resultado oficial. Un dato ausente queda ausente. */
export function productoDeItem(x: Record<string, any>, ahora = new Date()): Record<string, unknown> | null {
  const i = leerItem(x);
  return i && producto(i, ahora);
}

/** Con `env` propio (pruebas) sólo se mira ese entorno; en el servidor, el panel y el entorno con su precedencia. */
export async function buscarAmazon(palabras: string, opts: { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv; ahora?: Date } = {}): Promise<ResultadoAmazon> {
  const { credenciales, motivo } = resolverCredencialesAmazon(opts.env ? { env: opts.env, panel: null } : {});
  if (!credenciales) return { estado: 'sin_credenciales', mensaje: motivo, productos: [] };
  try {
    const { items } = await searchItems({ palabras, recursos: RECURSOS.ciclo }, { credenciales, fetchImpl: opts.fetchImpl, agente: 'TreidilorAbastecimiento' });
    const productos = items.map((i) => producto(i, opts.ahora ?? new Date()));
    return { estado: 'ok', mensaje: `${productos.length} producto(s).`, productos };
  } catch (error) {
    // El motor reconoce «AssociateNotEligible» en el mensaje para no volver a preguntar hasta dentro de una semana.
    if (error instanceof AmazonCreatorsError && error.codigo === 'no_elegible') return { estado: 'no_elegible', mensaje: 'AssociateNotEligible: la Creators API exige 10 ventas cualificadas en los últimos 30 días.', productos: [] };
    return { estado: 'error', mensaje: error instanceof AmazonCreatorsError ? error.message : 'Amazon: error interno al consultar.', productos: [] };
  }
}
