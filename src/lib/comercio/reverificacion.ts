/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · REVERIFICACIÓN DE LO PUBLICADO
 * ==============================================================================
 * Comprueba precio, variante, disponibilidad, enlace y afiliación de las fichas
 * vigiladas. Lo que deja de cumplir se RETIRA DEL ESCAPARATE (`retirado` en la
 * ficha: la web no la sirve) sin borrar nada; si vuelve a cumplir, se repone.
 * Si la fuente no responde se reintenta y, si sigue sin responder, no se retira nada: el último dato se conserva con su fecha (la portada
 * deja de destacarlo al caducar). En Awin, una ficha ilegible conserva el dato hasta `DIAS_MAXIMOS`.
 * AliExpress: la API da precio y SKU, no existencias → disponibilidad «unknown».
 * ==============================================================================
 */
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { hayPresupuestoPara, registrarConsumoApi } from '../abastecimiento/estado';
import type { Politica } from '../abastecimiento/tipos';
import { AliExpressConnector, type DetalleAliExpress } from '../networks/connectors/aliexpress';
import { readProductsFromFile, writeProductsToFile } from '../productStore';
import { hasAffiliateTracking } from '../purchaseUrl';
import { anunciantePorId } from './anunciantes';
import { leerFichaComercio } from './fichaComercio';

export const ARCHIVO_VIGILADOS = 'comercio-vigilados.json';
export const DIAS_MAXIMOS = 3;
const FALLOS_PARA_RETIRAR = 2;
/** AliExpress: anuncios por consulta (un rechazo sólo afecta a su grupo) y esperas antes de cada reintento. */
const LOTE_ALIEXPRESS = 20;
const ESPERAS_REINTENTO_MS = [2000, 5000];
/** Un cambio de precio mayor se considera un dato dudoso: no se aplica ni se retira, queda para una persona. */
export const VARIACION_SOSPECHOSA = 0.5;
/** Si una pasada retiraría más que esto, no se retira nada: lo más probable es un fallo de la fuente. */
export const MAX_RETIRADAS_POR_PASADA = (revisadas: number) => Math.max(3, Math.ceil(revisadas * 0.25));

export interface Vigilado {
  productId: string;
  red: 'aliexpress' | 'awin';
  sourceId: string;
  /** Referencia de la variante cuyo precio se publicó. */
  sku?: string;
  gtin?: string;
  urlComercio?: string;
  anuncianteId?: string;
  variante?: { referencia?: string; id?: string };
  verificadoEn: string | null;
  /** Alta en la vigilancia sin lectura previa: da el plazo de gracia antes de retirar por falta de verificación. */
  inscritoEn?: string;
  precio: number | null;
  fallos: number;
  retirado?: { motivo: string; en: string } | null;
  historial: Array<{ en: string; detalle: string }>;
}

export const leerVigilados = (): Record<string, Vigilado> => leerJson<{ items?: Record<string, Vigilado> }>(ARCHIVO_VIGILADOS, {}).items ?? {};
export const guardarVigilados = (items: Record<string, Vigilado>): void => escribirJson(ARCHIVO_VIGILADOS, { actualizadoEn: new Date().toISOString(), items });

export function vigilar(v: Omit<Vigilado, 'fallos' | 'historial'>): void {
  const items = leerVigilados();
  items[v.productId] = { fallos: 0, historial: [], ...items[v.productId], ...v };
  guardarVigilados(items);
}

/** Deja constancia de un precio LEÍDO en la ficha del propio comercio: es lo único que permite mostrar «Precio verificado». */
function anotarComprobacion(p: Record<string, any>, c: { url: string; precio: number; en: string }): void {
  p.lastPriceSync = c.en;
  p.extra = { ...(p.extra ?? {}), comprobacionPrecio: { metodo: 'ficha_del_comercio', ...c } };
}

/** Tras publicar: sólo si el precio publicado es exactamente el leído en la ficha. */
export function marcarPrecioComprobado(productId: string, c: { url: string; precio: number | null; en: string }): boolean {
  const productos = readProductsFromFile() as Array<Record<string, any>>;
  const p = productos.find((x) => x.id === productId);
  if (!p || c.precio === null || p.price !== c.precio) return false;
  anotarComprobacion(p, { url: c.url, precio: c.precio, en: c.en });
  writeProductsToFile(productos as never);
  return true;
}

export interface ContextoReverificacion {
  ahora?: Date;
  politica: Politica;
  fetchImpl?: typeof fetch;
  detalleAliExpress?: (ids: string[]) => Promise<Map<string, DetalleAliExpress>>;
  pausaMs?: number;
}
/** Registro de cada consulta a AliExpress: permite demostrar después qué respondió la fuente y cuántas veces se intentó. */
export interface GrupoConsultado { anuncios: number; intentos: number; respondio: boolean; devueltos: number; ausentes: number; error?: string }
export interface ResultadoReverificacion { revisadas: number; actualizadas: number; retiradas: number; repuestas: number; errores: string[]; grupos: GrupoConsultado[] }

type Veredicto =
  | { tipo: 'ok'; precio: number; disponibilidad: 'in_stock' | 'unknown'; sku?: string; ficha?: string }
  | { tipo: 'retirar'; motivo: string }
  | { tipo: 'fallo'; motivo: string; definitivoTras?: number };

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function reverificar(ctx: ContextoReverificacion): Promise<ResultadoReverificacion> {
  const ahora = ctx.ahora ?? new Date();
  const out: ResultadoReverificacion = { revisadas: 0, actualizadas: 0, retiradas: 0, repuestas: 0, errores: [], grupos: [] };
  const items = leerVigilados();
  const lista = Object.values(items);
  if (!lista.length) return out;
  const hayPresupuesto = () => hayPresupuestoPara(ctx.politica, 1, ahora);
  const anotar = (red: string) => registrarConsumoApi(red, 1, { global: ctx.politica.presupuestoApiDiario }, ahora, 'reverificacion');
  const veredictos = new Map<string, Veredicto>();

  // Las más antiguas primero (las nunca leídas, al principio): con más de 50 fichas todas se revisan por turnos.
  const ali = lista.filter((v) => v.red === 'aliexpress').sort((a, b) => (Date.parse(a.verificadoEn ?? '') || 0) - (Date.parse(b.verificadoEn ?? '') || 0)).slice(0, 50);
  if (ali.length && hayPresupuesto()) {
    const consultar = ctx.detalleAliExpress ?? ((ids: string[]) => new AliExpressConnector().getProductDetails(ids));
    const detalles = new Map<string, DetalleAliExpress>();
    const consultados: Vigilado[] = [], sinRespuesta = new Set<string>();
    for (let i = 0; i < ali.length && hayPresupuesto(); i += LOTE_ALIEXPRESS) {
      if (i) await dormir(ctx.pausaMs ?? 1500);
      const grupo = ali.slice(i, i + LOTE_ALIEXPRESS);
      let recibido = false, error = '', intentos = 0, devueltos = 0;
      for (let intento = 0; !recibido && intento <= ESPERAS_REINTENTO_MS.length && hayPresupuesto(); intento++) {
        if (intento) await dormir(ctx.pausaMs ?? ESPERAS_REINTENTO_MS[intento - 1]);
        anotar('aliexpress'); // un intento rechazado también cuenta en el presupuesto diario
        intentos += 1;
        try {
          const r = await consultar(grupo.map((v) => v.sourceId));
          for (const [id, d] of r) detalles.set(id, d);
          recibido = r.size > 0;
          devueltos = grupo.filter((v) => r.has(v.sourceId)).length;
          if (!recibido) error = 'respuesta_vacia';
        } catch (e) { error = (e as Error).message; }
      }
      out.grupos.push({ anuncios: grupo.length, intentos, respondio: recibido, devueltos, ausentes: recibido ? grupo.length - devueltos : 0, ...(recibido ? {} : { error: error.slice(0, 160) }) });
      consultados.push(...grupo);
      if (error && !recibido) { out.errores.push(`aliexpress:${error}`.slice(0, 160)); for (const v of grupo) sinRespuesta.add(v.sourceId); }
    }
    for (const v of consultados) {
      const d = detalles.get(v.sourceId);
      // Una respuesta vacía para TODO es un fallo de la fuente, no que se hayan retirado todos los anuncios.
      if (sinRespuesta.has(v.sourceId) || !detalles.size) veredictos.set(v.productId, { tipo: 'fallo', motivo: 'fuente_no_disponible' });
      else if (!d) veredictos.set(v.productId, { tipo: 'fallo', motivo: 'la_api_no_devuelve_el_anuncio', definitivoTras: FALLOS_PARA_RETIRAR });
      else if (d.currency !== 'EUR' || !(d.price > 0)) veredictos.set(v.productId, { tipo: 'retirar', motivo: 'precio_no_verificable' });
      else if (v.sku && d.skuId && v.sku !== d.skuId) veredictos.set(v.productId, { tipo: 'retirar', motivo: 'la_api_cotiza_otra_variante' });
      else if (d.hostAfiliado !== 's.click.aliexpress.com') veredictos.set(v.productId, { tipo: 'retirar', motivo: 'sin_enlace_de_afiliado' });
      else if (v.precio && Math.abs(d.price - v.precio) / v.precio > VARIACION_SOSPECHOSA) veredictos.set(v.productId, { tipo: 'fallo', motivo: `variacion_de_precio_sospechosa:${v.precio}->${d.price}` });
      else veredictos.set(v.productId, { tipo: 'ok', precio: d.price, disponibilidad: 'unknown', sku: d.skuId });
    }
  }

  for (const v of lista.filter((x) => x.red === 'awin').slice(0, 40)) {
    const a = anunciantePorId(v.anuncianteId ?? '');
    if (!a || !v.urlComercio) { veredictos.set(v.productId, { tipo: 'retirar', motivo: 'anunciante_no_verificable' }); continue; }
    if (!hayPresupuesto()) break;
    const r = await leerFichaComercio(v.urlComercio, a, { fetchImpl: ctx.fetchImpl, ahora, variante: v.variante });
    anotar('comercio');
    const f = r.ficha;
    if (!f) veredictos.set(v.productId, r.error === 'ficha_retirada' ? { tipo: 'retirar', motivo: 'ficha_retirada_por_la_tienda' } : { tipo: 'fallo', motivo: r.error ?? 'ficha_no_leida' });
    else if (v.gtin && f.gtin?.replace(/^0+/, '') !== v.gtin.replace(/^0+/, '')) veredictos.set(v.productId, { tipo: 'retirar', motivo: 'la_ficha_es_de_otro_producto' });
    else if (f.disponibilidad !== 'in_stock') veredictos.set(v.productId, { tipo: 'retirar', motivo: 'sin_existencias' });
    else if (f.enviaA.length ? !f.enviaA.includes(a.mercado) : !a.envioDeclarado) veredictos.set(v.productId, { tipo: 'retirar', motivo: 'sin_envio_al_mercado' });
    else if (f.precio === null || f.moneda !== a.moneda) veredictos.set(v.productId, { tipo: 'retirar', motivo: 'precio_no_verificable' });
    else veredictos.set(v.productId, { tipo: 'ok', precio: f.precio, disponibilidad: 'in_stock', ficha: f.url });
    await dormir(ctx.pausaMs ?? 1500);
  }

  const antiguedadDias = (v: Vigilado | undefined): number => {
    const ref = v?.verificadoEn ?? v?.inscritoEn;
    return ref ? (ahora.getTime() - Date.parse(ref)) / 86_400_000 : Infinity;
  };

  // Protección contra una fuente que falla a medias: si se fuera a retirar una parte grande, no se retira nada y se avisa.
  const aRetirar = [...veredictos.entries()].filter(([id, v]) => {
    if (v.tipo === 'retirar') return true;
    // Cuenta también lo que la fuente SÍ respondió pero omitiendo anuncios (respuesta parcial). Una caída de la fuente no retira.
    return v.tipo === 'fallo' && Boolean(v.definitivoTras) && ((items[id]?.fallos ?? 0) + 1 >= v.definitivoTras! || antiguedadDias(items[id]) > DIAS_MAXIMOS);
  });
  if (veredictos.size >= 8 && aRetirar.length > MAX_RETIRADAS_POR_PASADA(veredictos.size)) {
    for (const [id] of aRetirar) veredictos.set(id, { tipo: 'fallo', motivo: 'retirada_masiva_aplazada' });
    out.errores.push(`retirada_masiva_aplazada:${aRetirar.length}/${veredictos.size}`);
  }

  // Escritura única y síncrona sobre el catálogo actual.
  const productos = readProductsFromFile() as Array<Record<string, any>>;
  let cambiado = false;
  for (const [id, veredicto] of veredictos) {
    const v = items[id];
    const p = productos.find((x) => x.id === id);
    if (!p) { delete items[id]; continue; }
    out.revisadas += 1;
    const anota = (detalle: string) => { v.historial = [...v.historial, { en: ahora.toISOString(), detalle }].slice(-20); };
    let retirar: string | null = null;
    if (veredicto.tipo === 'ok') {
      v.fallos = 0; v.verificadoEn = ahora.toISOString(); v.sku ??= veredicto.sku;
      if (!hasAffiliateTracking(String(p.affiliateUrl ?? ''))) retirar = 'sin_enlace_de_afiliado';
      else {
        // En products.json la disponibilidad es `inStock`: true, false o ausente («Stock no indicado»).
        const stock = veredicto.disponibilidad === 'in_stock' ? true : undefined;
        if (p.price !== veredicto.precio || p.inStock !== stock) {
          anota(`precio ${p.price} → ${veredicto.precio}; existencias ${p.inStock ?? 'sin dato'} → ${stock ?? 'sin dato'}`);
          if (p.price !== veredicto.precio) { p.price = veredicto.precio; if (typeof p.originalPrice === 'number' && p.originalPrice <= veredicto.precio) delete p.originalPrice; }
          if (stock === undefined) delete p.inStock; else p.inStock = stock;
          p.availability = veredicto.disponibilidad;
          out.actualizadas += 1;
          if (!veredicto.ficha) delete p.lastPriceSync; // la fecha de una comprobación anterior no vale para otro precio (se fija la de ahora justo debajo)
        }
        if (veredicto.ficha) anotarComprobacion(p, { url: veredicto.ficha, precio: veredicto.precio, en: ahora.toISOString() });
        // Lectura real del anuncio, de su variante y de su afiliación (API oficial del programa): es la verificación del precio publicado.
        if (!veredicto.ficha) p.lastPriceSync = ahora.toISOString();
        p.capturedAt = ahora.toISOString(); v.precio = veredicto.precio; cambiado = true;
        if (p.retirado) { delete p.retirado; v.retirado = null; out.repuestas += 1; anota('repuesta en el escaparate'); }
      }
    } else if (veredicto.tipo === 'retirar') retirar = veredicto.motivo;
    else {
      if (veredicto.definitivoTras) v.fallos += 1; // un corte de la fuente no cuenta contra el anuncio
      out.errores.push(`${id}:${veredicto.motivo}`.slice(0, 160));
      if (veredicto.motivo === 'fuente_no_disponible' || veredicto.motivo === 'retirada_masiva_aplazada' || veredicto.motivo.startsWith('variacion_de_precio_sospechosa')) { /* dato dudoso: se conserva y se informa */ }
      else if (veredicto.definitivoTras && v.fallos >= veredicto.definitivoTras) retirar = veredicto.motivo;
      else if (antiguedadDias(v) > DIAS_MAXIMOS) retirar = 'sin_verificacion_reciente';
    }
    if (retirar && !p.retirado) {
      p.retirado = { motivo: retirar, en: ahora.toISOString() }; v.retirado = p.retirado; cambiado = true; out.retiradas += 1; anota(`retirada del escaparate: ${retirar}`);
    }
  }
  if (cambiado) writeProductsToFile(productos as never);
  guardarVigilados(items);
  return out;
}
