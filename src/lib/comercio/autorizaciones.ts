/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · AUTORIZACIONES EXPLÍCITAS DE ANUNCIANTE
 * ==============================================================================
 * Todo anunciante que depende de un permiso externo está APAGADO por defecto y sólo participa cuando la política
 * (`comercio.autorizaciones`) registra, con la referencia de la confirmación recibida, que su adhesión está aprobada y que su
 * contenido puede usarse. Sin registro no se descarga su feed, no se leen sus fichas y no se publica nada suyo.
 * ==============================================================================
 */
import type { Politica } from '../abastecimiento/tipos';
import { ANUNCIANTES, type Anunciante } from './anunciantes';

export interface Permiso { en: string; referencia: string }
export interface AutorizacionAnunciante {
  /** Identificador del anunciante en Awin. */
  anunciante: string;
  /** Fecha en que Awin aprobó la adhesión del propietario. */
  adhesion?: string;
  /** Permiso por escrito para usar su contenido (texto e imágenes) en fichas comerciales. */
  contenido?: Permiso;
  /** Feed en español, para los anunciantes cuyo feed no era accesible antes de la adhesión. */
  feedId?: string;
}

const autorizacionDe = (p: Pick<Politica, 'comercio'>, id: string) => p.comercio.autorizaciones.find((x) => x.anunciante === id);

/** ¿Participa el anunciante en el motor? Los de uso libre, siempre; los que requieren autorización, sólo con adhesión y permiso de contenido. */
export function anuncianteActivo(a: Anunciante, p: Pick<Politica, 'comercio'>): boolean {
  if (!a.requiereAutorizacion) return true;
  const x = autorizacionDe(p, a.id);
  return Boolean(x?.adhesion && x.contenido?.referencia);
}

/** Anunciantes activos, con el feed resuelto (el de la autorización si el propio no está declarado). */
export function anunciantesActivos(p: Pick<Politica, 'comercio'>): Anunciante[] {
  return ANUNCIANTES.filter((a) => anuncianteActivo(a, p)).map((a) => ({ ...a, feedId: a.feedId || autorizacionDe(p, a.id)?.feedId || '' }));
}

/** ¿Hay permiso por escrito para usar el texto de las fichas de este anunciante? (sólo entonces se lee la descripción de su página). */
export function contenidoAutorizado(a: Anunciante, p: Pick<Politica, 'comercio'>): boolean {
  return a.requiereAutorizacion ? anuncianteActivo(a, p) : false;
}
