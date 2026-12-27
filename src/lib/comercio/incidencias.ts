/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · INCIDENCIAS DE LO PUBLICADO (CATALOGO-UNIFICADO-05)
 * ==============================================================================
 * Qué ha pasado con la oferta de una ficha y qué se hace con ella. Archivo PURO: `reverificacion.ts` consulta y escribe; aquí sólo se decide.
 *
 * Tres familias que nunca se tratan igual:
 *   · del PROVEEDOR (conexión, permiso, cuota, fallo temporal): no dicen nada del producto → no se toca la ficha;
 *   · de la OFERTA (ausencia, variante, precio): el dato deja de estar demostrado → deja de mostrarse el precio, la ficha sigue;
 *   · del PRODUCTO (agotado, eliminado, sin afiliación): la ficha se retira del escaparate, siempre de forma reversible.
 * Que falte en una respuesta de varios anuncios NO demuestra que haya desaparecido: hace falta preguntar por él solo, en días distintos.
 * ==============================================================================
 */
import { DIAS_PRECIO_VIGENTE } from '../comercial/elegibilidad';

export type TipoIncidencia =
  | 'conexion' | 'autenticacion' | 'cuota_agotada' | 'temporal_proveedor'
  | 'ausente_en_grupo' | 'ausente_confirmada' | 'variante_distinta' | 'variante_no_ofrecida' | 'precio_caducado' | 'precio_no_verificable' | 'informacion_contradictoria'
  | 'producto_agotado' | 'producto_eliminado' | 'otro_producto' | 'sin_afiliacion';
export type Ambito = 'proveedor' | 'oferta' | 'producto';

export const INCIDENCIAS: Record<TipoIncidencia, { ambito: Ambito; etiqueta: string; persona: boolean; explicacion: string }> = {
  conexion: { ambito: 'proveedor', etiqueta: 'Sin conexión', persona: false, explicacion: 'No se pudo hablar con el proveedor. No dice nada del producto.' },
  autenticacion: { ambito: 'proveedor', etiqueta: 'Permiso rechazado', persona: true, explicacion: 'El proveedor rechaza las credenciales. Hay que revisarlas en Redes.' },
  cuota_agotada: { ambito: 'proveedor', etiqueta: 'Cuota agotada', persona: false, explicacion: 'Se acabaron las consultas permitidas. Se sigue cuando se renueven.' },
  temporal_proveedor: { ambito: 'proveedor', etiqueta: 'Fallo temporal', persona: false, explicacion: 'El proveedor respondió con un error pasajero.' },
  ausente_en_grupo: { ambito: 'oferta', etiqueta: 'Falta en la respuesta', persona: false, explicacion: 'No vino al preguntar por varios anuncios a la vez. Falta confirmarlo preguntando sólo por él.' },
  ausente_confirmada: { ambito: 'oferta', etiqueta: 'Ausencia confirmada', persona: false, explicacion: 'Tampoco vino al preguntar sólo por él, mientras otros anuncios sí respondían.' },
  variante_distinta: { ambito: 'oferta', etiqueta: 'Otra variante', persona: true, explicacion: 'El proveedor da ahora el precio de otra variante, no el de la publicada.' },
  variante_no_ofrecida: { ambito: 'oferta', etiqueta: 'Variante sin oferta', persona: true, explicacion: 'La lista completa de variantes ya no incluye la publicada.' },
  precio_caducado: { ambito: 'oferta', etiqueta: 'Precio caducado', persona: false, explicacion: `Más de ${DIAS_PRECIO_VIGENTE} días sin comprobar el precio.` },
  precio_no_verificable: { ambito: 'oferta', etiqueta: 'Sin precio válido', persona: false, explicacion: 'La respuesta no trae un precio en euros.' },
  informacion_contradictoria: { ambito: 'oferta', etiqueta: 'Precio contradictorio', persona: true, explicacion: 'El precio cambia demasiado de golpe. Alguien debe confirmarlo.' },
  producto_agotado: { ambito: 'producto', etiqueta: 'Agotado', persona: false, explicacion: 'La tienda dice que no hay existencias.' },
  producto_eliminado: { ambito: 'producto', etiqueta: 'Eliminado', persona: false, explicacion: 'La tienda ha retirado la página del producto.' },
  otro_producto: { ambito: 'producto', etiqueta: 'Otro producto', persona: true, explicacion: 'La página ya es de un producto distinto.' },
  sin_afiliacion: { ambito: 'producto', etiqueta: 'Sin afiliación', persona: true, explicacion: 'El anuncio ya no da un enlace de afiliado.' },
};
export const esTipoIncidencia = (t: unknown): t is TipoIncidencia => typeof t === 'string' && Object.hasOwn(INCIDENCIAS, t);

/* ───────────── Errores del proveedor ───────────── */

export interface ErrorProveedor { tipo: 'conexion' | 'autenticacion' | 'cuota_agotada' | 'temporal_proveedor'; esperarMs: number | null; mensaje: string }
/** Un límite de frecuencia dura segundos y se espera; si el bloqueo es más largo, se trata como cuota y se deja para otro día. */
const FRECUENCIA_MAX_S = 60;

export function clasificarError(e: unknown): ErrorProveedor {
  const mensaje = String((e as Error)?.message ?? e ?? '').slice(0, 200);
  const de = (tipo: ErrorProveedor['tipo'], esperarMs: number | null = null): ErrorProveedor => ({ tipo, esperarMs, mensaje });
  const bloqueo = mensaje.match(/frequency exceeds|ban will last/i) ? Number(mensaje.match(/last (\d+) second/i)?.[1] ?? 1) : null;
  if (bloqueo !== null) return bloqueo <= FRECUENCIA_MAX_S ? de('temporal_proveedor', bloqueo * 1000) : de('cuota_agotada', bloqueo * 1000);
  if (/quota|call ?limit|limit (?:exceeded|reached)|\b429\b|cuota/i.test(mensaje)) return de('cuota_agotada');
  if (/signature|invalid[ -]?(?:app|key|session|token)|app[ _]?key|unauthori[sz]ed|insufficient[ -]?(?:isv|permission)|\b40[13]\b|credencial|Faltan \w+/i.test(mensaje)) return de('autenticacion');
  if (/fetch failed|timeout|timed out|abort|ENOTFOUND|ECONN|EAI_AGAIN|socket|network|sin conexi[oó]n|no respondi[oó]/i.test(mensaje)) return de('conexion');
  return de('temporal_proveedor');
}
/** El proveedor funciona, pero no concede ESA consulta a nuestra aplicación (AliExpress, variantes: respuesta real del 27/12/2026). No es una avería: sólo se deja de pedir. */
export const consultaNoConcedida = (e: unknown): boolean => /does not have permission to access this api/i.test(String((e as Error)?.message ?? e ?? ''));
/** Tras un permiso rechazado o una cuota agotada, insistir en la misma pasada no sirve de nada. */
export const detieneLaPasada = (e: ErrorProveedor): boolean => e.tipo === 'autenticacion' || e.tipo === 'cuota_agotada';

/* ───────────── Decisión por ficha ───────────── */

export interface Evidencia { en: string; fuente: string; detalle: string }
export interface Incidencia {
  tipo: TipoIncidencia;
  desde: string; ultima: string;
  /** Observaciones y días distintos en que se ha visto. */
  veces: number; dias: number;
  /** No se vuelve a preguntar por esta ficha antes de esta fecha. */
  proxima: string;
  persona: boolean;
  evidencias: Evidencia[];
  /** Lo que ofrecía el proveedor en la última lectura no aplicada: una persona puede aceptarlo. */
  lectura?: { precio: number; sku?: string; en: string };
}
export interface IncidenciaCerrada { tipo: TipoIncidencia; desde: string; hasta: string; veces: number; resultado: 'recuperado' | 'sustituida' }

/** Espera entre comprobaciones de una ficha con incidencia: crece y se queda en una semana. */
export const ESPERAS_DIAS = [1, 2, 4, 7];
const DIA_MS = 86_400_000;
const MARGEN_MS = 2 * 3_600_000; // los ciclos no empiezan siempre al mismo segundo
const MAX_EVIDENCIAS = 12;

/** La misma incidencia se prolonga; una distinta empieza de cero (la anterior se devuelve cerrada para el historial). */
export function anotarIncidencia(previa: Incidencia | null | undefined, tipo: TipoIncidencia, evidencia: Omit<Evidencia, 'en'>, ahora: Date, lectura?: Incidencia['lectura']): { incidencia: Incidencia; cerrada: IncidenciaCerrada | null } {
  const en = ahora.toISOString();
  // Confirmar una ausencia es la misma historia, no otra: conserva los días ya contados.
  const continua = previa && (previa.tipo === tipo || (previa.tipo.startsWith('ausente') && tipo.startsWith('ausente')));
  const base = continua ? previa : null;
  const otroDia = !base || base.ultima.slice(0, 10) !== en.slice(0, 10);
  // Los días sólo cuentan para el tipo exacto: una ausencia sin confirmar no adelanta la retirada.
  const mismo = base?.tipo === tipo;
  const veces = (base?.veces ?? 0) + 1, dias = (mismo ? base!.dias : 0) + (mismo && !otroDia ? 0 : 1);
  const incidencia: Incidencia = {
    tipo, desde: base?.desde ?? en, ultima: en, veces, dias,
    proxima: new Date(ahora.getTime() + ESPERAS_DIAS[Math.min(veces - 1, ESPERAS_DIAS.length - 1)] * DIA_MS - MARGEN_MS).toISOString(),
    persona: INCIDENCIAS[tipo].persona,
    evidencias: [...(base?.evidencias ?? []), { en, ...evidencia, detalle: evidencia.detalle.slice(0, 200) }].slice(-MAX_EVIDENCIAS),
    ...(lectura ? { lectura } : {}),
  };
  return { incidencia, cerrada: previa && !continua ? { tipo: previa.tipo, desde: previa.desde, hasta: en, veces: previa.veces, resultado: 'sustituida' } : null };
}
export const tocaComprobar = (i: Incidencia | null | undefined, ahora: Date): boolean => !i || !(Date.parse(i.proxima) > ahora.getTime());

export type Efecto = 'ninguno' | 'ocultar_precio' | 'retirar';
/** Días distintos con la ausencia confirmada antes de retirar la ficha. */
export const DIAS_AUSENCIA_PARA_RETIRAR = 2;

/**
 * Efecto público de una incidencia abierta. `verificadoEn` es la última lectura correcta.
 *   · proveedor → ninguno (el precio caduca solo a los 14 días, en la lectura del catálogo);
 *   · ausencia sin confirmar → ninguno la primera vez; si se repite sin poder confirmarla, se oculta el precio;
 *   · ausencia confirmada → se oculta el precio; en un segundo día, se retira;
 *   · variante o precio → se oculta el precio; si nadie lo resuelve en el plazo de vigencia, se retira;
 *   · producto → se retira.
 */
export function efectoDe(i: Incidencia, verificadoEn: string | null, ahora: Date): Efecto {
  const { ambito } = INCIDENCIAS[i.tipo];
  if (ambito === 'proveedor') return 'ninguno';
  if (ambito === 'producto') return 'retirar';
  if (i.tipo === 'ausente_confirmada' && i.dias >= DIAS_AUSENCIA_PARA_RETIRAR) return 'retirar';
  const sinDato = ahora.getTime() - Math.max(Date.parse(verificadoEn ?? '') || 0, Date.parse(i.desde)) > DIAS_PRECIO_VIGENTE * DIA_MS;
  if (sinDato) return 'retirar';
  return i.tipo === 'ausente_en_grupo' && i.veces < 2 ? 'ninguno' : 'ocultar_precio';
}

/**
 * ¿La fuente está fallando a medias? Si falta la mayoría de lo consultado, lo más probable es que el problema sea suyo:
 * ninguna ausencia de esa pasada se toma por cierta.
 */
export const falloGeneral = (consultados: number, ausentes: number): boolean => consultados >= 4 && ausentes / consultados > 0.5;

/* ───────────── Dato público en duda ───────────── */

/** Marca en la ficha guardada: su precio no se publica. La pone y la quita sólo la reverificación. */
export interface OfertaEnDuda { motivo: TipoIncidencia; desde: string }

/** Resumen por tipo para el panel y los informes. */
export function contarIncidencias(lista: Array<{ incidencia?: Incidencia | null }>): Partial<Record<TipoIncidencia, number>> {
  const n: Partial<Record<TipoIncidencia, number>> = {};
  for (const { incidencia: i } of lista) if (i) n[i.tipo] = (n[i.tipo] ?? 0) + 1;
  return n;
}
