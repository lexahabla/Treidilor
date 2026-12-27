/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · COMPROBACIÓN AUTOMÁTICA DE HECHOS (CATALOGO-UNIFICADO-04)
 * ==============================================================================
 * Qué puede demostrar una API oficial de un candidato concreto, sin sustituir a la persona que lo verifica:
 *   · un hecho sólo es `probado` si la red lo dice de forma expresa para ESTE anuncio y ESTE precio; lo que no dice queda sin dato;
 *   · que exista una oferta o una variante NO demuestra existencias; parecerse al título NO demuestra la variante;
 *   · caduca con la misma regla que la verificación humana y deja de valer si cambia el precio.
 * No publica ni abre la puerta de publicación: `motivosPublicacion` sigue exigiendo la verificación de una persona. Archivo PURO.
 * ==============================================================================
 */
import { DIAS_VERIFICACION } from './politica';
import type { Candidato } from './tipos';

export type EstadoHecho = 'probado' | 'ambiguo' | 'en_contra' | 'sin_respuesta';
export interface Hecho { estado: EstadoHecho; valor: string; motivo: string }
export interface Comprobacion {
  en: string;
  /** API que lo dice, p. ej. `ebay:browse.getItem` */
  procedencia: string;
  /** precio del candidato al comprobarlo: si cambia, esto deja de valer */
  precio: number; moneda: string;
  variante: Hecho; existencias: Hecho; condicion: Hecho; envio: Hecho;
  sku?: string;
}

export interface VarianteAliExpress { id: string; nombre: string; precio: number | null; moneda: string | null; envio: number | null; diasEntrega: string | null }
export interface ArticuloEbay {
  precio: number | null; moneda: string | null;
  /** `estimatedAvailabilityStatus` tal cual */
  existencias: string | null;
  /** `estimatedAvailableQuantity`, si lo da */
  unidades?: number | null;
  condicionId: string | null; condicion: string | null;
  /** el anuncio pertenece a un grupo de variantes */
  conVariantes: boolean; idVariante: string | null; aspectos: string[];
  /** null = la respuesta no trae opciones de envío */
  paisesDeEnvio: string[] | null; costeEnvio: number | null;
}

const H = (estado: EstadoHecho, valor: string, motivo: string): Hecho => ({ estado, valor, motivo });
const NO_LO_DICE = (que: string) => H('sin_respuesta', '', `La API no informa de ${que}`);
const igual = (a: number | null | undefined, b: number | null | undefined) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.005;
/** Tope de variantes por respuesta: con 20 puede haber más que no se ven. */
const TOPE_VARIANTES = 20;

export function comprobarAliExpress(c: Pick<Candidato, 'precio' | 'moneda' | 'mercado'>, variantes: VarianteAliExpress[], skuCotizado: string | null, ahora = new Date()): Comprobacion {
  const base = { en: ahora.toISOString(), procedencia: 'aliexpress:affiliate.product.sku.detail.get', precio: c.precio as number, moneda: String(c.moneda) };
  const mismas = variantes.filter((v) => v.moneda === c.moneda && igual(v.precio, c.precio));
  // La consulta de precio da el SKU redondeado (supera la precisión de JavaScript): se compara con el mismo redondeo y debe ser único.
  const cotizada = skuCotizado ? variantes.filter((v) => Number(v.id) === Number(skuCotizado)) : [];
  let elegida: VarianteAliExpress | null = null; let variante: Hecho;
  if (!variantes.length) variante = NO_LO_DICE('las variantes');
  else if (cotizada.length === 1 && mismas.includes(cotizada[0])) { elegida = cotizada[0]; variante = H('probado', elegida.nombre || 'Única', 'Es la variante que cotiza la API y su precio coincide'); }
  else if (variantes.length === 1 && mismas.length === 1) { elegida = mismas[0]; variante = H('probado', elegida.nombre || 'Única', 'El anuncio tiene una sola variante y su precio coincide'); }
  else if (!mismas.length) variante = H('ambiguo', '', `Ninguna de las ${variantes.length} variantes cuesta ${c.precio} ${c.moneda}`);
  else variante = H('ambiguo', '', `${mismas.length} de ${variantes.length}${variantes.length >= TOPE_VARIANTES ? ' o más' : ''} variantes cuestan lo mismo y no se sabe cuál es`);
  return { ...base, variante, ...(elegida ? { sku: elegida.id } : {}),
    existencias: NO_LO_DICE('existencias'), condicion: NO_LO_DICE('si es nuevo'),
    envio: elegida && elegida.envio !== null ? H('probado', `${elegida.envio.toFixed(2)} ${elegida.moneda}${elegida.diasEntrega ? ` · ${elegida.diasEntrega} días` : ''}`, `Coste declarado para ${c.mercado}`) : NO_LO_DICE('el envío de esa variante') };
}

export function comprobarEbay(c: Pick<Candidato, 'precio' | 'moneda' | 'mercado'>, a: ArticuloEbay, ahora = new Date()): Comprobacion {
  const base = { en: ahora.toISOString(), procedencia: 'ebay:browse.getItem', precio: c.precio as number, moneda: String(c.moneda) };
  const coincide = a.moneda === c.moneda && igual(a.precio, c.precio);
  const variante = !coincide ? H('ambiguo', '', `El anuncio cuesta ahora ${a.precio ?? 'sin precio'} ${a.moneda ?? ''} y el candidato ${c.precio} ${c.moneda}`)
    : !a.conVariantes ? H('probado', 'Única', 'El anuncio no pertenece a un grupo de variantes y su precio coincide')
    : a.idVariante && a.idVariante !== '0' && a.aspectos.length ? H('probado', a.aspectos.join(' · ').slice(0, 200), 'Variante identificada por eBay y su precio coincide')
    : H('ambiguo', '', 'El anuncio tiene variantes y no consta cuál es');
  const existencias = a.existencias === 'IN_STOCK' || a.existencias === 'LIMITED_STOCK' ? H('probado', (a.existencias === 'LIMITED_STOCK' ? 'Pocas unidades' : 'Con existencias') + (a.unidades ? ` (${a.unidades})` : ''), `estimatedAvailabilityStatus = ${a.existencias}`)
    : a.existencias === 'OUT_OF_STOCK' ? H('en_contra', 'Agotado', 'estimatedAvailabilityStatus = OUT_OF_STOCK') : NO_LO_DICE('existencias');
  // 1000 = nuevo. Los reacondicionados, abiertos o usados tienen otros códigos.
  const condicion = a.condicionId === '1000' ? H('probado', a.condicion || 'Nuevo', 'conditionId = 1000') : a.condicionId ? H('en_contra', a.condicion || a.condicionId, `conditionId = ${a.condicionId}`) : NO_LO_DICE('el estado del artículo');
  const mercado = String(c.mercado ?? '');
  const envio = !a.paisesDeEnvio ? NO_LO_DICE('el envío') : a.paisesDeEnvio.includes(mercado) ? H('probado', a.costeEnvio === null ? mercado : `${mercado} · ${a.costeEnvio.toFixed(2)} ${a.moneda}`, 'Opciones de envío del anuncio')
    : H('ambiguo', a.paisesDeEnvio.join(', '), `No consta el envío a ${mercado}`);
  return { ...base, variante, existencias, condicion, envio };
}

/**
 * Lo que la tienda declara en su propio catálogo (Awin). Sólo cuentan las columnas que ha rellenado: sin columna no hay dato, y la fila no dice
 * si hay otras variantes. La fecha es la de la lectura del catálogo, no la de hoy.
 */
export function comprobarFeed(c: Pick<Candidato, 'precio' | 'moneda' | 'mercado'>, f: { red: string; existencias: string | null; condicion: string | null; leidoEn: string }): Comprobacion | null {
  const existencias = f.existencias === 'in_stock' ? H('probado', 'Con existencias', 'La tienda lo declara en su catálogo') : f.existencias === 'out_of_stock' ? H('en_contra', 'Agotado', 'La tienda lo declara en su catálogo') : NO_LO_DICE('existencias');
  const condicion = f.condicion === 'Nuevo' ? H('probado', 'Nuevo', 'La tienda lo declara en su catálogo') : NO_LO_DICE('el estado del artículo');
  if (typeof c.precio !== 'number' || (existencias.estado === 'sin_respuesta' && condicion.estado === 'sin_respuesta')) return null;
  return { en: f.leidoEn, procedencia: `${f.red}:catalogo_de_la_tienda`, precio: c.precio, moneda: String(c.moneda), variante: NO_LO_DICE('las variantes'), existencias, condicion, envio: NO_LO_DICE('el envío') };
}

/** Comprobación que aún vale para el precio y la fecha actuales del candidato; null si no hay o ya no sirve. */
export function comprobacionVigente(c: Pick<Candidato, 'precio' | 'moneda' | 'comprobacion'>, ahora = new Date()): Comprobacion | null {
  const k = c.comprobacion;
  if (!k || !igual(k.precio, c.precio) || k.moneda !== c.moneda) return null;
  const dias = (ahora.getTime() - Date.parse(k.en)) / 86_400_000;
  return Number.isFinite(dias) && dias > -1 / 24 && dias <= DIAS_VERIFICACION ? k : null;
}
