/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · AMAZON (vía oficial)
 * ==============================================================================
 * ASIN descubiertos en las fuentes de la investigación (URL de amazon.es que devuelve el buscador), sin scraping ni servicios de pago. Sin
 * precio ni existencias no son publicables: quedan como candidatos de investigación. La búsqueda por la Creators API está en
 * `networks/amazon/descubrimiento.ts`.
 * ==============================================================================
 */
import type { Fuente, Investigacion } from './investigacion';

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
