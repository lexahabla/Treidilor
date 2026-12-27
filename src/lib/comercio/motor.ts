/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL AUTÓNOMO
 * ==============================================================================
 * investigar → detectar → puntuar → seleccionar → enriquecer → borrador/listo →
 * publicar → revalidar lo publicado → medir → ajustar.
 *
 * No crea motores paralelos: la investigación usa `runResearch`, los candidatos
 * y la puerta son los de abastecimiento, y la publicación la hace el CIRCUITO
 * existente (lote, importador JSON, integridad, reversión y parada).
 *
 * Interruptores (todos): `CATALOG_DISCOVERY_ENABLED=true`, `comercio.modo`
 * distinto de `off` en la política, sin parada activa. Para publicar además
 * `modo: "auto"` y que `CATALOG_AUTOIMPORT_ENABLED` no sea "false".
 * Los borradores viven en `comercio-productos.json`: nunca en products.json.
 * ==============================================================================
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { idEnCatalogo } from '../categoriasComerciales';
import { hayTrabajoVivo, iniciarTrabajo, recogerCortados } from '../abastecimiento/actividad';
import { hayRelevo } from '../abastecimiento/relevo';
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { construirCandidatos, registroDeImportacion, resumirCandidatos } from '../abastecimiento/candidatos';
import { ejecutarCircuito, soltarCerrojo, tomarCerrojo } from '../abastecimiento/circuito';
import { conOrigen, hayPresupuestoPara, leerEstado, registrarConsumoApi } from '../abastecimiento/estado';
import { calcularCandidatos, ejecutarLote, type Contexto } from '../abastecimiento/lotes';
import { processChunk } from '../jsonImport/service';
import type { DetalleAliExpress } from '../networks/connectors/aliexpress';
import { asinsDeInvestigacion, buscarAmazon, registroDeAsin } from './amazon';
import { puertaCatalogo } from '../networks/amazon/puertas';
import { descubrirFuentes, leerFuentes, listaDeFuentes, motivoDesactivada, observar } from './fuentes';
import { actualizarPortada, leerEstadoPortada } from './portada';
import type { TipoIncidencia } from './incidencias';
import { leerVigilados, marcarPrecioComprobado, reverificar, vigilar, type GrupoConsultado } from './reverificacion';
import { cargarPolitica, evaluarCandidato, interruptorComercialActivo, motivosPublicacion, titulosCasiIdenticos } from '../abastecimiento/politica';
import type { Candidato, Politica } from '../abastecimiento/tipos';
import { getAnalyticsEvents, getProductAnalytics } from '../analytics';
import { loadDeletedSnapshot } from '../deletedIdentity';
import { filasDeAnunciantes } from './feeds';
import { readProductsFromFile } from '../productStore';
import { descubrimientoGlobalActivo } from '../abastecimiento/descubrimiento';
import { getCategories } from '../categories';
import { clasificarProducto } from '../taxonomia/clasificar';
import { anunciantePorId, categoriaDeclarada, clasificarPorTitulo, raizDeCategoria, type Anunciante } from './anunciantes';
import { preciosDeCompetidores } from './competidores';
import { leerFichaComercio, urlDelComercio, type FichaComercio } from './fichaComercio';
import { anunciantesActivos, contenidoAutorizado } from './autorizaciones';
import { estaEnEspanol } from './idioma';
import { consultar, guardarInvestigacion, investigarMercado, leerInvestigacion, type OpcionesInvestigacion } from './investigacion';
import { decidir, preciosObservados, puntuar, type Puntuacion } from './puntuacion';

export const ARCHIVO_PRODUCTOS = 'comercio-productos.json';
export const ARCHIVO_ESTADO = 'comercio-estado.json';
export const ARCHIVO_BORRADORES = 'comercio-borradores.json';
export const ARCHIVO_ASIN = 'comercio-asin.json';
const MAX_BORRADORES = 600;
const MAX_REGISTROS = 800;
const MAX_EJECUCIONES = 60;

export type EstadoComercial = 'DISCOVERED' | 'RESEARCHED' | 'SELECTED' | 'DRAFT' | 'READY' | 'PUBLISHED' | 'REJECTED' | 'ERROR';

export interface Registro {
  clave: string;
  estado: EstadoComercial;
  titulo: string;
  marca: string;
  gtin: string;
  sku: string;
  tipo: string;
  raiz: string | null;
  precio: number | null;
  anuncianteId: string;
  comercio: string;
  urlComercio: string | null;
  variante?: { referencia?: string; id?: string };
  decision?: string;
  puntuacion?: Puntuacion;
  /** Puntuaciones anteriores conservadas al cambiar las reglas (nunca se reescriben). */
  historial?: Array<{ en: string; reglas: string; total: number; confianza: string; dimensiones: Record<string, number>; decision?: string }>;
  /**
   * Ficha ya publicada que, con las reglas vigentes, ya no supera los criterios: NO se retira (es reversible y la decide una persona),
   * pero no se destaca en la portada y el motor le busca datos nuevos. Se limpia sola si vuelve a superarlos.
   */
  revision?: { estado: 'reevaluar'; desde: string; en: string; motivo: string; total: number; confianza: string; decision: string; reglas: string };
  /** Notas añadidas después (p. ej. recálculos con reglas nuevas de productos ya publicados). */
  anotaciones?: Array<Record<string, unknown>>;
  razones: string[];
  ficha?: FichaComercio | null;
  productId?: string;
  descubiertoEn: string;
  investigadoEn?: string;
  enriquecidoEn?: string;
  publicadoEn?: string;
  actualizadoEn: string;
}

export interface Ejecucion {
  clave: string;
  empezada: string;
  terminada: string | null;
  modo: 'dry' | 'auto';
  actor: string;
  metricas: { consultas: number; filas: number; descubiertos: number; enriquecidos: number; seleccionados: number; observacion: number; descartados: number; borradores: number; listos: number; publicados: number; publicables: number; revalidados: number; actualizados: number; retirados: number; repuestos: number; borradoresImportados: number; asinDetectados: number; fuentesNuevas: number; preciosDeCompetencia: number };
  portada?: string;
  amazon?: string;
  /** Consultas de la reverificación de este ciclo (una entrada por grupo de AliExpress). */
  reverificacion?: { revisadas: number; actualizadas: number; retiradas: number; grupos: GrupoConsultado[]; ocultadas?: number; confirmaciones?: number; incidencias?: Partial<Record<TipoIncidencia, number>> };
  publicacion: { mensaje: string; seleccion: string[]; excluidos: Record<string, number>; productos: string[] } | null;
  errores: string[];
  /** Fases en orden, con su inicio y duración; la última sin `ms` es la que estaba en curso si el ciclo se cortó. */
  fases?: Array<{ fase: string; inicio: string; ms?: number }>;
  /** Mayor tiempo seguido (ms) que el proceso estuvo sin poder atender otras tareas durante el ciclo. */
  bloqueoMaximoMs?: number;
}

/** Cede el hilo para que la web siga atendiendo peticiones entre tramos de cálculo. */
const ceder = () => new Promise<void>((r) => setImmediate(r));
const CEDER_CADA = 100;

export interface EstadoMotor { ejecuciones: Ejecucion[]; ajustes: Array<{ en: string; detalle: string }> }

export const leerProductosComerciales = (): Record<string, Registro> => leerJson<{ items?: Record<string, Registro> }>(ARCHIVO_PRODUCTOS, {}).items ?? {};
export const leerEstadoMotor = (): EstadoMotor => ({ ejecuciones: [], ajustes: [], ...leerJson<Partial<EstadoMotor>>(ARCHIVO_ESTADO, {}) });

function guardarProductos(items: Record<string, Registro>): void {
  // Trazabilidad: si las reglas de puntuación cambiaron desde lo guardado, la puntuación anterior pasa al historial.
  const previos = leerProductosComerciales();
  for (const r of Object.values(items)) {
    const antes = previos[r.clave];
    if (!antes) continue;
    let hist = r.historial ?? antes.historial ?? [];
    const v = antes.puntuacion?.reglas ?? 'p1';
    if (antes.puntuacion && r.puntuacion && v !== (r.puntuacion.reglas ?? 'p1') && !hist.some((h) => h.reglas === v)) {
      hist = [...hist, { en: new Date().toISOString(), reglas: v, total: antes.puntuacion.total, confianza: antes.puntuacion.confianza, dimensiones: antes.puntuacion.dimensiones, decision: antes.decision }].slice(-12);
    }
    if (hist.length) r.historial = hist;
    if (!r.anotaciones && antes.anotaciones) r.anotaciones = antes.anotaciones;
  }
  const orden = Object.values(items).sort((a, b) => Number(Boolean(b.productId)) - Number(Boolean(a.productId)) || (b.puntuacion?.total ?? 0) - (a.puntuacion?.total ?? 0) || b.actualizadoEn.localeCompare(a.actualizadoEn)).slice(0, MAX_REGISTROS);
  escribirJson(ARCHIVO_PRODUCTOS, { actualizadoEn: new Date().toISOString(), items: Object.fromEntries(orden.map((r) => [r.clave, r])) });
}
function guardarEjecucion(e: Ejecucion): void {
  const estado = leerEstadoMotor();
  estado.ejecuciones = [...estado.ejecuciones.filter((x) => x.empezada !== e.empezada), e].slice(-MAX_EJECUCIONES);
  escribirJson(ARCHIVO_ESTADO, estado);
}

export interface ContextoMotor extends OpcionesInvestigacion {
  politica?: Politica;
  filas?: () => Promise<Array<Record<string, string>>>;
  /** Pausa entre fichas del comercio (ms). */
  pausaMs?: number;
  actor?: string;
  /** Fuerza simulación aunque el modo sea auto. */
  simular?: boolean;
  detalleAliExpress?: (ids: string[]) => Promise<Map<string, DetalleAliExpress>>;
  amazon?: typeof buscarAmazon;
  /** Sólo manual: permite búsquedas nuevas de investigación (consumen los créditos diarios). */
  permitirBusquedas?: boolean;
}

export function condicionesMotor(ctx: ContextoMotor = {}): { puede: boolean; motivos: string[]; modo: 'off' | 'dry' | 'auto' } {
  const cargada = ctx.politica ? { politica: ctx.politica, errores: [] as string[] } : cargarPolitica();
  const motivos: string[] = [];
  if (!descubrimientoGlobalActivo()) motivos.push('interruptor_global_apagado:CATALOG_DISCOVERY_ENABLED');
  if (cargada.errores.length) motivos.push('politica_con_errores');
  if (cargada.politica.comercio.modo === 'off') motivos.push('motor_en_off');
  const l = leerEstado();
  if (!l.legible) motivos.push('estado_ilegible');
  else if (l.estado.parada.activa) motivos.push('parada_automatica_activa');
  // En este proceso o en otro contenedor que comparta los datos (también durante la publicación, ya sin cerrojo).
  if (enCurso || hayTrabajoVivo('motor')) motivos.push('ciclo_en_curso');
  if (hayTrabajoVivo('mantenimiento')) motivos.push('mantenimiento_en_curso');
  if (hayRelevo()) motivos.push('despliegue_en_curso');
  return { puede: motivos.length === 0, motivos, modo: cargada.politica.comercio.modo };
}

/* ───────────────────────── Oferta (fila del feed) ───────────────────────── */

const limpio = (s: unknown, max = 300) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export interface Oferta {
  a: Anunciante; id: string; sku: string; referencia: string; gtin: string; marca: string; titulo: string; tipo: string; ruta: string; raiz: string | null;
  precio: number | null; moneda: string; stock: boolean | null; descripcion: string; urlComercio: string | null; afiliado: string; imagenes: string[];
  /** Motivo de la clasificación cuando el anunciante clasifica por título. */
  clasificacion?: string;
}

export function ofertaDeFila(f: Record<string, string>): Oferta | null {
  const a = anunciantePorId(f.merchant_id ?? '');
  const id = limpio(f.aw_product_id, 30);
  if (!a || !/^\d{1,20}$/.test(id)) return null;
  const ruta = limpio(f.merchant_product_category_path || f.merchant_category, 200);
  const precio = Number(String(f.search_price ?? '').replace(',', '.'));
  const stock = String(f.in_stock ?? '').trim();
  const porTitulo = a.clasificacionPorTitulo ? clasificarPorTitulo(a, limpio(f.product_name, 200)) : null;
  let afiliado = '';
  try { const u = new URL(f.aw_deep_link ?? ''); if (u.protocol === 'https:' && /(^|\.)awin1\.com$/.test(u.hostname)) afiliado = u.toString(); } catch { /* sin enlace válido */ }
  return {
    a, id, sku: limpio(f.merchant_product_id, 60), referencia: limpio(f.mpn, 60), gtin: [f.ean, f.product_gtin].map((x) => String(x ?? '').trim()).find((x) => /^\d{8,14}$/.test(x)) ?? '', marca: limpio(f.brand_name, 80),
    titulo: limpio(f.product_name, 200), tipo: porTitulo ? porTitulo.tipo ?? '' : categoriaDeclarada(a, ruta)?.tipo ?? ruta.split('>').pop()?.trim() ?? '', ruta, raiz: porTitulo ? porTitulo.raiz : raizDeCategoria(a, ruta), clasificacion: porTitulo?.motivo,
    precio: Number.isFinite(precio) && precio > 0 ? precio : null, moneda: limpio(f.currency, 3).toUpperCase(),
    // Existencias SÓLO si el feed las declara: una columna vacía es «desconocido», nunca «en stock».
    stock: stock === '' || String(f.is_for_sale ?? '').trim() === '0' ? null : stock === '1',
    descripcion: limpio(f.description, 1500), urlComercio: urlDelComercio(f.merchant_deep_link ?? '', a), afiliado,
    imagenes: [f.merchant_image_url, f.large_image, f.aw_image_url, f.alternate_image].map((x) => String(x ?? '').trim()).filter((x) => /^https:\/\//.test(x)),
  };
}

const sinTildes = (t: string) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function motivosDeOferta(o: Oferta): string[] {
  const m: string[] = [];
  if (!o.gtin) m.push('sin_gtin');
  if (!o.sku) m.push('sin_referencia_del_comercio');
  if (!o.marca) m.push('sin_marca');
  if (o.titulo.length < 5) m.push('sin_titulo');
  if (o.precio === null || o.moneda !== o.a.moneda) m.push('sin_precio_en_euros');
  if (o.stock !== true) m.push(o.stock === false ? 'sin_existencias' : 'existencias_no_declaradas');
  if (o.descripcion.length < 80) m.push('descripcion_insuficiente');
  if (!o.urlComercio) m.push('sin_ficha_del_comercio');
  if (!o.afiliado) m.push('sin_enlace_de_afiliado');
  if (!o.imagenes.length) m.push('sin_imagen');
  if (!o.raiz) m.push(o.clasificacion && o.clasificacion !== 'clasificado_por_titulo' ? o.clasificacion : 'categoria_sin_destino');
  if (o.a.afirmacionesSinVerificar && new RegExp(o.a.afirmacionesSinVerificar, 'i').test(sinTildes(`${o.titulo} ${o.descripcion}`))) m.push('afirmacion_regulatoria_sin_verificar');
  return m;
}

/** La ficha del comercio debe confirmar identidad, precio, existencias y envío AHORA. */
export function motivosDeFicha(o: Oferta, f: FichaComercio): string[] {
  const m: string[] = [];
  // Identidad: el GTIN de la ficha, o (con varias variantes) la variante localizada por su referencia. Un GTIN distinto siempre bloquea.
  // Una ficha sin GTIN se acepta sólo si identifica la variante o si su referencia es la del propio feed (el mismo código del comercio).
  const mismaReferencia = Boolean(f.sku) && [o.sku, o.referencia].filter(Boolean).includes(String(f.sku));
  if (f.gtin ? f.gtin.replace(/^0+/, '') !== o.gtin.replace(/^0+/, '') : !f.varianteConfirmada && !mismaReferencia) m.push('gtin_no_coincide');
  if (f.precio !== null && o.precio !== null && Math.abs(f.precio - o.precio) / o.precio > 0.3) m.push('precio_incoherente_con_el_feed');
  if (f.precio === null || f.moneda !== o.a.moneda) m.push('precio_no_declarado_en_la_ficha');
  if (f.disponibilidad !== 'in_stock') m.push(f.disponibilidad === 'out_of_stock' ? 'sin_existencias' : 'existencias_no_declaradas');
  if (f.enviaA.length ? !f.enviaA.includes(o.a.mercado) : !o.a.envioDeclarado) m.push('envio_al_mercado_no_declarado');
  if (!f.nombre) m.push('ficha_sin_nombre');
  if (!descripcionEnEspanol(o, f)) m.push('descripcion_no_esta_en_espanol');
  return m;
}

/** La descripción del feed del anunciante, si está en español. No se extrae texto de las páginas del comercio ni se traduce nada. */
export function descripcionEnEspanol(o: Oferta, f?: FichaComercio): string | null {
  return [o.descripcion, f?.descripcion ?? ''].find((d) => d.length >= 80 && estaEnEspanol(d)) ?? null;
}

const fechaES = (iso: string) => new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Madrid' }).format(new Date(iso));

/** Producto canónico verificado: es lo que entra en la puerta de publicación existente. Ningún texto lo redacta una IA. */
export function productoVerificado(o: Oferta, f: FichaComercio): Record<string, unknown> {
  const descripcion = `${descripcionEnEspanol(o, f) ?? o.descripcion} Descripción facilitada por ${o.a.nombre}. Precio y existencias comprobados en la tienda el ${fechaES(f.consultadoEn)}. ${o.a.envio}`;
  return {
    network: 'awin', externalId: o.id, affiliateUrl: o.afiliado, directUrl: f.url, title: o.titulo, description: descripcion, price: f.precio, currency: o.a.moneda,
    inStock: true, availability: 'in_stock', category: o.tipo || o.ruta, brand: o.marca, gtin: f.gtin ?? o.gtin, merchantName: o.a.nombre, merchantId: o.a.id,
    mainImage: o.imagenes[0], extraImages: o.imagenes.slice(1), mercado: o.a.mercado, envioVerificado: true, categoriaOrigen: o.ruta, syncedAt: f.consultadoEn,
    verificacion: { varianteId: String(f.gtin ?? f.sku ?? o.sku), varianteNombre: f.nombre, precio: f.precio, moneda: o.a.moneda, disponibilidad: f.disponibilidad, descripcion, fuente: `Ficha pública de ${o.a.nombre} y feed de Awin`, verificadoEn: f.consultadoEn },
  };
}

/** Fuente de candidatos del motor para el lote/circuito existentes. La categoría es la que declara el comercio. */
export function fuenteDeCandidatos(productos: Array<Record<string, unknown>>, rechazados: Record<string, unknown> = {}): NonNullable<Contexto['fuente']> {
  return async () => {
    const categorias = getCategories();
    const r = construirCandidatos(productos as never[], readProductsFromFile(), {
      eliminados: loadDeletedSnapshot(), rechazados: rechazados as never,
      clasificar: (e) => {
        const p = productos.find((x) => x.title === e.titulo) as { categoriaOrigen?: string; merchantId?: string } | undefined;
        const a = anunciantePorId(String(p?.merchantId ?? ''));
        const raiz = a ? raizDeCategoria(a, String(p?.categoriaOrigen ?? '')) : null;
        if (!raiz || !categorias.some((c) => c.id === idEnCatalogo(raiz, categorias))) return { categoriaId: null, subcategoriaId: null, familiaId: null, confianza: 'sin_clasificar', motivo: 'categoria_del_comercio_sin_destino' };
        const propia = clasificarProducto({ titulo: e.titulo });
        const sub = propia.categoriaId === raiz && categorias.some((c) => c.id === idEnCatalogo(String(propia.subcategoriaId), categorias) && c.parentId === idEnCatalogo(raiz, categorias)) ? propia.subcategoriaId : null;
        return { categoriaId: raiz, subcategoriaId: sub, familiaId: null, confianza: 'segura', motivo: 'categoria_declarada_por_el_comercio' };
      },
    });
    const cache = new Map<string, Record<string, any>>();
    r.candidatos.forEach((c: Candidato, i: number) => cache.set(c.clave, productos[i] as Record<string, any>));
    return { candidatos: r.candidatos, resumen: resumirCandidatos(r.candidatos), cache, clasificadorDisponible: true, sincronizadoEn: new Date().toISOString() };
  };
}

/**
 * Vuelve a puntuar lo ya publicado con las reglas y la evidencia de hoy. La puntuación REGISTRADA no se toca: sólo se marca o se
 * desmarca `revision`. Devuelve cuántas fichas cambiaron de estado.
 */
export function actualizarRevisiones(items: Record<string, Registro>, ofertas: Map<string, Oferta>, inv: ReturnType<typeof leerInvestigacion>, umbral: number, rendimiento: Record<string, { visitas: number; salidas: number }>, ahora: Date): number {
  let cambios = 0;
  for (const r of Object.values(items)) {
    const o = ofertas.get(r.clave);
    if (r.estado !== 'PUBLISHED' || !r.ficha || !o) continue;
    const p = puntuar({ titulo: o.titulo, marca: o.marca, tipo: o.tipo, raiz: o.raiz ?? '', precio: r.ficha.precio ?? o.precio ?? 0, descripcion: o.descripcion, imagenes: o.imagenes.length, gtin: o.gtin }, o.a, inv, r.ficha, rendimiento[o.raiz ?? '']);
    const decision = decidir(p, umbral);
    if (decision === 'seleccionado') { if (r.revision) { delete r.revision; cambios++; } continue; }
    if (!r.revision) cambios++;
    r.revision = { estado: 'reevaluar', desde: r.revision?.desde ?? ahora.toISOString(), en: ahora.toISOString(), motivo: `Con las reglas ${p.reglas ?? ''} puntúa ${p.total}/100 con confianza ${p.confianza}: ya no supera los criterios (umbral ${umbral}, confianza alta).`, total: p.total, confianza: p.confianza, decision, reglas: p.reglas ?? '' };
  }
  return cambios;
}

/** Revisión de lo publicado con las ofertas indicadas (cualquier fuente, también la copia local de los feeds). Guarda sólo si algo cambió. */
export function reevaluarPublicados(filas: Array<Record<string, string>>, ahora: Date, politica: Politica, corregir = true): { revisados: number; cambios: number; marcados: string[] } {
  const items = leerProductosComerciales();
  const ofertas = new Map<string, Oferta>();
  for (const f of filas) { const o = ofertaDeFila(f); if (o) ofertas.set(`awin:${o.id}:${o.a.mercado}`, o); }
  const revisados = Object.values(items).filter((r) => r.estado === 'PUBLISHED' && r.ficha && ofertas.has(r.clave)).length;
  const cambios = actualizarRevisiones(items, ofertas, leerInvestigacion(), politica.comercio.umbralSeleccion, rendimientoPorRaiz(ahora), ahora);
  if (cambios && corregir) guardarProductos(items);
  return { revisados, cambios, marcados: Object.values(items).filter((r) => r.revision?.estado === 'reevaluar').map((r) => r.productId ?? r.clave) };
}

/* ───────────────────────── Medición y aprendizaje ───────────────────────── */

/** Ruta del panel o de su API: quien pasa por ellas es el propietario o una automatización, no demanda. */
const RUTA_INTERNA = /upayp1b4|\/api\/(admin|v1\/admin|automation)/;
const referenteExterno = (url: unknown) => {
  try { const h = new URL(String(url ?? '')).hostname.toLowerCase(); return h.includes('.') && !/(^|\.)(treidilor\.com|tradylor\.com|easypanel\.host)$|^localhost$|^[\d.]+$/.test(h); } catch { return false; }
};

/**
 * Clics INDEPENDIENTES por raíz en los últimos 30 días. Sólo cuenta una salida cuya sesión vio antes una página llegando
 * desde otro sitio y que (ni ella ni su visitante) pasó nunca por el panel. Sin esa prueba —sin sesión, tráfico directo,
 * pruebas propias, automatizaciones— no es demanda: ni suma ni resta. Son clics: ninguna venta se atribuye sin la red.
 */
export function rendimientoPorRaiz(ahora = new Date(), medidos: unknown[] = getAnalyticsEvents()): Record<string, { visitas: number; salidas: number }> {
  const porId = new Map(readProductsFromFile().map((p) => [p.id, String((p as { category_id?: string }).category_id ?? '')]));
  const eventos = medidos as Array<{ type: string; productId?: string; path?: string; createdAt: string; sessionId?: string; visitorId?: string; referrer?: string }>;
  const internos = new Set<string>();
  for (const e of eventos) if (RUTA_INTERNA.test(e.path ?? '')) for (const k of [e.sessionId, e.visitorId]) if (k) internos.add(k);
  const interno = (e: (typeof eventos)[number]) => Boolean((e.sessionId && internos.has(e.sessionId)) || (e.visitorId && internos.has(e.visitorId)));
  const llegada = new Map<string, number>();
  for (const e of eventos) if (e.type === 'page_view' && e.sessionId && referenteExterno(e.referrer)) llegada.set(e.sessionId, Math.min(llegada.get(e.sessionId) ?? Infinity, Date.parse(e.createdAt)));
  const out: Record<string, { visitas: number; salidas: number }> = {};
  const contadas = new Set<string>();
  for (const e of eventos) {
    const raiz = e.productId ? porId.get(e.productId) : undefined;
    if (!raiz || interno(e) || ahora.getTime() - Date.parse(e.createdAt) > 30 * 86_400_000) continue;
    const r = (out[raiz] ??= { visitas: 0, salidas: 0 });
    if (e.type === 'page_view') r.visitas += 1;
    if (e.type === 'outbound_click' && e.sessionId && (llegada.get(e.sessionId) ?? Infinity) <= Date.parse(e.createdAt) && !contadas.has(`${e.sessionId}|${e.productId}`)) { contadas.add(`${e.sessionId}|${e.productId}`); r.salidas += 1; }
  }
  return out;
}

/* ───────────────────────── Borradores de todas las fuentes ───────────────────────── */

export interface Borrador {
  clave: string; red: string; titulo: string; precio: number | null; categoria: string | null; faltan: string[];
  procedencia: Record<string, { fuente: string; fecha: string | null }>;
  importador?: string; descubiertoEn: string; actualizadoEn: string;
}
export const leerBorradores = (): Record<string, Borrador> => leerJson<{ items?: Record<string, Borrador> }>(ARCHIVO_BORRADORES, {}).items ?? {};

/**
 * Descubiertos admisibles que aún no pueden publicarse → borradores fuera de products.json, con la procedencia de cada dato.
 * Los ASIN hallados en la investigación entran igual, comprobados contra el importador JSON universal en simulación.
 */
export async function importarBorradores(politica: Politica, inv: ReturnType<typeof leerInvestigacion>, extra: Array<Record<string, unknown>>, ahora: Date): Promise<{ borradores: number; asin: number }> {
  const items = leerBorradores();
  const poner = (b: Omit<Borrador, 'descubiertoEn' | 'actualizadoEn'>) => { items[b.clave] = { ...b, descubiertoEn: items[b.clave]?.descubiertoEn ?? ahora.toISOString(), actualizadoEn: ahora.toISOString() }; };
  const { candidatos } = await calcularCandidatos({ ahora });
  await ceder();
  let n = 0, vistos = 0;
  for (const c of candidatos) {
    if (++vistos % CEDER_CADA === 0) await ceder();
    if (c.estado === 'publicado') { delete items[c.clave]; continue; }
    if (!evaluarCandidato(politica, c, ahora).admitido) continue;
    const origen = { fuente: `${c.red} (${c.origen.archivo})`, fecha: c.origen.sincronizadoEn };
    poner({ clave: c.clave, red: c.red, titulo: c.titulo, precio: c.precio, categoria: c.clasificacion?.categoriaId ?? null, faltan: motivosPublicacion(politica, c, ahora),
      procedencia: { titulo: origen, precio: origen, enlaceAfiliado: origen, imagen: origen, categoria: { fuente: 'clasificador de TREIDILOR', fecha: ahora.toISOString() } } });
    n += 1;
  }
  // Un ASIN aislado no es una ficha: queda como candidato de INVESTIGACIÓN, fuera de los borradores comerciales.
  await ceder();
  const asins = asinsDeInvestigacion(inv);
  const previos = leerJson<{ items?: Record<string, unknown> }>(ARCHIVO_ASIN, {}).items ?? {};
  for (const a of asins) previos[a.asin] ??= { ...a, registro: registroDeAsin(a), faltan: ['precio', 'disponibilidad', 'enlace_de_afiliado_verificado'], descubiertoEn: ahora.toISOString() };
  escribirJson(ARCHIVO_ASIN, { actualizadoEn: ahora.toISOString(), items: previos });
  for (const [k, b] of Object.entries(items)) if (b.red === 'amazon' && b.faltan.includes('sin_precio')) delete items[k];
  const registros = [...extra.map((p) => ({ a: null, r: registroDeImportacion({ red: 'amazon', sourceId: String(p.externalId), titulo: String(p.title), precio: Number(p.price) || null, moneda: String(p.currency), comercio: String(p.merchantName), imagen: String(p.mainImage), enlaceAfiliado: String(p.affiliateUrl), disponible: p.availability === 'in_stock' ? true : null, origen: { archivo: 'creators-api', sincronizadoEn: String(p.syncedAt) } } as never, p as never), fuente: 'Amazon Creators API', fecha: String(p.syncedAt) }))];
  if (registros.length) {
    await ceder();
    const sim = processChunk({ batchId: `amazon-${ahora.toISOString().slice(0, 10)}-borradores`, records: registros.slice(0, 40).map((x) => x.r), defaults: {}, dryRun: true, indexOffset: 0, onlyNew: true });
    registros.slice(0, 40).forEach((x, i) => {
      const id = String(x.r.externalId);
      const res = sim.results[i];
      if (res?.outcome === 'unchanged') return;
      const origen = { fuente: x.fuente, fecha: x.fecha };
      poner({ clave: `amazon:${id}:ES`, red: 'amazon', titulo: String(x.r.title ?? id), precio: typeof x.r.price === 'number' ? x.r.price : null, categoria: null,
        faltan: ['sin_verificacion_comercial'], importador: `${res?.outcome ?? 'sin_resultado'}${res?.reasons?.length ? `: ${res.reasons.slice(0, 3).join(', ')}` : ''}`,
        procedencia: { identificador: origen, titulo: origen, url: origen } });
    });
  }
  const orden = Object.values(items).sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn)).slice(0, MAX_BORRADORES);
  escribirJson(ARCHIVO_BORRADORES, { actualizadoEn: ahora.toISOString(), items: Object.fromEntries(orden.map((b) => [b.clave, b])) });
  return { borradores: n, asin: asins.length };
}

/* ───────────────────────── Recuperación ───────────────────────── */

/**
 * Deja en orden lo que un proceso cortado (despliegue, reinicio) dejó a medias. Sólo se llama sin otro ciclo vivo:
 *  - los ciclos sin terminar quedan marcados como interrumpidos (no cuentan como hechos: el programador los repite);
 *  - una ficha que llegó al catálogo antes del corte se reconoce como publicada y se pone en vigilancia, así no se
 *    vuelve a importar y sí cuenta para el límite del día.
 */
export function recuperarInterrupciones(ahora = new Date()): { ciclos: number; publicaciones: number } {
  recogerCortados(ahora);
  const estado = leerEstadoMotor();
  let ciclos = 0;
  for (const e of estado.ejecuciones) {
    if (e.terminada) continue;
    e.terminada = ahora.toISOString(); e.errores = [...e.errores, 'ciclo:interrumpido'].slice(-40); ciclos += 1;
  }
  if (ciclos) escribirJson(ARCHIVO_ESTADO, estado);
  const items = leerProductosComerciales();
  const catalogo = readProductsFromFile() as unknown as Array<Record<string, unknown>>;
  let publicaciones = 0;
  for (const r of Object.values(items).filter((x) => x.estado === 'READY')) {
    const id = r.clave.split(':')[1];
    const p = catalogo.find((x) => /awin1\.com\//.test(String(x.affiliateUrl ?? '')) && (String(x.gtin ?? x.ean ?? '') === r.gtin || String(x.sourceId ?? '').replace(/^[A-Z]+-/, '') === id));
    if (!p) continue;
    items[r.clave] = { ...r, estado: 'PUBLISHED', productId: String(p.id), publicadoEn: ahora.toISOString(), actualizadoEn: ahora.toISOString(), razones: ['recuperada_tras_interrupcion'] };
    vigilar({ productId: String(p.id), red: 'awin', sourceId: id, gtin: r.gtin, urlComercio: r.urlComercio ?? undefined, anuncianteId: r.anuncianteId, variante: r.variante, verificadoEn: r.enriquecidoEn ?? ahora.toISOString(), precio: r.precio });
    publicaciones += 1;
  }
  if (publicaciones) guardarProductos(items);
  if (ciclos || publicaciones) console.log(`[Motor comercial] Recuperación: ${ciclos} ciclo(s) interrumpido(s), ${publicaciones} publicación(es) reconocida(s).`);
  return { ciclos, publicaciones };
}

/* ───────────────────────── Ciclo ───────────────────────── */

let enCurso = false;
export const cicloEnCurso = () => enCurso;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const claveCiclo = (ahora: Date) => `com-${ahora.toISOString().slice(0, 10).replace(/-/g, '')}`;

const metricasVacias = (): Ejecucion['metricas'] => ({ consultas: 0, filas: 0, descubiertos: 0, enriquecidos: 0, seleccionados: 0, observacion: 0, descartados: 0, borradores: 0, listos: 0, publicados: 0, publicables: 0, revalidados: 0, actualizados: 0, retirados: 0, repuestos: 0, borradoresImportados: 0, asinDetectados: 0, fuentesNuevas: 0, preciosDeCompetencia: 0 });

/** ¿Queda presupuesto PARA ESTE ORIGEN? Lo manual no puede tocar la reserva de lo programado. */
function presupuesto(politica: Politica, ahora: Date, peticiones = 1): boolean {
  return hayPresupuestoPara(politica, peticiones, ahora);
}
const anotar = (politica: Politica, ahora: Date, tarea?: string) => registrarConsumoApi('comercio', 1, { global: politica.presupuestoApiDiario }, ahora, tarea);
/** Una ficha leída hace menos de esto no se vuelve a pedir: dos ciclos seguidos no pagan dos veces la misma lectura. */
export const HORAS_REUSO_FICHA = 6;

/** Reparte por raíz (la mejor de cada una por turnos) para que ninguna categoría acapare. */
export function equilibrar<T extends { raiz: string | null; total: number }>(lista: T[], maximo: number): T[] {
  const grupos = new Map<string, T[]>();
  for (const x of [...lista].sort((a, b) => b.total - a.total)) (grupos.get(String(x.raiz)) ?? grupos.set(String(x.raiz), []).get(String(x.raiz))!).push(x);
  const out: T[] = [];
  for (let i = 0; out.length < Math.min(maximo, lista.length); i++) for (const g of grupos.values()) if (g[i] && out.length < maximo) out.push(g[i]);
  return out;
}

/**
 * Un ciclo lanzado por el programador (o sin actor) gasta de la reserva programada. Cualquier otro (panel, API, scripts) es MANUAL:
 * no toca esa reserva y, salvo `permitirBusquedas`, no hace búsquedas nuevas de investigación (usa las guardadas).
 */
export async function ejecutarCiclo(ctx: ContextoMotor = {}): Promise<{ ejecutado: boolean; mensaje: string; motivos: string[]; ejecucion?: Ejecucion }> {
  const programado = !ctx.actor || ctx.actor === 'programador';
  return conOrigen(programado ? 'programado' : 'manual', 'motor', () => ejecutarCicloInterno(programado || ctx.permitirBusquedas ? ctx : { ...ctx, sinBusquedas: true }));
}

async function ejecutarCicloInterno(ctx: ContextoMotor): Promise<{ ejecutado: boolean; mensaje: string; motivos: string[]; ejecucion?: Ejecucion }> {
  const ahora = ctx.ahora ?? new Date();
  const cond = condicionesMotor(ctx);
  if (!cond.puede) return { ejecutado: false, mensaje: `No se ejecuta: ${cond.motivos.join(', ')}.`, motivos: cond.motivos };
  if (!tomarCerrojo()) return { ejecutado: false, mensaje: 'Hay otro trabajo de abastecimiento en curso.', motivos: ['circuito_en_curso'] };
  enCurso = true;
  let conCerrojo = true;
  const politica = ctx.politica ?? cargarPolitica().politica;
  const cfg = politica.comercio;
  const modo: 'dry' | 'auto' = ctx.simular || cfg.modo !== 'auto' ? 'dry' : 'auto';
  const ej: Ejecucion = { clave: claveCiclo(ahora), empezada: ahora.toISOString(), terminada: null, modo, actor: ctx.actor ?? 'programador', metricas: metricasVacias(), publicacion: null, errores: [] };
  const parado = () => leerEstado().estado.parada.activa;
  const trabajo = iniciarTrabajo('motor', ej.clave);
  if (!trabajo) { soltarCerrojo(); enCurso = false; return { ejecutado: false, mensaje: 'Hay un despliegue en curso: el ciclo no empieza.', motivos: ['despliegue_en_curso'] }; }
  const fallo = (m: string) => { if (ej.errores.length < 40) ej.errores.push(m.slice(0, 200)); };
  const retardo = monitorEventLoopDelay({ resolution: 20 }); retardo.enable();
  let faseDesde = 0;
  const fase = (nombre: string) => {
    const ahoraMs = performance.now(), previa = ej.fases?.at(-1);
    if (previa && previa.ms === undefined) previa.ms = Math.round(ahoraMs - faseDesde);
    ej.bloqueoMaximoMs = Math.round(retardo.max / 1e6);
    if (nombre) { (ej.fases ??= []).push({ fase: nombre, inicio: new Date().toISOString() }); faseDesde = ahoraMs; }
    guardarEjecucion(ej);
  };
  try {
    recuperarInterrupciones(ahora);
    guardarEjecucion(ej);
    const items = leerProductosComerciales();

    fase('reverificacion');
    /* 0 · Reverificación de lo publicado: precio, variante, disponibilidad y afiliación; retirada reversible.
       Va lo primero: no depende de las demás fases y así se hace aunque el ciclo se interrumpa después. Se guarda al terminar. */
    for (const reg of Object.values(items).filter((r) => r.estado === 'PUBLISHED' && r.productId && !leerVigilados()[r.productId!])) vigilar({ productId: reg.productId!, red: 'awin', sourceId: reg.clave.split(':')[1], gtin: reg.gtin, urlComercio: reg.urlComercio ?? undefined, anuncianteId: reg.anuncianteId, variante: reg.variante, verificadoEn: reg.publicadoEn ?? null, precio: reg.precio });
    try {
      const r = await reverificar({ ahora, politica, fetchImpl: ctx.fetchImpl, detalleAliExpress: ctx.detalleAliExpress, pausaMs: ctx.pausaMs });
      Object.assign(ej.metricas, { revalidados: r.revisadas, actualizados: r.actualizadas, retirados: r.retiradas, repuestos: r.repuestas });
      ej.reverificacion = { revisadas: r.revisadas, actualizadas: r.actualizadas, retiradas: r.retiradas, grupos: r.grupos, ocultadas: r.ocultadas, confirmaciones: r.confirmaciones, incidencias: r.incidencias };
      r.errores.forEach((e) => fallo(`reverificacion:${e}`));
    } catch (error) { fallo(`reverificacion:${(error as Error).message}`); }
    guardarEjecucion(ej);

    const catalogo = readProductsFromFile();
    // Índices del catálogo calculados una vez (antes se recalculaban por cada oferta del feed); la regla es la misma.
    const gtinsCatalogo = new Set(catalogo.map((p) => String((p as unknown as Record<string, unknown>).gtin ?? (p as unknown as Record<string, unknown>).ean ?? '')));
    const idsCatalogo = new Set(catalogo.map((p) => String((p as unknown as Record<string, unknown>).sourceId ?? '')));
    const titulosCatalogo = catalogo.map((p) => String((p as unknown as Record<string, unknown>).title ?? ''));
    const publicadoYa = (o: Oferta) => gtinsCatalogo.has(o.gtin) || idsCatalogo.has(o.id) || titulosCatalogo.some((tt) => titulosCasiIdenticos(tt, o.titulo));

    fase('investigacion');
    /* 1 · Investigación de Internet */
    const inv = leerInvestigacion();
    try {
      const r = await investigarMercado(inv, cfg.consultasInvestigacion, ctx);
      ej.metricas.consultas += r.consultas; r.errores.forEach((e) => fallo(`investigacion:${e}`));
    } catch (error) { fallo(`investigacion:${(error as Error).message}`); }
    try { ej.metricas.fuentesNuevas = (await descubrirFuentes(inv, ctx)).nuevas; } catch (error) { fallo(`fuentes:${(error as Error).message}`); }
    guardarInvestigacion(inv);
    observar('tavily', ej.errores.some((e) => /presupuesto|agotad|limite/.test(e)) ? 'LIMITADA' : ej.errores.some((e) => e.startsWith('investigacion:')) ? 'DEGRADADA' : 'OPERATIVA', ej.errores.filter((e) => e.startsWith('investigacion:'))[0] ?? '', ahora);
    observar('google_trends', inv.tendencias.error ? 'DEGRADADA' : 'OPERATIVA', inv.tendencias.error ?? '', ahora);

    fase('amazon_y_borradores');
    /* 1b · Amazon por su vía oficial (una búsqueda por ciclo, sólo con el descubrimiento abierto) y borradores de todas las fuentes */
    let deAmazon: Array<Record<string, unknown>> = [];
    try {
      const previo = leerFuentes().observaciones.amazon, cerrada = motivoDesactivada('amazon');
      // Permiso cerrado: ni token ni búsqueda ni cuota. No es un fallo ni dice nada de la conexión, así que tampoco se anota observación.
      if (cerrada) ej.amazon = cerrada;
      // «No elegible» (10 ventas cualificadas en 30 días) no cambia de un día para otro: se vuelve a preguntar a la semana.
      else if (previo?.estado === 'LIMITADA' && /AssociateNotEligible/.test(previo.incidencia ?? '') && ahora.getTime() - Date.parse(previo.en) < 7 * 86_400_000) ej.amazon = `Sin nueva consulta: ${previo.incidencia}`;
      else if (presupuesto(politica, ahora)) {
        const r = await (ctx.amazon ?? buscarAmazon)('más vendidos hogar', { fetchImpl: ctx.fetchImpl, ahora: ctx.ahora });
        if (r.estado !== 'sin_credenciales') anotar(politica, ahora, 'amazon');
        // Segunda protección, independiente de la anterior: sin la puerta del catálogo no se guarda contenido de Amazon (Licencia §2(e) y §2(h): 24 h y aprobación escrita).
        deAmazon = puertaCatalogo().abierta ? r.productos : []; ej.amazon = r.mensaje;
        observar('amazon', r.estado === 'ok' ? 'OPERATIVA' : r.estado === 'no_elegible' ? 'LIMITADA' : r.estado === 'sin_credenciales' ? 'PENDIENTE_DE_CONFIGURACION' : 'SIN_SERVICIO', r.mensaje, ahora);
      }
    } catch (error) { fallo(`amazon:${(error as Error).message}`); }
    try {
      const b = await importarBorradores(politica, inv, deAmazon, ahora);
      ej.metricas.borradoresImportados = b.borradores; ej.metricas.asinDetectados = b.asin;
    } catch (error) { fallo(`borradores:${(error as Error).message}`); }

    fase('feeds');
    /* 2 · Ofertas (feed). Un fallo del proveedor no detiene el resto del ciclo. */
    const ofertas = new Map<string, Oferta>();
    try {
      if (!presupuesto(politica, ahora)) throw new Error('presupuesto_api_agotado');
      let filas: Array<Record<string, string>>;
      if (ctx.filas) { filas = await ctx.filas(); anotar(politica, ahora, 'feeds'); }
      else {
        const r = await filasDeAnunciantes({ ahora, fetchImpl: ctx.fetchImpl, anunciantes: anunciantesActivos(politica) });
        filas = r.filas;
        for (let i = 0; i < r.descargas; i++) anotar(politica, ahora, 'feeds');
        r.avisos.forEach((x) => fallo(`feed:${x}`));
      }
      ej.metricas.filas = filas.length;
      observar('awin', filas.length ? 'OPERATIVA' : 'SIN_PRODUCTOS_UTILES', `${filas.length} fila(s) en el feed`, ahora);
      const activos = new Set(anunciantesActivos(politica).map((a) => a.id));
      for (const f of filas) { const o = ofertaDeFila(f); if (o && activos.has(o.a.id)) ofertas.set(`awin:${o.id}:${o.a.mercado}`, o); }
    } catch (error) { fallo(`feed:${(error as Error).message}`); observar('awin', 'SIN_SERVICIO', (error as Error).message, ahora); }

    const rendimiento = rendimientoPorRaiz();
    const evaluar = (clave: string, o: Oferta, ficha: FichaComercio | null) => puntuar(
      { titulo: o.titulo, marca: o.marca, tipo: o.tipo, raiz: o.raiz ?? '', precio: ficha?.precio ?? o.precio ?? 0, descripcion: o.descripcion, imagenes: o.imagenes.length, gtin: o.gtin },
      o.a, inv, ficha, rendimiento[o.raiz ?? ''],
    );

    fase('puntuacion');
    /* 3 · Descubrir, descartar lo incompleto y puntuar de forma preliminar */
    const aptas: Array<{ clave: string; o: Oferta; raiz: string | null; total: number }> = [];
    let vueltas = 0;
    for (const [clave, o] of ofertas) {
      if (++vueltas % CEDER_CADA === 0) await ceder();
      const previo = items[clave];
      if (previo?.estado === 'PUBLISHED') continue;
      const base: Registro = { clave, estado: 'DISCOVERED', titulo: o.titulo, marca: o.marca, gtin: o.gtin, sku: o.sku, tipo: o.tipo, raiz: o.raiz, precio: o.precio, anuncianteId: o.a.id, comercio: o.a.nombre, urlComercio: o.urlComercio, variante: { referencia: o.referencia, id: o.sku }, razones: [], descubiertoEn: previo?.descubiertoEn ?? ahora.toISOString(), actualizadoEn: ahora.toISOString(), ficha: previo?.ficha, enriquecidoEn: previo?.enriquecidoEn };
      if (!previo) ej.metricas.descubiertos += 1;
      if (publicadoYa(o)) { items[clave] = { ...base, estado: 'REJECTED', razones: ['ya_esta_en_el_catalogo'] }; continue; }
      const faltan = motivosDeOferta(o);
      const p = evaluar(clave, o, null);
      items[clave] = { ...base, estado: faltan.length ? 'DRAFT' : 'RESEARCHED', puntuacion: p, razones: faltan, investigadoEn: ahora.toISOString() };
      if (!faltan.length && (o.precio ?? 0) >= (politica.calidad.precioMinimo ?? 5)) aptas.push({ clave, o, raiz: o.raiz, total: p.total });
      else if (!faltan.length) items[clave] = { ...items[clave], estado: 'REJECTED', decision: 'descartado', razones: ['precio_bajo_minimo'] };
    }
    for (const a of anunciantesActivos(politica)) {
      const suyas = [...ofertas.values()].filter((o) => o.a.id === a.id).length; const utiles = aptas.filter((x) => x.o.a.id === a.id).length;
      observar(a.id === '63006' ? 'ladrogueria' : a.nombre.toLowerCase(), utiles ? 'OPERATIVA' : 'SIN_PRODUCTOS_UTILES', `${suyas} oferta(s) en el feed, ${utiles} completas y de 5 € o más`, ahora);
    }
    guardarProductos(items);

    fase('demanda_por_tipo');
    /* 3b · Demanda de los TIPOS concretos que se están evaluando (las consultas generales por categoría no los nombran) */
    // Orden por potencial (la mejor puntuación preliminar de cada tipo). Las consultas con resultado reciente no se repiten ni gastan cupo.
    const potencial = new Map<string, number>();
    for (const x of aptas) if (x.o.tipo) potencial.set(x.o.tipo, Math.max(potencial.get(x.o.tipo) ?? 0, x.total));
    let porTipo = 0;
    for (const tipo of [...potencial.keys()].sort((a, b) => potencial.get(b)! - potencial.get(a)!)) {
      if (porTipo >= cfg.consultasTipo) break;
      try {
        if (await consultar(inv, { clave: `demanda|tipo|${tipo}`, tipo: 'demanda', ambito: tipo, consulta: `${tipo} más vendidos y mejor valorados España 2026`.slice(0, 190) }, ctx)) { porTipo += 1; ej.metricas.consultas += 1; }
      } catch (error) { fallo(`demanda_tipo:${(error as Error).message}`); }
    }
    guardarInvestigacion(inv);
    fase('puntuacion_aptas');
    for (let i = 0; i < aptas.length; i++) {
      if (i && i % CEDER_CADA === 0) await ceder();
      const x = aptas[i], p = evaluar(x.clave, x.o, null);
      x.total = p.total; items[x.clave].puntuacion = p;
    }

    fase('enriquecimiento');
    /* 4 · Enriquecimiento: ficha pública del comercio, equilibrada por categoría */
    const verificados = new Map<string, Record<string, unknown>>();
    const aEnriquecer = equilibrar(aptas, cfg.fichasPorCiclo);
    for (const x of aEnriquecer) {
      if (parado()) { fallo('interrumpido_por_parada'); break; }
      const previa = items[x.clave];
      if (previa.ficha && previa.enriquecidoEn && ahora.getTime() >= Date.parse(previa.enriquecidoEn) && ahora.getTime() - Date.parse(previa.enriquecidoEn) < HORAS_REUSO_FICHA * 3_600_000) {
        ej.metricas.enriquecidos += 1;
        items[x.clave] = { ...previa, puntuacion: evaluar(x.clave, x.o, previa.ficha), razones: motivosDeFicha(x.o, previa.ficha) };
        continue; // lectura reciente: sin petición
      }
      if (!presupuesto(politica, ahora)) { fallo('presupuesto_api_agotado'); break; }
      const r = await leerFichaComercio(x.o.urlComercio!, x.o.a, { fetchImpl: ctx.fetchImpl, ahora: ctx.ahora, variante: { referencia: x.o.referencia, id: x.o.sku }, conDescripcion: contenidoAutorizado(x.o.a, politica) && !estaEnEspanol(x.o.descripcion) });
      anotar(politica, ahora, 'fichas');
      const reg = items[x.clave];
      if (!r.ficha) { items[x.clave] = { ...reg, estado: 'ERROR', razones: [r.error ?? 'ficha_no_leida'] }; fallo(`ficha:${x.o.id}:${r.error}`); }
      else {
        ej.metricas.enriquecidos += 1;
        items[x.clave] = { ...reg, ficha: r.ficha, precio: r.ficha.precio ?? reg.precio, enriquecidoEn: ahora.toISOString(), puntuacion: evaluar(x.clave, x.o, r.ficha), razones: motivosDeFicha(x.o, r.ficha) };
      }
      await dormir(ctx.pausaMs ?? 1500);
    }

    fase('competencia_y_decision');
    /* 5 · Los que están al alcance del umbral: tendencia de su tipo, precios de otras tiendas y puntuación final */
    const verificada = (clave: string) => Boolean(items[clave].ficha) && !items[clave].razones.length;
    const reevaluar = () => { for (const x of aEnriquecer) if (verificada(x.clave)) items[x.clave].puntuacion = evaluar(x.clave, x.o, items[x.clave].ficha!); };
    const MARGEN_COMPETENCIA = 15, MARGEN_TENDENCIA = 11;
    const alAlcance = aEnriquecer.filter((x) => verificada(x.clave) && items[x.clave].puntuacion!.total + MARGEN_COMPETENCIA + MARGEN_TENDENCIA >= cfg.umbralSeleccion).sort((a, b) => items[b.clave].puntuacion!.total - items[a.clave].puntuacion!.total);
    for (const tipo of [...new Set(alAlcance.map((x) => x.o.tipo).filter(Boolean))].slice(0, 2)) {
      try {
        if (await consultar(inv, { clave: `tendencia|tipo|${tipo}`, tipo: 'tendencia', ambito: tipo, consulta: `${tipo} tendencias de compra y novedades España 2026`.slice(0, 190) }, ctx)) ej.metricas.consultas += 1;
      } catch (error) { fallo(`tendencia_tipo:${(error as Error).message}`); }
    }
    reevaluar();
    // Una consulta de precios sólo se gasta si, aun sumando toda la competitividad, el producto podría llegar al umbral.
    const reevaluables = Object.values(items).filter((r) => r.estado === 'PUBLISHED' && r.revision?.estado === 'reevaluar' && r.ficha && ofertas.has(r.clave)).map((r) => ({ clave: r.clave, o: ofertas.get(r.clave)!, raiz: r.raiz, total: r.puntuacion?.total ?? 0 }));
    const candidatosCompetencia = [...alAlcance.filter((x) => items[x.clave].puntuacion!.total - items[x.clave].puntuacion!.dimensiones.competitividad + MARGEN_COMPETENCIA >= cfg.umbralSeleccion).sort((a, b) => items[b.clave].puntuacion!.total - items[a.clave].puntuacion!.total), ...reevaluables].slice(0, cfg.consultasCompetencia);
    let consultasTienda = 0;
    for (const x of candidatosCompetencia) {
      const ficha = items[x.clave].ficha!;
      const base = x.o.titulo.split(' - ')[0];
      const leerPrecios = async (clave: string) => {
        const c = inv.consultas[clave];
        if (!c || c.error || (c.preciosEn && ahora.getTime() - Date.parse(c.preciosEn) < 3 * 86_400_000)) return;
        const r = await preciosDeCompetidores({ marca: x.o.marca, titulo: x.o.titulo, gtin: x.o.gtin, precio: ficha.precio! }, c.fuentes, x.o.a.dominio, { fetchImpl: ctx.fetchImpl, ahora, permitir: () => !parado() && presupuesto(politica, ahora), anotar: () => anotar(politica, ahora, 'competencia') });
        Object.assign(c, { precios: r.precios, revisadas: r.revisadas, preciosEn: ahora.toISOString() });
        ej.metricas.preciosDeCompetencia += r.precios.length;
      };
      try {
        const clave = `competencia|${x.o.gtin}`;
        if (await consultar(inv, { clave, tipo: 'competencia', ambito: x.clave, consulta: `${x.o.marca} ${base} precio opiniones`.slice(0, 190) }, ctx)) ej.metricas.consultas += 1;
        await leerPrecios(clave);
        // Con menos de dos precios, una segunda búsqueda orientada a tiendas (como mucho para dos productos por ciclo).
        if ((inv.consultas[clave]?.precios?.length ?? 0) < 2 && consultasTienda < 2) {
          const otra = `${clave}|tiendas`;
          if (await consultar(inv, { clave: otra, tipo: 'competencia', ambito: x.clave, consulta: `comprar ${x.o.marca} ${base} tienda online España precio €`.slice(0, 190) }, ctx)) { ej.metricas.consultas += 1; consultasTienda += 1; }
          await leerPrecios(otra);
        }
        const comparables = () => {
          const suyas = Object.values(inv.consultas).filter((c) => c.clave === clave || c.clave.startsWith(`${clave}|`));
          const leidos = new Set(suyas.flatMap((c) => (c.precios ?? []).map((y) => y.dominio)));
          const extractos = preciosObservados(suyas.flatMap((c) => c.fuentes), { marca: x.o.marca, titulo: x.o.titulo, gtin: x.o.gtin, precio: ficha.precio! }, x.o.a.dominio).filter((y) => !leidos.has(new URL(y.url).hostname.replace(/^www\./, '')));
          return leidos.size + extractos.length;
        };
        if (comparables() === 1 && consultasTienda < 2) {
          const tercera = `${clave}|comparar`;
          if (await consultar(inv, { clave: tercera, tipo: 'competencia', ambito: x.clave, consulta: `${x.o.marca} ${base} comparar precios ofertas €`.slice(0, 190) }, ctx)) { ej.metricas.consultas += 1; consultasTienda += 1; }
          await leerPrecios(tercera);
        }
      } catch (error) { fallo(`competencia:${(error as Error).message}`); }
    }
    reevaluar();
    actualizarRevisiones(items, ofertas, inv, cfg.umbralSeleccion, rendimiento, ahora);
    guardarInvestigacion(inv);
    for (const x of aEnriquecer) {
      const reg = items[x.clave];
      if (!reg.ficha || reg.estado === 'ERROR') continue;
      const p = evaluar(x.clave, x.o, reg.ficha);
      const decision = decidir(p, cfg.umbralSeleccion);
      const faltan = motivosDeFicha(x.o, reg.ficha);
      let estado: EstadoComercial = 'RESEARCHED';
      if (decision === 'seleccionado') estado = faltan.length ? 'DRAFT' : 'READY';
      else if (decision === 'descartado') estado = 'REJECTED';
      if (estado === 'READY') verificados.set(x.clave, productoVerificado(x.o, reg.ficha));
      items[x.clave] = { ...reg, puntuacion: p, decision, estado, razones: faltan.length ? faltan : decision === 'seleccionado' ? [] : [`puntuacion_${p.total}_confianza_${p.confianza}`] };
    }
    const todos = Object.values(items).filter((r) => ofertas.has(r.clave));
    Object.assign(ej.metricas, {
      seleccionados: todos.filter((r) => r.decision === 'seleccionado').length, observacion: todos.filter((r) => r.decision === 'observacion' || r.decision === 'seguimiento' || r.decision === 'sin_informacion').length,
      descartados: todos.filter((r) => r.estado === 'REJECTED').length, borradores: todos.filter((r) => r.estado === 'DRAFT').length, listos: verificados.size,
    });
    guardarProductos(items);

    /* 5b · La reverificación se hace al principio del ciclo (ver «0 · Reverificación»). */

    fase('publicacion');
    /* 6 · Publicación por el circuito EXISTENTE (la puerta no se toca) */
    soltarCerrojo(); conCerrojo = false;
    const publicadosHoy = Object.values(items).filter((r) => r.publicadoEn?.slice(0, 10) === ahora.toISOString().slice(0, 10)).length;
    const cupo = Math.max(0, Math.min(cfg.maxPorEjecucion, cfg.maxDiarias - publicadosHoy));
    // Mismos controles de calidad y diversidad que cualquier lote: sólo cambian los interruptores y el cupo (nunca al alza).
    const lote: Politica = { ...politica, autoimportacion: true, autopublicacion: true, limiteDiario: Math.min(politica.limiteDiario, cupo) };
    const fuente = fuenteDeCandidatos([...verificados.values()]);
    const contexto = { ahora: ctx.ahora, politica: lote, fuente, comercial: true, prioridad: (c: Candidato) => items[c.clave]?.puntuacion?.total ?? 0 };
    const previstos = (await fuente()).candidatos.filter((c) => evaluarCandidato(lote, c, ahora).admitido && !motivosPublicacion(lote, c, ahora).length);
    ej.metricas.publicables = previstos.length;
    if (!verificados.size) ej.publicacion = { mensaje: 'Ningún producto seleccionado y verificado: no hay nada que publicar.', seleccion: [], excluidos: {}, productos: [] };
    else if (modo === 'dry') {
      const plan = await ejecutarLote('simulacion', contexto);
      ej.publicacion = { mensaje: plan.mensaje, seleccion: plan.seleccion.map((s) => s.clave), excluidos: plan.excluidos, productos: [] };
    } else if (!interruptorComercialActivo() || parado()) {
      ej.publicacion = { mensaje: 'Publicación bloqueada por el interruptor de emergencia.', seleccion: [], excluidos: {}, productos: [] };
    } else {
      const r = await ejecutarCircuito({ ...contexto, actor: 'motor-comercial' });
      const lotes = r.plan?.lote;
      ej.publicacion = { mensaje: r.mensaje, seleccion: r.plan?.seleccion.map((s) => s.clave) ?? [], excluidos: r.plan?.excluidos ?? {}, productos: [] };
      if (r.ejecutado && r.resultado === 'aplicado') for (const res of lotes?.resultados ?? []) {
        if (res.resultado !== 'created' || !res.productId || !items[res.clave]) continue;
        items[res.clave] = { ...items[res.clave], estado: 'PUBLISHED', productId: res.productId, publicadoEn: ahora.toISOString(), actualizadoEn: ahora.toISOString() };
        const reg = items[res.clave];
        vigilar({ productId: res.productId, red: 'awin', sourceId: res.clave.split(':')[1], gtin: reg.gtin, urlComercio: reg.urlComercio ?? undefined, anuncianteId: reg.anuncianteId, variante: reg.variante, verificadoEn: ahora.toISOString(), precio: reg.precio });
        if (reg.ficha) marcarPrecioComprobado(res.productId, { url: reg.ficha.url, precio: reg.ficha.precio, en: reg.ficha.consultadoEn });
        ej.publicacion.productos.push(res.productId); ej.metricas.publicados += 1;
      }
      guardarProductos(items);
    }

    fase('portada');
    /* 8 · Portada: sólo productos reverificados; publica únicamente en AUTO y con \`comercio.portada\` */
    try { ej.portada = actualizarPortada(inv, rendimiento, { publicar: modo === 'auto' && cfg.portada && !parado(), ahora }).mensaje; } catch (error) { fallo(`portada:${(error as Error).message}`); }

    guardarProductos(items);
    return { ejecutado: true, motivos: [], ejecucion: ej, mensaje: `Ciclo ${ej.clave} (${modo}): ${ej.metricas.filas} oferta(s), ${ej.metricas.enriquecidos} enriquecida(s), ${ej.metricas.seleccionados} seleccionada(s), ${ej.metricas.publicados} publicada(s).` };
  } catch (error) {
    fallo(`ciclo:${(error as Error).message}`);
    return { ejecutado: false, motivos: ['error'], mensaje: `Ciclo fallido: ${(error as Error).message}`, ejecucion: ej };
  } finally {
    retardo.disable();
    ej.terminada = new Date().toISOString();
    fase('');
    if (conCerrojo) soltarCerrojo();
    trabajo.terminar();
    enCurso = false;
  }
}

/** Próxima ejecución prevista (null si el motor no puede ejecutarse). */
export function proximaEjecucion(ahora = new Date(), ctx: ContextoMotor = {}): string | null {
  const politica = ctx.politica ?? cargarPolitica().politica;
  if (politica.comercio.modo === 'off' || !descubrimientoGlobalActivo()) return null;
  const hecha = leerEstadoMotor().ejecuciones.some((e) => e.clave === claveCiclo(ahora) && e.terminada && e.actor === 'programador' && !e.errores.some((x) => x.startsWith('ciclo:')));
  const hora = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + (hecha ? 1 : 0), politica.comercio.horaUTC));
  return (hora.getTime() < ahora.getTime() ? ahora : hora).toISOString();
}

/** Tick del programador: un ciclo al día a partir de la hora configurada; un ciclo interrumpido se repite (es idempotente). */
export async function tickMotor(ahora = new Date()): Promise<{ ejecutado: boolean; mensaje: string; motivos: string[] }> {
  const { politica } = cargarPolitica();
  const cond = condicionesMotor();
  if (!cond.puede) return { ejecutado: false, mensaje: 'Motor sin ejecutar.', motivos: cond.motivos };
  if (ahora.getUTCHours() < politica.comercio.horaUTC) return { ejecutado: false, mensaje: `Antes de las ${politica.comercio.horaUTC}:00 UTC.`, motivos: ['antes_de_hora'] };
  const hechas = leerEstadoMotor().ejecuciones.filter((e) => e.clave === claveCiclo(ahora) && e.actor === 'programador');
  if (hechas.some((e) => e.terminada && !e.errores.some((x) => x.startsWith('ciclo:'))) || hechas.length >= 3) return { ejecutado: false, mensaje: 'El ciclo de hoy ya se ejecutó.', motivos: ['ciclo_del_dia_hecho'] };
  return ejecutarCiclo({ ahora, actor: 'programador' });
}

export function vistaMotor() {
  const { politica, errores } = cargarPolitica();
  const items = Object.values(leerProductosComerciales());
  const estado = leerEstadoMotor();
  const motor = leerEstado().estado;
  const porEstado = items.reduce<Record<string, number>>((o, r) => ({ ...o, [r.estado]: (o[r.estado] ?? 0) + 1 }), {});
  const inv = leerInvestigacion();
  const catalogo = new Set(items.filter((r) => r.productId).map((r) => r.productId!));
  const metricas = getProductAnalytics().filter((m) => catalogo.has(m.productId));
  return {
    modo: politica.comercio.modo, errores, configuracion: politica.comercio, condiciones: condicionesMotor(), enCurso,
    parada: motor.parada, consumo: motor.consumoApi, presupuesto: politica.presupuestoApiDiario, reservaProgramada: politica.reservaProgramadaApi,
    ultima: estado.ejecuciones.at(-1) ?? null, ejecuciones: estado.ejecuciones.slice(-10).reverse(), proxima: proximaEjecucion(),
    investigacion: { ultima: inv.ultima, consultas: Object.keys(inv.consultas).length, tendencias: inv.tendencias.terminos.length },
    porEstado,
    borradores: { total: Object.keys(leerBorradores()).length, porRed: Object.values(leerBorradores()).reduce<Record<string, number>>((o, b) => ({ ...o, [b.red]: (o[b.red] ?? 0) + 1 }), {}) },
    fuentes: listaDeFuentes(),
    portada: leerEstadoPortada(),
    vigilados: Object.values(leerVigilados()),
    rendimiento: { publicadosPorElMotor: catalogo.size, visitas: metricas.reduce((n, m) => n + m.visitas, 0), salidas: metricas.reduce((n, m) => n + m.outboundClicks, 0), porRaiz: rendimientoPorRaiz() },
    ajustes: estado.ajustes.slice(-10).reverse(),
    productos: items.sort((a, b) => (b.puntuacion?.total ?? 0) - (a.puntuacion?.total ?? 0)).slice(0, 60),
  };
}
