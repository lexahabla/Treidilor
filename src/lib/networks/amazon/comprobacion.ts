/**
 * TREIDILOR — AMAZON CREATORS API · COMPROBAR LA CONEXIÓN (sin tocar el catálogo)
 *
 * Un token (o el que ya esté vigente) + un GetItems de UN ASIN. Informa por separado de tres cosas que no son lo
 * mismo: autenticación (¿son correctas las claves?), elegibilidad (¿la cuenta puede usar la API?) y catálogo (¿devuelve productos?). Lo que
 * no se ha podido comprobar se dice así, no como fallo. De lo recibido sólo se dice QUÉ datos llegan (foto, oferta, vendedor, atribución…): ningún
 * contenido se devuelve ni se guarda.
 */
import { getAmazonAssociateTag } from '../../../utils/amazon';
import { getItems, type OpcionesCliente } from './cliente';
import { MARKETPLACE, SERVIDOR_TOKEN, resolverCredencialesAmazon, type ResolucionCredenciales } from './credenciales';
import { AmazonCreatorsError, type CodigoAmazon } from './errores';
import { RECURSOS, type ItemAmazon } from './items';

/** Ficha de Amazon.es ya usada en las pruebas de conexión anteriores. */
export const ASIN_COMPROBACION = 'B0FPM6W6DB';

export type EstadoFase = 'correcto' | 'fallo' | 'pendiente' | 'sin_comprobar';
export interface FaseComprobada { estado: EstadoFase; texto: string }
export interface ComprobacionAmazon {
  ok: boolean;
  codigo: CodigoAmazon | 'ok' | 'ok_sin_producto';
  mensaje: string;
  autenticacion: FaseComprobada; elegibilidad: FaseComprobada; catalogo: FaseComprobada;
  /** Qué datos ha dado Amazon del producto de prueba (sí/no, nunca su valor). */
  datos?: Record<string, boolean>;
  /** Qué credenciales se han usado (nunca sus valores). */
  origen: string; version: string | null; region: string | null; marketplace: string; etiqueta: string | null;
  avisos: string[];
  tecnico: { http?: number; razon?: string; contenido?: string; peticionId?: string } | null;
  comprobadoEn: string;
}

const NO = (texto = 'Sin comprobar.'): FaseComprobada => ({ estado: 'sin_comprobar', texto });
const SI = (texto: string): FaseComprobada => ({ estado: 'correcto', texto });
const FALLO = (texto: string): FaseComprobada => ({ estado: 'fallo', texto });

function fases(e: AmazonCreatorsError): Pick<ComprobacionAmazon, 'autenticacion' | 'elegibilidad' | 'catalogo'> {
  const m = e.message;
  if (e.datos.fase !== 'catalogo' || e.codigo === 'token_invalido' || e.codigo === 'credenciales_incorrectas') {
    // En la fase del token sólo es un fallo de las claves si Amazon lo dice; una caída o un límite no lo demuestran.
    const claves = ['sin_credenciales', 'credenciales_incorrectas', 'token_invalido', 'acceso_denegado', 'peticion_invalida'].includes(e.codigo);
    return { autenticacion: claves ? FALLO(m) : NO(m), elegibilidad: NO(), catalogo: NO() };
  }
  const autenticacion = SI('Amazon ha aceptado las credenciales.');
  if (e.codigo === 'no_elegible') return { autenticacion, elegibilidad: { estado: 'pendiente', texto: m }, catalogo: NO('Se podrá comprobar cuando la cuenta sea elegible.') };
  if (['partner_tag', 'marketplace', 'peticion_invalida', 'acceso_denegado'].includes(e.codigo)) return { autenticacion, elegibilidad: NO(), catalogo: FALLO(m) };
  return { autenticacion, elegibilidad: NO(), catalogo: NO(m) };
}

function datosRecibidos(i: ItemAmazon, etiqueta: string): Record<string, boolean> {
  const d = i.ofertas.find((o) => o.destacada), q = new URL(i.enlace).searchParams;
  return {
    'etiqueta propia en el enlace': q.get('tag') === etiqueta, 'atribución de la API en el enlace': q.has('linkCode'), foto: Boolean(i.imagen), 'oferta destacada': Boolean(d),
    precio: d?.precio !== undefined, moneda: Boolean(d?.moneda), disponibilidad: Boolean(d?.tipoDisponibilidad), condición: Boolean(d?.condicion),
    vendedor: Boolean(d?.vendedor), 'identificador del vendedor': Boolean(d?.vendedorId), 'grupo de variantes': Boolean(i.asinPadre), 'color o talla': Boolean(i.variante),
  };
}

export async function comprobarConexion(opts: Omit<OpcionesCliente, 'credenciales'> & { resolucion?: ResolucionCredenciales; asin?: string } = {}): Promise<ComprobacionAmazon> {
  const r = opts.resolucion ?? resolverCredencialesAmazon();
  const c = r.credenciales;
  const avisos: string[] = [];
  if (r.alternativa && !r.alternativa.coincide) avisos.push(`Hay otras credenciales distintas en el ${r.alternativa.origen === 'panel' ? 'panel' : 'entorno del servidor'}: no se están usando.`);
  if (c && c.etiqueta !== getAmazonAssociateTag()) avisos.push('El Partner Tag de estas credenciales no es el que llevan los enlaces de la web.');
  const base = {
    origen: !c ? 'ninguno' : c.origen === 'panel' ? 'panel' : `entorno del servidor (${c.variables})`,
    version: c?.version ?? null, region: c ? SERVIDOR_TOKEN[c.version].region : null, marketplace: MARKETPLACE, etiqueta: c?.etiqueta ?? null,
    avisos, comprobadoEn: new Date((opts.ahora ?? Date.now)()).toISOString(),
  };
  const conError = (e: AmazonCreatorsError): ComprobacionAmazon => ({
    ok: false, codigo: e.codigo, mensaje: e.message, ...fases(e), ...base,
    tecnico: { http: e.datos.http, razon: e.datos.razon ?? e.datos.tipo, contenido: e.datos.contenido, peticionId: e.datos.peticionId },
  });
  if (!c) return conError(new AmazonCreatorsError('sin_credenciales', { fase: 'configuracion', detalle: r.motivo }));
  try {
    const { items } = await getItems([opts.asin ?? ASIN_COMPROBACION], { ...opts, credenciales: c, recursos: RECURSOS.diagnostico });
    const comun = { ok: true, autenticacion: SI('Amazon ha aceptado las credenciales.'), elegibilidad: SI('La cuenta puede usar la API.'), ...base, tecnico: { http: 200 } };
    return items.length
      ? { ...comun, codigo: 'ok', mensaje: 'Conexión correcta: Amazon ha devuelto un producto.', catalogo: SI('Amazon ha devuelto el producto de prueba.'), datos: datosRecibidos(items[0], c.etiqueta) }
      : { ...comun, codigo: 'ok_sin_producto', mensaje: 'La API responde, pero no ha devuelto el producto de prueba.', catalogo: NO('La API responde, pero el producto de prueba no está accesible.') };
  } catch (error) {
    if (error instanceof AmazonCreatorsError) return conError(error);
    throw error;
  }
}
