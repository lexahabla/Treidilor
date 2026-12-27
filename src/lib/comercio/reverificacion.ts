/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · REVERIFICACIÓN DE LO PUBLICADO
 * ==============================================================================
 * Comprueba precio, variante, disponibilidad, enlace y afiliación de las fichas
 * vigiladas. Qué significa cada fallo y qué efecto tiene lo decide `incidencias.ts`:
 * si falla el PROVEEDOR no se toca nada; si la OFERTA deja de estar demostrada se oculta
 * el precio (`ofertaEnDuda`); y si es el PRODUCTO, la ficha se retira (`retirado`).
 * Nada se borra y todo se repone solo en cuanto una lectura vuelve a ser correcta.
 * Una ausencia en una consulta de varios anuncios se confirma preguntando por cada uno, en días distintos, antes de retirar.
 * AliExpress: la API da precio y SKU, no existencias → disponibilidad «unknown».
 * ==============================================================================
 */
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { hayPresupuestoPara, registrarConsumoApi } from '../abastecimiento/estado';
import type { Politica } from '../abastecimiento/tipos';
import type { VarianteAliExpress } from '../abastecimiento/comprobacion';
import { AliExpressConnector, busquedaSinResultados, type DetalleAliExpress } from '../networks/connectors/aliexpress';
import { readProductsFromFile, writeProductsToFile } from '../productStore';
import { hasAffiliateTracking } from '../purchaseUrl';
import { anunciantePorId } from './anunciantes';
import { leerFichaComercio } from './fichaComercio';
import { anotarIncidencia, clasificarError, consultaNoConcedida, contarIncidencias, detieneLaPasada, efectoDe, falloGeneral, INCIDENCIAS, tocaComprobar, type ErrorProveedor, type Incidencia, type IncidenciaCerrada, type TipoIncidencia } from './incidencias';

export const ARCHIVO_VIGILADOS = 'comercio-vigilados.json';
export const DIAS_MAXIMOS = 3;
/** AliExpress: anuncios por consulta. Grupos de 20 (un rechazo sólo afecta al suyo) mientras quepan; hasta 50, el máximo de la API, si hay muchos. */
const LOTE_MIN = 20, LOTE_MAX = 50;
/** Grupos por ciclo a partir de los cuales se agrandan los lotes. */
const GRUPOS_COMODOS = 15;
/** Consultas a AliExpress por ciclo, con reintentos y confirmaciones: el resto del presupuesto diario es de las demás fases. */
export const CONSULTAS_MAX_CICLO = 25;
/** De ellas, las que se guardan para reintentar y para preguntar por un anuncio solo. */
export const CONFIRMACIONES_MAX = 8;
/** Toda ficha visible se comprueba al menos cada dos días mientras la capacidad lo permita; nunca menos de 50 por ciclo. */
const DIAS_VUELTA = 2, MINIMO_POR_CICLO = 50;
const ESPERAS_REINTENTO_MS = [2000, 5000];
/** Un grupo que no respondió se intenta otra vez al final de la pasada, cuando el límite de frecuencia ya ha pasado. */
const ESPERA_REPESCA_MS = 15_000;
/** Una lista de variantes de este tamaño puede estar cortada: no demuestra que falte ninguna. */
const TOPE_VARIANTES = 20;
/** Un cambio de precio mayor se considera un dato dudoso: no se aplica ni se retira, queda para una persona. */
export const VARIACION_SOSPECHOSA = 0.5;
/** Fichas NUEVAS que una pasada puede retirar como mucho; las demás esperan a la siguiente, ya sin precio. */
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
  /** Incidencia abierta de la oferta (null = última lectura correcta) y las ya cerradas. */
  incidencia?: Incidencia | null;
  incidencias?: IncidenciaCerrada[];
  /** Una persona aceptó este precio pese a la diferencia: vale para la siguiente lectura. */
  precioAceptado?: number;
}
export interface EstadoProveedor { ultimaRespuesta: string | null; ultimoError: { tipo: ErrorProveedor['tipo']; mensaje: string; en: string } | null }

interface ArchivoVigilados { items?: Record<string, Vigilado>; proveedores?: Record<string, EstadoProveedor> }
const leerArchivo = (): ArchivoVigilados => leerJson<ArchivoVigilados>(ARCHIVO_VIGILADOS, {});
export const leerVigilados = (): Record<string, Vigilado> => leerArchivo().items ?? {};
export const leerProveedores = (): Record<string, EstadoProveedor> => leerArchivo().proveedores ?? {};
export const guardarVigilados = (items: Record<string, Vigilado>, proveedores = leerProveedores()): void => escribirJson(ARCHIVO_VIGILADOS, { actualizadoEn: new Date().toISOString(), items, ...(Object.keys(proveedores).length ? { proveedores } : {}) });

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

/* ───────────── Decisión de una persona ───────────── */

/**
 * `aceptar`: el nuevo precio o la nueva variante que dio el proveedor son correctos para esta ficha. No publica nada: la próxima comprobación
 * tiene que volver a leer lo mismo para que el precio se muestre. `comprobar`: no esperar a la fecha prevista.
 */
export function decidirIncidencia(productId: string, accion: 'aceptar' | 'comprobar', ahora = new Date()): { ok: boolean; mensaje: string } {
  const items = leerVigilados(), v = items[productId], i = v?.incidencia;
  if (!i) return { ok: false, mensaje: 'Esa ficha ya no tiene una incidencia abierta.' };
  if (accion === 'aceptar') {
    if (!i.lectura || !['variante_distinta', 'variante_no_ofrecida', 'informacion_contradictoria'].includes(i.tipo)) return { ok: false, mensaje: 'No hay un precio o una variante que aceptar.' };
    if (i.lectura.sku) v.sku = i.lectura.sku;
    v.precioAceptado = i.lectura.precio;
    v.historial = [...v.historial, { en: ahora.toISOString(), detalle: `aceptado por una persona: ${i.lectura.precio} €${i.tipo === 'informacion_contradictoria' ? '' : ' de otra variante'}` }].slice(-20);
  }
  i.proxima = ahora.toISOString();
  guardarVigilados(items);
  return { ok: true, mensaje: accion === 'aceptar' ? 'Aceptado. El precio se mostrará cuando la próxima comprobación lo confirme.' : 'Se comprobará en el próximo ciclo.' };
}

export interface FilaIncidencia { productId: string; titulo: string; red: string; tipo: TipoIncidencia; etiqueta: string; explicacion: string; desde: string; veces: number; dias: number; proxima: string; persona: boolean; precioOculto: boolean; retirada: string | null; ultimaCorrecta: string | null; precio: number | null; lectura: Incidencia['lectura'] | null; aceptable: boolean; url: string | null; evidencias: Incidencia['evidencias'] }
/** Incidencias abiertas para el panel: antes las que necesitan a una persona y, dentro, las fichas todavía visibles. */
export const ordenarIncidencias = (l: FilaIncidencia[]): FilaIncidencia[] => l.sort((a, b) => Number(b.persona) - Number(a.persona) || Number(Boolean(a.retirada)) - Number(Boolean(b.retirada)) || a.desde.localeCompare(b.desde));
export function verIncidencias(): { filas: FilaIncidencia[]; porTipo: Partial<Record<TipoIncidencia, number>>; proveedores: Record<string, EstadoProveedor>; vigiladas: number; recuperadas: number } {
  const items = Object.values(leerVigilados()), porId = new Map((readProductsFromFile() as Array<Record<string, any>>).map((p) => [String(p.id), p]));
  const filas = ordenarIncidencias(items.filter((v) => v.incidencia && porId.has(v.productId)).map((v): FilaIncidencia => {
    const i = v.incidencia!, p = porId.get(v.productId)!, d = INCIDENCIAS[i.tipo];
    return { productId: v.productId, titulo: String(p.title ?? v.productId), red: v.red, tipo: i.tipo, etiqueta: d.etiqueta, explicacion: d.explicacion, desde: i.desde, veces: i.veces, dias: i.dias, proxima: i.proxima, persona: i.persona,
      precioOculto: Boolean(p.ofertaEnDuda), retirada: p.retirado?.motivo ?? null, ultimaCorrecta: v.verificadoEn, precio: v.precio, lectura: i.lectura ?? null, aceptable: Boolean(i.lectura) && d.ambito === 'oferta' && i.persona,
      url: v.red === 'aliexpress' ? `https://es.aliexpress.com/item/${encodeURIComponent(v.sourceId)}.html` : /^https:\/\//.test(String(v.urlComercio ?? '')) ? v.urlComercio! : null, evidencias: i.evidencias };
  }));
  return { filas, porTipo: contarIncidencias(items), proveedores: leerProveedores(), vigiladas: items.length, recuperadas: items.reduce((n, v) => n + (v.incidencias ?? []).filter((x) => x.resultado === 'recuperado').length, 0) };
}

export interface ContextoReverificacion {
  ahora?: Date;
  politica: Politica;
  fetchImpl?: typeof fetch;
  detalleAliExpress?: (ids: string[]) => Promise<Map<string, DetalleAliExpress>>;
  /** Variantes de un anuncio. Sin esto sólo se usa la API real si la política permite comprobar variantes (`comprobacionesPorRonda`). */
  variantesAliExpress?: (id: string) => Promise<VarianteAliExpress[]>;
  pausaMs?: number;
}
/** Registro de cada consulta a AliExpress: permite demostrar después qué respondió la fuente y cuántas veces se intentó. */
export interface GrupoConsultado { anuncios: number; intentos: number; respondio: boolean; devueltos: number; ausentes: number; error?: string; tipoError?: ErrorProveedor['tipo'] }
export interface ResultadoReverificacion {
  revisadas: number; actualizadas: number; retiradas: number; repuestas: number; errores: string[]; grupos: GrupoConsultado[];
  /** Fichas cuyo precio se ha dejado de mostrar en esta pasada, consultas individuales hechas e incidencias abiertas al terminar. */
  ocultadas: number; confirmaciones: number; incidencias: Partial<Record<TipoIncidencia, number>>;
}

type Veredicto =
  | { tipo: 'ok'; precio: number; disponibilidad: 'in_stock' | 'unknown'; sku?: string; ficha?: string }
  | { tipo: 'incidencia'; clase: TipoIncidencia; motivo: string; fuente: string; detalle: string; lectura?: { precio: number; sku?: string } }
  | { tipo: 'sin_dato'; motivo: string };
type Incidente = Extract<Veredicto, { tipo: 'incidencia' }>;

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

const antiguedad = (v: Vigilado): number => Date.parse(v.verificadoEn ?? '') || 0;
const unicos = (l: Vigilado[]): string[] => [...new Set(l.map((v) => v.sourceId))];

/**
 * Qué anuncios se consultan hoy. Primero las fichas visibles con una incidencia pendiente, después las visibles por antigüedad y al final las
 * retiradas a las que les toca. Las que aún esperan sólo ocupan huecos libres del último grupo: preguntar por ellas ahí no cuesta otra consulta.
 */
export function planDeConsulta(vigilados: Vigilado[], ahora: Date): { grupos: string[][]; deRelleno: Set<string> } {
  const L = vigilados.filter((v) => v.red === 'aliexpress').sort((a, b) => antiguedad(a) - antiguedad(b));
  const visibles = L.filter((v) => !v.retirado), sanas = visibles.filter((v) => !v.incidencia);
  const toca = [...visibles.filter((v) => v.incidencia && tocaComprobar(v.incidencia, ahora)), ...sanas.slice(0, Math.max(MINIMO_POR_CICLO, Math.ceil(sanas.length / DIAS_VUELTA))), ...L.filter((v) => v.retirado && tocaComprobar(v.incidencia, ahora))];
  const maxGrupos = CONSULTAS_MAX_CICLO - CONFIRMACIONES_MAX;
  const ids = unicos(toca).slice(0, maxGrupos * LOTE_MAX);
  const lote = Math.min(LOTE_MAX, Math.max(LOTE_MIN, Math.ceil(ids.length / GRUPOS_COMODOS)));
  const huecos = ids.length % lote ? lote - (ids.length % lote) : 0;
  const elegidos = new Set(ids), relleno = unicos(L.filter((v) => v.incidencia)).filter((x) => !elegidos.has(x)).slice(0, huecos);
  // Las dudosas se reparten entre los grupos: juntas darían una respuesta vacía, que no se distingue de un fallo del proveedor. Las sanas hacen de control.
  const deSanas = new Set(unicos(sanas)), dudosas = [...ids.filter((x) => !deSanas.has(x)), ...relleno], buenas = ids.filter((x) => deSanas.has(x));
  const grupos: string[][] = Array.from({ length: Math.ceil((ids.length + relleno.length) / lote) }, () => []);
  dudosas.forEach((x, i) => grupos[i % grupos.length].push(x));
  for (const g of grupos) g.push(...buenas.splice(0, lote - g.length));
  return { grupos, deRelleno: new Set(relleno) };
}

/** Juzga la lectura de un anuncio frente a lo publicado en una ficha. */
function juzgar(v: Vigilado, d: DetalleAliExpress): Veredicto {
  const inc = (clase: TipoIncidencia, motivo: string, detalle: string, lectura?: Incidente['lectura']): Veredicto => ({ tipo: 'incidencia', clase, motivo, fuente: 'aliexpress:productdetail.get', detalle, lectura });
  if (d.hostAfiliado !== 's.click.aliexpress.com') return inc('sin_afiliacion', 'sin_enlace_de_afiliado', `enlace de ${d.hostAfiliado || 'ninguna parte'}`);
  if (d.currency !== 'EUR' || !(d.price > 0)) return inc('precio_no_verificable', 'precio_no_verificable', `${d.price} ${d.currency}`);
  if (v.sku && d.skuId && v.sku !== d.skuId) return inc('variante_distinta', 'la_api_cotiza_otra_variante', `publicada ${v.sku}, cotizada ${d.skuId} a ${d.price} €`, { precio: d.price, sku: d.skuId });
  if (v.precio && d.price !== v.precioAceptado && Math.abs(d.price - v.precio) / v.precio > VARIACION_SOSPECHOSA) return inc('informacion_contradictoria', `variacion_de_precio_sospechosa:${v.precio}->${d.price}`, `${v.precio} € → ${d.price} €`, { precio: d.price, sku: d.skuId });
  return { tipo: 'ok', precio: d.price, disponibilidad: 'unknown', sku: d.skuId };
}

async function consultarAliExpress(ctx: ContextoReverificacion, lista: Vigilado[], ahora: Date, out: ResultadoReverificacion, hayPresupuesto: () => boolean, anotar: (red: string) => void): Promise<{ veredictos: Map<string, Veredicto>; proveedor: EstadoProveedor | null }> {
  const veredictos = new Map<string, Veredicto>();
  const { grupos, deRelleno } = planDeConsulta(lista, ahora);
  if (!grupos.length || !hayPresupuesto()) return { veredictos, proveedor: null };
  const conector = () => new AliExpressConnector();
  const consultar = ctx.detalleAliExpress ?? ((ids: string[]) => conector().getProductDetails(ids));
  const variantesDe = ctx.variantesAliExpress ?? (!ctx.detalleAliExpress && ctx.politica.descubrimiento?.comprobacionesPorRonda > 0 ? (id: string) => conector().getSkuDetails(id) : null);
  const detalles = new Map<string, DetalleAliExpress>(), respondidos = new Set<string>();
  let gastadas = 0, parar: ErrorProveedor | null = null, ultimoError: ErrorProveedor | null = null;
  const puede = () => !parar && gastadas < CONSULTAS_MAX_CICLO && hayPresupuesto();
  const gastar = () => { anotar('aliexpress'); gastadas += 1; }; // un intento rechazado también cuenta en el presupuesto diario

  const preguntar = async (ids: string[], esperas: number[]): Promise<GrupoConsultado> => {
    const g: GrupoConsultado = { anuncios: ids.length, intentos: 0, respondio: false, devueltos: 0, ausentes: 0 };
    let fallo: ErrorProveedor = { tipo: 'temporal_proveedor', esperarMs: null, mensaje: 'respuesta_vacia' };
    for (let intento = 0; !g.respondio && intento <= esperas.length && puede(); intento++) {
      if (intento) await dormir(ctx.pausaMs ?? Math.max(esperas[intento - 1], fallo.esperarMs ?? 0));
      gastar(); g.intentos += 1;
      try {
        const r = await consultar(ids);
        for (const [id, d] of r) detalles.set(id, d);
        g.respondio = r.size > 0; // vacío para TODO el grupo es un fallo de la fuente, no que se hayan retirado todos los anuncios
        g.devueltos = ids.filter((id) => r.has(id)).length;
        if (!g.respondio) fallo = { tipo: 'temporal_proveedor', esperarMs: null, mensaje: 'respuesta_vacia' };
      } catch (e) { fallo = clasificarError(e); if (detieneLaPasada(fallo)) parar = fallo; }
    }
    if (g.respondio) { g.ausentes = ids.length - g.devueltos; for (const id of ids) respondidos.add(id); }
    else { ultimoError = fallo; g.error = fallo.mensaje.slice(0, 160); g.tipoError = fallo.tipo; }
    return g;
  };

  const repesca: Array<{ ids: string[]; error?: string }> = [];
  for (const [i, ids] of grupos.entries()) {
    if (!puede()) break;
    if (i) await dormir(ctx.pausaMs ?? 1500);
    const g = await preguntar(ids, ESPERAS_REINTENTO_MS);
    out.grupos.push(g); if (!g.respondio) repesca.push({ ids, error: g.error });
  }
  // Si algún grupo sí respondió, el proveedor funciona: los que fallaron merecen otro intento con el límite de frecuencia ya pasado.
  for (const { ids } of respondidos.size ? repesca : []) {
    if (!puede()) break;
    await dormir(ctx.pausaMs ?? ESPERA_REPESCA_MS);
    out.grupos.push(await preguntar(ids, []));
  }
  const fallidos = repesca.filter((g) => !respondidos.has(g.ids[0]));
  for (const g of fallidos) out.errores.push(`aliexpress:${g.error}`.slice(0, 160));

  const consultados = lista.filter((v) => v.red === 'aliexpress' && grupos.some((g) => g.includes(v.sourceId)));
  const ausentes: Vigilado[] = [], variantes: Vigilado[] = [];
  for (const v of consultados) {
    const d = detalles.get(v.sourceId);
    if (d) { const j = juzgar(v, d); veredictos.set(v.productId, j); if (j.tipo === 'incidencia' && j.clase === 'variante_distinta' && v.sku) variantes.push(v); }
    else if (!respondidos.has(v.sourceId)) { if (!deRelleno.has(v.sourceId)) veredictos.set(v.productId, { tipo: 'sin_dato', motivo: 'fuente_no_disponible' }); }
    else if (!deRelleno.has(v.sourceId)) ausentes.push(v);
  }

  // ¿Falla la fuente a medias? Se mide sólo sobre las fichas que venían bien: las que ya tenían incidencia no cuentan otra vez.
  const sanas = consultados.filter((v) => !v.incidencia && !v.retirado && respondidos.has(v.sourceId));
  const malas = sanas.filter((v) => veredictos.get(v.productId)?.tipo !== 'ok');
  if (falloGeneral(sanas.length, malas.length)) {
    out.errores.push(`retirada_masiva_aplazada:${malas.length}/${sanas.length}`);
    for (const v of malas) { const j = veredictos.get(v.productId); if (j?.tipo === 'incidencia') out.errores.push(`${v.productId}:${j.motivo}`.slice(0, 160)); }
    for (const v of [...malas, ...ausentes]) veredictos.set(v.productId, { tipo: 'sin_dato', motivo: 'retirada_masiva_aplazada' });
    ausentes.length = 0; variantes.length = 0;
  }

  // Confirmación individual: antes lo visible, y dentro de eso lo que lleva más días en duda.
  const porUrgencia = (l: Vigilado[]) => [...l].sort((a, b) => Number(Boolean(a.retirado)) - Number(Boolean(b.retirado)) || (b.incidencia?.dias ?? 0) - (a.incidencia?.dias ?? 0) || antiguedad(b) - antiguedad(a));
  const poner = (v: Vigilado, clase: TipoIncidencia, detalle: string, fuente = 'aliexpress:productdetail.get') => veredictos.set(v.productId, { tipo: 'incidencia', clase, motivo: clase === 'ausente_confirmada' ? 'ausencia_confirmada' : 'la_api_no_devuelve_el_anuncio', fuente, detalle });
  for (const v of ausentes) poner(v, 'ausente_en_grupo', 'no vino en una consulta de varios anuncios que sí respondió');
  for (const id of unicos(porUrgencia(ausentes))) {
    if (!puede() || out.confirmaciones >= CONFIRMACIONES_MAX) break;
    await dormir(ctx.pausaMs ?? 1500);
    const suyas = ausentes.filter((v) => v.sourceId === id);
    gastar(); out.confirmaciones += 1;
    try {
      const d = (await consultar([id])).get(id);
      for (const v of suyas) if (d) veredictos.set(v.productId, juzgar(v, d)); else poner(v, 'ausente_confirmada', 'tampoco vino al preguntar sólo por él', 'aliexpress:productdetail.get (individual)');
    } catch (e) {
      if (busquedaSinResultados(e)) { for (const v of suyas) poner(v, 'ausente_confirmada', 'la consulta individual no da resultados', 'aliexpress:productdetail.get (individual)'); continue; }
      const f = clasificarError(e); ultimoError = f; if (detieneLaPasada(f)) parar = f;
    }
  }
  // Variante distinta: si la API de variantes está permitida, se busca la publicada antes de darla por perdida.
  for (const v of variantesDe ? porUrgencia(variantes) : []) {
    if (!puede() || out.confirmaciones >= CONFIRMACIONES_MAX) break;
    await dormir(ctx.pausaMs ?? 1500);
    gastar(); out.confirmaciones += 1;
    try {
      const l = await variantesDe!(v.sourceId), nuestra = l.find((x) => Number(x.id) === Number(v.sku));
      const previo = veredictos.get(v.productId) as Incidente;
      if (nuestra?.precio && nuestra.moneda === 'EUR') veredictos.set(v.productId, juzgar(v, { ...detalles.get(v.sourceId)!, price: nuestra.precio, skuId: v.sku! }));
      else if (l.length && l.length < TOPE_VARIANTES && !nuestra) veredictos.set(v.productId, { ...previo, clase: 'variante_no_ofrecida', motivo: 'la_variante_ya_no_se_ofrece', fuente: 'aliexpress:product.sku.detail.get', detalle: `${previo.detalle}; no está entre las ${l.length} variantes` });
    } catch (e) { if (consultaNoConcedida(e)) break; const f = clasificarError(e); ultimoError = f; if (detieneLaPasada(f)) parar = f; }
  }
  const error = parar ?? (fallidos.length ? ultimoError : null) as ErrorProveedor | null;
  return { veredictos, proveedor: { ultimaRespuesta: respondidos.size ? ahora.toISOString() : null, ultimoError: error ? { tipo: error.tipo, mensaje: error.mensaje.slice(0, 160), en: ahora.toISOString() } : null } };
}

/** Motivos que pone este módulo: sólo repone lo que él mismo retiró (un alta oculta del panel no se publica por estar bien de precio). */
const MOTIVOS_PROPIOS = new Set(['sin_verificacion_reciente', 'ausencia_confirmada', 'la_api_no_devuelve_el_anuncio', 'la_api_cotiza_otra_variante', 'la_variante_ya_no_se_ofrece', 'precio_no_verificable', 'sin_enlace_de_afiliado', 'anunciante_no_verificable', 'ficha_retirada_por_la_tienda', 'la_ficha_es_de_otro_producto', 'sin_existencias', 'sin_envio_al_mercado']);

export async function reverificar(ctx: ContextoReverificacion): Promise<ResultadoReverificacion> {
  const ahora = ctx.ahora ?? new Date();
  const out: ResultadoReverificacion = { revisadas: 0, actualizadas: 0, retiradas: 0, repuestas: 0, errores: [], grupos: [], ocultadas: 0, confirmaciones: 0, incidencias: {} };
  const alEmpezar = leerVigilados();
  const lista = Object.values(alEmpezar);
  if (!lista.length) return out;
  const hayPresupuesto = () => hayPresupuestoPara(ctx.politica, 1, ahora);
  const anotar = (red: string) => registrarConsumoApi(red, 1, { global: ctx.politica.presupuestoApiDiario }, ahora, 'reverificacion');
  const { veredictos, proveedor } = await consultarAliExpress(ctx, lista, ahora, out, hayPresupuesto, anotar);

  // Fichas de comercios (Awin): una página cada una, las más antiguas primero para que con más de 40 también den todas la vuelta.
  const paginas = lista.filter((x) => x.red === 'awin').sort((a, b) => antiguedad(a) - antiguedad(b)).slice(0, 40);
  const retirar = (v: Vigilado, clase: TipoIncidencia, motivo: string, detalle = motivo): void => { veredictos.set(v.productId, { tipo: 'incidencia', clase, motivo, fuente: 'ficha_del_comercio', detalle }); };
  for (const v of paginas) {
    const a = anunciantePorId(v.anuncianteId ?? '');
    if (!a || !v.urlComercio) { retirar(v, 'sin_afiliacion', 'anunciante_no_verificable'); continue; }
    if (!hayPresupuesto()) break;
    const r = await leerFichaComercio(v.urlComercio, a, { fetchImpl: ctx.fetchImpl, ahora, variante: v.variante });
    anotar('comercio');
    const f = r.ficha;
    if (!f) { if (r.error === 'ficha_retirada') retirar(v, 'producto_eliminado', 'ficha_retirada_por_la_tienda'); else veredictos.set(v.productId, { tipo: 'sin_dato', motivo: r.error ?? 'ficha_no_leida' }); }
    else if (v.gtin && f.gtin?.replace(/^0+/, '') !== v.gtin.replace(/^0+/, '')) retirar(v, 'otro_producto', 'la_ficha_es_de_otro_producto', `GTIN ${v.gtin} → ${f.gtin ?? 'sin GTIN'}`);
    else if (f.disponibilidad !== 'in_stock') retirar(v, 'producto_agotado', 'sin_existencias', String(f.disponibilidad));
    else if (f.enviaA.length ? !f.enviaA.includes(a.mercado) : !a.envioDeclarado) retirar(v, 'producto_agotado', 'sin_envio_al_mercado');
    else if (f.precio === null || f.moneda !== a.moneda) retirar(v, 'precio_no_verificable', 'precio_no_verificable', `${f.precio} ${f.moneda}`);
    else veredictos.set(v.productId, { tipo: 'ok', precio: f.precio, disponibilidad: 'in_stock', ficha: f.url });
    await dormir(ctx.pausaMs ?? 1500);
  }
  const leidas = paginas.filter((v) => veredictos.has(v.productId) && !v.incidencia && !v.retirado), malas = leidas.filter((v) => veredictos.get(v.productId)!.tipo === 'incidencia');
  if (falloGeneral(leidas.length, malas.length)) { out.errores.push(`retirada_masiva_aplazada:${malas.length}/${leidas.length}`); for (const v of malas) veredictos.set(v.productId, { tipo: 'sin_dato', motivo: 'retirada_masiva_aplazada' }); }

  // Escritura única y síncrona sobre el catálogo actual.
  const productos = readProductsFromFile() as Array<Record<string, any>>;
  const porId = new Map(productos.map((p) => [String(p.id), p]));
  const en = ahora.toISOString();
  const aRetirar: Array<{ v: Vigilado; p: Record<string, any>; motivo: string }> = [];
  const items = leerVigilados(); // la pasada dura minutos: lo que otra tarea o una persona haya anotado mientras tanto se respeta
  let cambiado = false;
  const anota = (v: Vigilado, detalle: string) => { v.historial = [...v.historial, { en, detalle }].slice(-20); };
  const abrir = (v: Vigilado, p: Record<string, any>, j: Incidente) => {
    const { incidencia, cerrada } = anotarIncidencia(v.incidencia, j.clase, { fuente: j.fuente, detalle: j.detalle }, ahora, j.lectura ? { ...j.lectura, en } : undefined);
    if (cerrada) v.incidencias = [...(v.incidencias ?? []), cerrada].slice(-20);
    v.incidencia = incidencia; v.fallos = incidencia.veces;
    out.errores.push(`${v.productId}:${j.motivo}`.slice(0, 160));
    // Los hechos del producto (agotado, eliminado, sin afiliación) y un precio que la propia tienda no da se aplican ya, como siempre en Awin.
    const efecto = v.red === 'awin' ? 'retirar' : efectoDe(incidencia, v.verificadoEn, ahora);
    if (efecto === 'ninguno') return;
    if (p.ofertaEnDuda?.motivo !== j.clase) {
      if (!p.ofertaEnDuda && !p.retirado) { out.ocultadas += 1; anota(v, `precio oculto: ${INCIDENCIAS[j.clase].etiqueta.toLowerCase()}`); }
      p.ofertaEnDuda = { motivo: j.clase, desde: incidencia.desde }; cambiado = true;
    }
    if (efecto === 'retirar' && !p.retirado) aRetirar.push({ v, p, motivo: INCIDENCIAS[j.clase].ambito === 'oferta' && j.clase !== 'ausente_confirmada' && v.red !== 'awin' ? 'sin_verificacion_reciente' : j.motivo });
  };
  for (const [id, j] of veredictos) {
    const v = items[id];
    const p = porId.get(id);
    if (!p) { delete items[id]; continue; }
    if (!v || v.sku !== alEmpezar[id].sku || v.precioAceptado !== alEmpezar[id].precioAceptado) continue; // decidida mientras se consultaba: se juzga en la próxima
    out.revisadas += 1;
    if (j.tipo === 'ok' && !hasAffiliateTracking(String(p.affiliateUrl ?? ''))) { abrir(v, p, { tipo: 'incidencia', clase: 'sin_afiliacion', motivo: 'sin_enlace_de_afiliado', fuente: 'ficha', detalle: 'el enlace guardado no lleva afiliación' }); continue; }
    if (j.tipo === 'incidencia') { abrir(v, p, j); continue; }
    if (j.tipo === 'sin_dato') {
      out.errores.push(`${id}:${j.motivo}`.slice(0, 160)); // un corte de la fuente no cuenta contra el anuncio
      const ref = v.verificadoEn ?? v.inscritoEn;
      if (v.red === 'awin' && j.motivo !== 'retirada_masiva_aplazada' && !p.retirado && !(ahora.getTime() - Date.parse(ref ?? '') <= DIAS_MAXIMOS * 86_400_000)) aRetirar.push({ v, p, motivo: 'sin_verificacion_reciente' });
      continue;
    }
    v.fallos = 0; v.verificadoEn = en; v.sku ??= j.sku; delete v.precioAceptado;
    if (v.incidencia) { v.incidencias = [...(v.incidencias ?? []), { tipo: v.incidencia.tipo, desde: v.incidencia.desde, hasta: en, veces: v.incidencia.veces, resultado: 'recuperado' as const }].slice(-20); v.incidencia = null; }
    if (p.ofertaEnDuda) { delete p.ofertaEnDuda; anota(v, 'precio visible de nuevo'); }
    // En products.json la disponibilidad es `inStock`: true, false o ausente («Stock no indicado»).
    const stock = j.disponibilidad === 'in_stock' ? true : undefined;
    if (p.price !== j.precio || p.inStock !== stock) {
      anota(v, `precio ${p.price} → ${j.precio}; existencias ${p.inStock ?? 'sin dato'} → ${stock ?? 'sin dato'}`);
      if (p.price !== j.precio) { p.price = j.precio; if (typeof p.originalPrice === 'number' && p.originalPrice <= j.precio) delete p.originalPrice; }
      if (stock === undefined) delete p.inStock; else p.inStock = stock;
      p.availability = j.disponibilidad;
      out.actualizadas += 1;
      if (!j.ficha) delete p.lastPriceSync; // la fecha de una comprobación anterior no vale para otro precio (se fija la de ahora justo debajo)
    }
    if (j.ficha) anotarComprobacion(p, { url: j.ficha, precio: j.precio, en });
    // Lectura real del anuncio, de su variante y de su afiliación (API oficial del programa): es la verificación del precio publicado.
    if (!j.ficha) p.lastPriceSync = en;
    p.capturedAt = en; v.precio = j.precio; cambiado = true;
    if (p.retirado && (v.retirado || MOTIVOS_PROPIOS.has(p.retirado.motivo))) { delete p.retirado; v.retirado = null; out.repuestas += 1; anota(v, 'repuesta en el escaparate'); }
  }
  // Tope de retiradas NUEVAS por pasada: primero las que llevan más tiempo mal. Las que esperan ya no muestran precio.
  const tope = MAX_RETIRADAS_POR_PASADA(veredictos.size);
  aRetirar.sort((x, y) => Date.parse(x.v.incidencia?.desde ?? en) - Date.parse(y.v.incidencia?.desde ?? en));
  for (const [i, { v, p, motivo }] of aRetirar.entries()) {
    if (i >= tope) { out.errores.push(`${v.productId}:retirada_aplazada_por_tope`.slice(0, 160)); continue; }
    p.retirado = { motivo, en }; v.retirado = p.retirado; cambiado = true; out.retiradas += 1; anota(v, `retirada del escaparate: ${motivo}`);
  }
  // Si el catálogo no se puede guardar, tampoco se guarda la vigilancia: quedaría diciendo que se aplicó algo que no está en la web.
  if (cambiado && !writeProductsToFile(productos as never)) {
    out.errores.unshift('catalogo_no_guardado');
    Object.assign(out, { actualizadas: 0, retiradas: 0, repuestas: 0, ocultadas: 0, incidencias: contarIncidencias(lista) });
    return out;
  }
  const previo = leerProveedores();
  guardarVigilados(items, proveedor ? { ...previo, aliexpress: { ultimaRespuesta: proveedor.ultimaRespuesta ?? previo.aliexpress?.ultimaRespuesta ?? null, ultimoError: proveedor.ultimoError } } : previo);
  out.incidencias = contarIncidencias(Object.values(items));
  return out;
}
