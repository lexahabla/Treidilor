/**
 * TREIDILOR — EDITAR UNA FICHA NACIDA DEL ALTA DE AMAZON
 *
 * La ficha guarda sólo lo propio (ASIN, enlace, categoría y lo que escribe una persona). Lo que da Amazon caduca (Licencia §2(h): 24 h; ofertas,
 * 1 h) y se enseña al lado, desde memoria, sin mezclarlo con el formulario:
 *   · `completarOficial` pide de una vez toda la información de los productos recién añadidos;
 *   · `paraEditor` la entrega, la renueva si ha caducado y dice qué falta en la ficha;
 *   · `protegerGuardado` impide que al guardar quede escrito algo de Amazon;
 *   · `noEnviarAIA` impide que llegue a un modelo de inteligencia artificial.
 */
import { nacidaDeAltaOculta } from './altaOculta';
import { afirmaDatoDeAmazon } from './amazonVistaPublica';
import { esImagenDeAmazon } from './amazonCumplimiento';
import { asinDe } from './imagenesAmazon';
import { getConnector } from './networks';
import type { UnifiedProduct } from './networks/types';
import { canonicalToUnified } from './networks/connectors/base';
import { AmazonProductAdapter } from './networks/connectors/adapters/amazonProductAdapter';
import type { ItemAmazon, OfertaAmazon } from './networks/amazon/items';
import { motivoSinCupo } from './networks/amazon/cupo';
import { PresupuestoAgotado } from './networks/contadorPeticiones';
import { readProductsFromFile, type Product } from './productStore';
import { copiaTexto, recomendadosDe, requisitosDe, textosOficiales, textosPropios, type Requisito } from './publicacionAmazon';
import { getAmazonAssociateTag } from '../utils/amazon';

type Any = Record<string, any>;
const motivoDe = (error: unknown): string => (error instanceof PresupuestoAgotado ? motivoSinCupo() : error instanceof Error ? error.message : 'Amazon no ha respondido.');

export interface Completado { recibidos: number; pendientes: string[]; /** Por qué falta alguno. */ motivo?: string }
/** Nunca falla: si Amazon no responde, la ficha ya está añadida y la información se vuelve a pedir al abrirla. */
export async function completarOficial(asins: string[]): Promise<Completado> {
  const amazon = getConnector('amazon');
  let motivo: string | undefined;
  try { await amazon?.completar?.(asins); } catch (error) { motivo = motivoDe(error); }
  const pendientes = asins.filter((a) => !amazon?.oficial?.(a)?.item.fotos.length && !amazon?.oficial?.(a)?.item.datos.length);
  return { recibidos: asins.length - pendientes.length, pendientes, ...(pendientes.length ? { motivo: motivo ?? 'Amazon no los ha devuelto.' } : {}) };
}

export interface FichaOficial {
  asin: string;
  /** Lo oficial que sigue vigente. Ausente si no se ha podido pedir (`motivo`). */
  oficial?: Pick<ItemAmazon, 'titulo' | 'enlace' | 'caracteristicas' | 'datos' | 'fotos' | 'nodos' | 'asinPadre'> & { oferta?: OfertaAmazon; /** El mismo producto que enseña la tabla de afiliados: de él salen descuento, comisión y puesto. */ producto?: UnifiedProduct; caducaEn: string; ofertaCaducaEn: string };
  motivo?: string;
  requisitos: Requisito[];
  recomendados: Requisito[];
}

/** null = no es una ficha de esta clase (cualquier otra se edita como siempre). */
export async function paraEditor(id: string): Promise<FichaOficial | null> {
  const productos = readProductsFromFile(), p = productos.find((x) => x.id === id), asin = p && asinDe(p);
  if (!p || !asin || !nacidaDeAltaOculta(p)) return null;
  const amazon = getConnector('amazon');
  let motivo: string | undefined;
  try { await amazon?.completar?.([asin]); } catch (error) { motivo = motivoDe(error); }
  const v = amazon?.oficial?.(asin); // aunque la renovación falle, lo anterior sirve hasta que caduque
  const i = v?.item, canonico = i && new AmazonProductAdapter(getAmazonAssociateTag()).adaptSingle(i);
  return {
    asin,
    ...(v && i ? {
      oficial: {
        titulo: i.titulo, enlace: i.enlace, caracteristicas: i.caracteristicas, datos: i.datos, fotos: i.fotos, nodos: i.nodos, asinPadre: i.asinPadre,
        oferta: i.ofertas.find((o) => o.destacada) ?? i.ofertas[0], ...(canonico ? { producto: canonicalToUnified({ ...canonico, caducaEn: v.caducaEn, ofertaCaducaEn: v.ofertaCaducaEn }) } : {}),
        caducaEn: v.caducaEn, ofertaCaducaEn: v.ofertaCaducaEn,
      },
    } : {}),
    ...(motivo || !v ? { motivo: motivo ?? 'Amazon no ha devuelto este producto.' } : {}),
    requisitos: requisitosDe(p, productos), recomendados: recomendadosDe(p),
  };
}

/** Datos comerciales que en estas fichas sólo puede dar Amazon, y al momento. */
const SOLO_DE_AMAZON = ['originalPrice', 'rating', 'reviewsCount', 'sales30d', 'commissionRate', 'commissionEstimate', 'shippingInfo', 'shippingDays', 'freeShipping'] as const;

/** Limpia lo que va a guardarse. Devuelve el motivo si no se puede guardar porque repite un texto de Amazon. */
export function protegerGuardado(datos: Any, existente: Product, avisos: string[]): string | undefined {
  const ajenos = textosOficiales(asinDe(existente));
  const copiado = textosPropios(datos).find((t) => ajenos.some((a) => copiaTexto(t, a)));
  if (copiado) return `No se ha guardado: «${copiado.slice(0, 60)}${copiado.length > 60 ? '…' : ''}» repite un texto de Amazon. Escríbelo con tus palabras; el de Amazon caduca y no se puede conservar.`;
  const fotos = [datos.image, ...(Array.isArray(datos.gallery) ? datos.gallery : [])];
  if (fotos.some(esImagenDeAmazon)) {
    avisos.push('Las fotos de Amazon no se guardan: en la tienda se piden al momento');
    if (esImagenDeAmazon(datos.image)) datos.image = '';
    if (Array.isArray(datos.gallery)) datos.gallery = datos.gallery.filter((f: unknown) => !esImagenDeAmazon(f));
  }
  if (Number(datos.price) > 0 || SOLO_DE_AMAZON.some((c) => datos[c] != null && datos[c] !== '' && datos[c] !== false)) avisos.push('Precio, valoraciones y envío no se guardan: los da Amazon al momento');
  datos.price = 0;
  for (const c of SOLO_DE_AMAZON) datos[c] = null;
  delete datos.inStock;
  if (datos.badge && afirmaDatoDeAmazon(datos.badge)) { avisos.push(`La etiqueta «${datos.badge}» afirma un precio o una valoración y no se guarda`); datos.badge = null; }
  return undefined;
}

export const AVISO_SIN_IA = 'Esta ficha es de Amazon: su contenido no se envía a la inteligencia artificial y lo escribe una persona.';
/** ¿Es una ficha nacida del alta de Amazon, o un texto que Amazon ha dado y sigue en memoria? */
export function noEnviarAIA(o: { id?: unknown; textos: unknown[] }): boolean {
  if (o.id && readProductsFromFile().some((p) => p.id === String(o.id) && nacidaDeAltaOculta(p))) return true;
  const ajenos = (getConnector('amazon')?.temporales?.() ?? []).flatMap((t) => textosOficiales(t.externalId));
  return ajenos.length > 0 && o.textos.some((t) => typeof t === 'string' && ajenos.some((a) => copiaTexto(t, a)));
}
