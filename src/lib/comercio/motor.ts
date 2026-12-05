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
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { construirCandidatos, resumirCandidatos } from '../abastecimiento/candidatos';
import { ejecutarCircuito, soltarCerrojo, tomarCerrojo } from '../abastecimiento/circuito';
import { consumoApiDelDia, leerEstado, registrarConsumoApi } from '../abastecimiento/estado';
import { ejecutarLote, type Contexto } from '../abastecimiento/lotes';
import { cargarPolitica, evaluarCandidato, interruptorComercialActivo, motivosPublicacion, titulosCasiIdenticos } from '../abastecimiento/politica';
import type { Candidato, Politica } from '../abastecimiento/tipos';
import { getProductAnalytics } from '../analytics';
import { loadDeletedSnapshot } from '../deletedIdentity';
import { filasDelFeedConfigurado } from '../networks/connectors/awin';
import { readProductsFromFile, upsertProduct } from '../productStore';
import { descubrimientoGlobalActivo } from '../abastecimiento/descubrimiento';
import { getCategories } from '../categories';
import { clasificarProducto } from '../taxonomia/clasificar';
import { anunciantePorId, raizDeCategoria, type Anunciante } from './anunciantes';
import { leerFichaComercio, urlDelComercio, type FichaComercio } from './fichaComercio';
import { consultar, guardarInvestigacion, investigarMercado, leerInvestigacion, type OpcionesInvestigacion } from './investigacion';
import { decidir, puntuar, type Puntuacion } from './puntuacion';

export const ARCHIVO_PRODUCTOS = 'comercio-productos.json';
export const ARCHIVO_ESTADO = 'comercio-estado.json';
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
  decision?: string;
  puntuacion?: Puntuacion;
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
  metricas: { consultas: number; filas: number; descubiertos: number; enriquecidos: number; seleccionados: number; observacion: number; descartados: number; borradores: number; listos: number; publicados: number; publicables: number; revalidados: number; actualizados: number };
  publicacion: { mensaje: string; seleccion: string[]; excluidos: Record<string, number>; productos: string[] } | null;
  errores: string[];
}

export interface EstadoMotor { ejecuciones: Ejecucion[]; ajustes: Array<{ en: string; detalle: string }> }

export const leerProductosComerciales = (): Record<string, Registro> => leerJson<{ items?: Record<string, Registro> }>(ARCHIVO_PRODUCTOS, {}).items ?? {};
export const leerEstadoMotor = (): EstadoMotor => ({ ejecuciones: [], ajustes: [], ...leerJson<Partial<EstadoMotor>>(ARCHIVO_ESTADO, {}) });

function guardarProductos(items: Record<string, Registro>): void {
  const orden = Object.values(items).sort((a, b) => Number(Boolean(b.productId)) - Number(Boolean(a.productId)) || b.actualizadoEn.localeCompare(a.actualizadoEn)).slice(0, MAX_REGISTROS);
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
  if (enCurso) motivos.push('ciclo_en_curso');
  return { puede: motivos.length === 0, motivos, modo: cargada.politica.comercio.modo };
}

/* ───────────────────────── Oferta (fila del feed) ───────────────────────── */

const limpio = (s: unknown, max = 300) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export interface Oferta {
  a: Anunciante; id: string; sku: string; gtin: string; marca: string; titulo: string; tipo: string; ruta: string; raiz: string | null;
  precio: number | null; moneda: string; stock: boolean | null; descripcion: string; urlComercio: string | null; afiliado: string; imagenes: string[];
}

export function ofertaDeFila(f: Record<string, string>): Oferta | null {
  const a = anunciantePorId(f.merchant_id ?? '');
  const id = limpio(f.aw_product_id, 30);
  if (!a || !/^\d{1,20}$/.test(id)) return null;
  const ruta = limpio(f.merchant_product_category_path || f.merchant_category, 200);
  const precio = Number(String(f.search_price ?? '').replace(',', '.'));
  const stock = String(f.in_stock ?? '').trim();
  let afiliado = '';
  try { const u = new URL(f.aw_deep_link ?? ''); if (u.protocol === 'https:' && /(^|\.)awin1\.com$/.test(u.hostname)) afiliado = u.toString(); } catch { /* sin enlace válido */ }
  return {
    a, id, sku: limpio(f.merchant_product_id, 60), gtin: /^\d{8,14}$/.test(String(f.ean ?? '').trim()) ? String(f.ean).trim() : '', marca: limpio(f.brand_name, 80),
    titulo: limpio(f.product_name, 200), tipo: ruta.split('>').pop()?.trim() ?? '', ruta, raiz: raizDeCategoria(a, ruta),
    precio: Number.isFinite(precio) && precio > 0 ? precio : null, moneda: limpio(f.currency, 3).toUpperCase(),
    // Existencias SÓLO si el feed las declara: una columna vacía es «desconocido», nunca «en stock».
    stock: stock === '' || String(f.is_for_sale ?? '').trim() === '0' ? null : stock === '1',
    descripcion: limpio(f.description, 1500), urlComercio: urlDelComercio(f.merchant_deep_link ?? '', a), afiliado,
    imagenes: [f.merchant_image_url, f.large_image, f.aw_image_url, f.alternate_image].map((x) => String(x ?? '').trim()).filter((x) => /^https:\/\//.test(x)),
  };
}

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
  if (!o.raiz) m.push('categoria_sin_destino');
  return m;
}

/** La ficha del comercio debe confirmar identidad, precio, existencias y envío AHORA. */
export function motivosDeFicha(o: Oferta, f: FichaComercio): string[] {
  const m: string[] = [];
  if (!f.gtin || f.gtin.replace(/^0+/, '') !== o.gtin.replace(/^0+/, '')) m.push('gtin_no_coincide');
  if (f.precio === null || f.moneda !== o.a.moneda) m.push('precio_no_declarado_en_la_ficha');
  if (f.disponibilidad !== 'in_stock') m.push(f.disponibilidad === 'out_of_stock' ? 'sin_existencias' : 'existencias_no_declaradas');
  if (!f.enviaA.includes(o.a.mercado)) m.push('envio_al_mercado_no_declarado');
  if (!f.nombre) m.push('ficha_sin_nombre');
  return m;
}

const fechaES = (iso: string) => new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Madrid' }).format(new Date(iso));

/** Producto canónico verificado: es lo que entra en la puerta de publicación existente. Ningún texto lo redacta una IA. */
export function productoVerificado(o: Oferta, f: FichaComercio): Record<string, unknown> {
  const descripcion = `${o.descripcion} Descripción facilitada por ${o.a.nombre}. Precio y existencias comprobados en la tienda el ${fechaES(f.consultadoEn)}. ${o.a.envio}`;
  return {
    network: 'awin', externalId: o.id, affiliateUrl: o.afiliado, directUrl: f.url, title: o.titulo, description: descripcion, price: f.precio, currency: o.a.moneda,
    inStock: true, availability: 'in_stock', category: o.tipo || o.ruta, brand: o.marca, gtin: f.gtin, merchantName: o.a.nombre, merchantId: o.a.id,
    mainImage: o.imagenes[0], extraImages: o.imagenes.slice(1), mercado: o.a.mercado, envioVerificado: true, categoriaOrigen: o.ruta, syncedAt: f.consultadoEn,
    verificacion: { varianteId: `${f.gtin}`, varianteNombre: f.nombre, precio: f.precio, moneda: o.a.moneda, disponibilidad: f.disponibilidad, descripcion, fuente: `Ficha pública de ${o.a.nombre} y feed de Awin`, verificadoEn: f.consultadoEn },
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
        if (!raiz || !categorias.some((c) => c.id === raiz)) return { categoriaId: null, subcategoriaId: null, familiaId: null, confianza: 'sin_clasificar', motivo: 'categoria_del_comercio_sin_destino' };
        const propia = clasificarProducto({ titulo: e.titulo });
        const sub = propia.categoriaId === raiz && categorias.some((c) => c.id === propia.subcategoriaId && c.parentId === raiz) ? propia.subcategoriaId : null;
        return { categoriaId: raiz, subcategoriaId: sub, familiaId: null, confianza: 'segura', motivo: 'categoria_declarada_por_el_comercio' };
      },
    });
    const cache = new Map<string, Record<string, any>>();
    r.candidatos.forEach((c: Candidato, i: number) => cache.set(c.clave, productos[i] as Record<string, any>));
    return { candidatos: r.candidatos, resumen: resumirCandidatos(r.candidatos), cache, clasificadorDisponible: true, sincronizadoEn: new Date().toISOString() };
  };
}

/* ───────────────────────── Medición y aprendizaje ───────────────────────── */

/** Clics propios por raíz (visitas a fichas y salidas a la tienda). Son clics: ninguna venta se atribuye sin confirmación de la red. */
export function rendimientoPorRaiz(): Record<string, { visitas: number; salidas: number }> {
  const porId = new Map(readProductsFromFile().map((p) => [p.id, String((p as { category_id?: string }).category_id ?? '')]));
  const out: Record<string, { visitas: number; salidas: number }> = {};
  for (const m of getProductAnalytics()) {
    const raiz = porId.get(m.productId);
    if (!raiz) continue;
    const r = (out[raiz] ??= { visitas: 0, salidas: 0 });
    r.visitas += m.visitas; r.salidas += m.outboundClicks;
  }
  return out;
}

/* ───────────────────────── Ciclo ───────────────────────── */

let enCurso = false;
export const cicloEnCurso = () => enCurso;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const claveCiclo = (ahora: Date) => `com-${ahora.toISOString().slice(0, 10).replace(/-/g, '')}`;

const metricasVacias = (): Ejecucion['metricas'] => ({ consultas: 0, filas: 0, descubiertos: 0, enriquecidos: 0, seleccionados: 0, observacion: 0, descartados: 0, borradores: 0, listos: 0, publicados: 0, publicables: 0, revalidados: 0, actualizados: 0 });

function presupuesto(politica: Politica, ahora: Date, peticiones = 1): boolean {
  const c = consumoApiDelDia(leerEstado().estado, ahora.toISOString().slice(0, 10));
  return c.llamadas + peticiones <= politica.presupuestoApiDiario;
}
const anotar = (politica: Politica, ahora: Date) => registrarConsumoApi('comercio', 1, { global: politica.presupuestoApiDiario }, ahora);

/** Reparte por raíz (la mejor de cada una por turnos) para que ninguna categoría acapare. */
export function equilibrar<T extends { raiz: string | null; total: number }>(lista: T[], maximo: number): T[] {
  const grupos = new Map<string, T[]>();
  for (const x of [...lista].sort((a, b) => b.total - a.total)) (grupos.get(String(x.raiz)) ?? grupos.set(String(x.raiz), []).get(String(x.raiz))!).push(x);
  const out: T[] = [];
  for (let i = 0; out.length < Math.min(maximo, lista.length); i++) for (const g of grupos.values()) if (g[i] && out.length < maximo) out.push(g[i]);
  return out;
}

export async function ejecutarCiclo(ctx: ContextoMotor = {}): Promise<{ ejecutado: boolean; mensaje: string; motivos: string[]; ejecucion?: Ejecucion }> {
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
  const fallo = (m: string) => { if (ej.errores.length < 40) ej.errores.push(m.slice(0, 200)); };
  try {
    guardarEjecucion(ej);
    const items = leerProductosComerciales();
    const catalogo = readProductsFromFile();
    const publicadoYa = (o: Oferta) => catalogo.some((p) => {
      const x = p as unknown as Record<string, unknown>;
      return String(x.gtin ?? x.ean ?? '') === o.gtin || titulosCasiIdenticos(String(x.title ?? ''), o.titulo) || String(x.sourceId ?? '') === o.id;
    });

    /* 1 · Investigación de Internet */
    const inv = leerInvestigacion();
    try {
      const r = await investigarMercado(inv, cfg.consultasInvestigacion, ctx);
      ej.metricas.consultas += r.consultas; r.errores.forEach((e) => fallo(`investigacion:${e}`));
    } catch (error) { fallo(`investigacion:${(error as Error).message}`); }
    guardarInvestigacion(inv);

    /* 2 · Ofertas (feed). Un fallo del proveedor no detiene el resto del ciclo. */
    const ofertas = new Map<string, Oferta>();
    try {
      if (!presupuesto(politica, ahora)) throw new Error('presupuesto_api_agotado');
      const filas = await (ctx.filas ?? filasDelFeedConfigurado)();
      anotar(politica, ahora);
      ej.metricas.filas = filas.length;
      for (const f of filas) { const o = ofertaDeFila(f); if (o) ofertas.set(`awin:${o.id}:${o.a.mercado}`, o); }
    } catch (error) { fallo(`feed:${(error as Error).message}`); }

    const rendimiento = rendimientoPorRaiz();
    const evaluar = (clave: string, o: Oferta, ficha: FichaComercio | null) => puntuar(
      { titulo: o.titulo, marca: o.marca, tipo: o.tipo, raiz: o.raiz ?? '', precio: ficha?.precio ?? o.precio ?? 0, descripcion: o.descripcion, imagenes: o.imagenes.length, gtin: o.gtin },
      o.a, inv, ficha, rendimiento[o.raiz ?? ''],
    );

    /* 3 · Descubrir, descartar lo incompleto y puntuar de forma preliminar */
    const aptas: Array<{ clave: string; o: Oferta; raiz: string | null; total: number }> = [];
    for (const [clave, o] of ofertas) {
      const previo = items[clave];
      if (previo?.estado === 'PUBLISHED') continue;
      const base: Registro = { clave, estado: 'DISCOVERED', titulo: o.titulo, marca: o.marca, gtin: o.gtin, sku: o.sku, tipo: o.tipo, raiz: o.raiz, precio: o.precio, anuncianteId: o.a.id, comercio: o.a.nombre, urlComercio: o.urlComercio, razones: [], descubiertoEn: previo?.descubiertoEn ?? ahora.toISOString(), actualizadoEn: ahora.toISOString(), ficha: previo?.ficha, enriquecidoEn: previo?.enriquecidoEn };
      if (!previo) ej.metricas.descubiertos += 1;
      if (publicadoYa(o)) { items[clave] = { ...base, estado: 'REJECTED', razones: ['ya_esta_en_el_catalogo'] }; continue; }
      const faltan = motivosDeOferta(o);
      const p = evaluar(clave, o, null);
      items[clave] = { ...base, estado: faltan.length ? 'DRAFT' : 'RESEARCHED', puntuacion: p, razones: faltan, investigadoEn: ahora.toISOString() };
      if (!faltan.length && (o.precio ?? 0) >= (politica.calidad.precioMinimo ?? 5)) aptas.push({ clave, o, raiz: o.raiz, total: p.total });
      else if (!faltan.length) items[clave] = { ...items[clave], estado: 'REJECTED', decision: 'descartado', razones: ['precio_bajo_minimo'] };
    }
    guardarProductos(items);

    /* 3b · Demanda de los TIPOS concretos que se están evaluando (las consultas generales por categoría no los nombran) */
    const tipos = equilibrar(aptas, aptas.length).map((x) => x.o.tipo).filter((t, i, l) => t && l.indexOf(t) === i);
    let porTipo = 0;
    for (const tipo of tipos.sort((a, b) => String(inv.consultas[`demanda|tipo|${a}`]?.consultadoEn ?? '').localeCompare(String(inv.consultas[`demanda|tipo|${b}`]?.consultadoEn ?? '')))) {
      if (porTipo >= cfg.consultasTipo) break;
      try {
        if (await consultar(inv, { clave: `demanda|tipo|${tipo}`, tipo: 'demanda', ambito: tipo, consulta: `${tipo} más vendidos y mejor valorados España 2026`.slice(0, 190) }, ctx)) { porTipo += 1; ej.metricas.consultas += 1; }
      } catch (error) { fallo(`demanda_tipo:${(error as Error).message}`); }
    }
    guardarInvestigacion(inv);
    for (const x of aptas) { x.total = evaluar(x.clave, x.o, null).total; items[x.clave].puntuacion = evaluar(x.clave, x.o, null); }

    /* 4 · Enriquecimiento: ficha pública del comercio, equilibrada por categoría */
    const verificados = new Map<string, Record<string, unknown>>();
    const aEnriquecer = equilibrar(aptas, cfg.fichasPorCiclo);
    for (const x of aEnriquecer) {
      if (parado()) { fallo('interrumpido_por_parada'); break; }
      if (!presupuesto(politica, ahora)) { fallo('presupuesto_api_agotado'); break; }
      const r = await leerFichaComercio(x.o.urlComercio!, x.o.a, { fetchImpl: ctx.fetchImpl, ahora: ctx.ahora });
      anotar(politica, ahora);
      const reg = items[x.clave];
      if (!r.ficha) { items[x.clave] = { ...reg, estado: 'ERROR', razones: [r.error ?? 'ficha_no_leida'] }; fallo(`ficha:${x.o.id}:${r.error}`); }
      else {
        ej.metricas.enriquecidos += 1;
        items[x.clave] = { ...reg, ficha: r.ficha, precio: r.ficha.precio ?? reg.precio, enriquecidoEn: ahora.toISOString(), puntuacion: evaluar(x.clave, x.o, r.ficha), razones: motivosDeFicha(x.o, r.ficha) };
      }
      await dormir(ctx.pausaMs ?? 1500);
    }

    /* 5 · Competencia de los mejores (una consulta por producto) y puntuación final */
    const candidatosCompetencia = aEnriquecer.filter((x) => items[x.clave].ficha && !items[x.clave].razones.length).sort((a, b) => items[b.clave].puntuacion!.total - items[a.clave].puntuacion!.total).slice(0, cfg.consultasCompetencia);
    for (const x of candidatosCompetencia) {
      try {
        if (await consultar(inv, { clave: `competencia|${x.o.gtin}`, tipo: 'competencia', ambito: x.clave, consulta: `${x.o.marca} ${x.o.titulo.split(' - ')[0]} precio opiniones`.slice(0, 190) }, ctx)) ej.metricas.consultas += 1;
      } catch (error) { fallo(`competencia:${(error as Error).message}`); }
    }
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
      seleccionados: todos.filter((r) => r.decision === 'seleccionado').length, observacion: todos.filter((r) => r.decision === 'observacion' || r.decision === 'seguimiento').length,
      descartados: todos.filter((r) => r.estado === 'REJECTED').length, borradores: todos.filter((r) => r.estado === 'DRAFT').length, listos: verificados.size,
    });
    guardarProductos(items);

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
        ej.publicacion.productos.push(res.productId); ej.metricas.publicados += 1;
      }
      guardarProductos(items);
    }

    /* 7 · Revalidación de lo publicado por el motor (precio y existencias) */
    for (const reg of Object.values(items).filter((r) => r.estado === 'PUBLISHED' && r.publicadoEn !== ahora.toISOString()).slice(0, 40)) {
      const a = anunciantePorId(reg.anuncianteId);
      if (!a || !reg.urlComercio || parado() || !presupuesto(politica, ahora)) break;
      const r = await leerFichaComercio(reg.urlComercio, a, { fetchImpl: ctx.fetchImpl, ahora: ctx.ahora });
      anotar(politica, ahora);
      const producto = readProductsFromFile().find((p) => p.id === reg.productId) as (Record<string, any> & { id: string }) | undefined;
      if (!producto) continue;
      if (!r.ficha && r.error !== 'ficha_retirada') { fallo(`revalidacion:${reg.productId}:${r.error}`); continue; } // fallo temporal: se conserva el último dato
      ej.metricas.revalidados += 1;
      const disponible = r.ficha?.disponibilidad === 'in_stock';
      const precio = r.ficha?.precio ?? producto.price;
      const disponibilidad = r.ficha ? r.ficha.disponibilidad : 'out_of_stock';
      if (precio !== producto.price || producto.availability !== disponibilidad) {
        const detalle = `${reg.productId}: precio ${producto.price} → ${precio}; disponibilidad ${producto.availability ?? '-'} → ${disponibilidad}`;
        upsertProduct({ ...producto, price: precio, availability: disponibilidad, inStock: disponible, capturedAt: ahora.toISOString() } as never);
        const estado = leerEstadoMotor(); estado.ajustes = [...estado.ajustes, { en: ahora.toISOString(), detalle }].slice(-100); escribirJson(ARCHIVO_ESTADO, estado);
        ej.metricas.actualizados += 1;
      }
      items[reg.clave] = { ...reg, precio, ficha: r.ficha ?? reg.ficha, actualizadoEn: ahora.toISOString() };
      await dormir(ctx.pausaMs ?? 1500);
    }
    guardarProductos(items);
    return { ejecutado: true, motivos: [], ejecucion: ej, mensaje: `Ciclo ${ej.clave} (${modo}): ${ej.metricas.filas} oferta(s), ${ej.metricas.enriquecidos} enriquecida(s), ${ej.metricas.seleccionados} seleccionada(s), ${ej.metricas.publicados} publicada(s).` };
  } catch (error) {
    fallo(`ciclo:${(error as Error).message}`);
    return { ejecutado: false, motivos: ['error'], mensaje: `Ciclo fallido: ${(error as Error).message}`, ejecucion: ej };
  } finally {
    ej.terminada = new Date().toISOString();
    guardarEjecucion(ej);
    if (conCerrojo) soltarCerrojo();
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
    parada: motor.parada, consumo: motor.consumoApi, presupuesto: politica.presupuestoApiDiario,
    ultima: estado.ejecuciones.at(-1) ?? null, ejecuciones: estado.ejecuciones.slice(-10).reverse(), proxima: proximaEjecucion(),
    investigacion: { ultima: inv.ultima, consultas: Object.keys(inv.consultas).length, tendencias: inv.tendencias.terminos.length },
    porEstado,
    rendimiento: { publicadosPorElMotor: catalogo.size, visitas: metricas.reduce((n, m) => n + m.visitas, 0), salidas: metricas.reduce((n, m) => n + m.outboundClicks, 0), porRaiz: rendimientoPorRaiz() },
    ajustes: estado.ajustes.slice(-10).reverse(),
    productos: items.sort((a, b) => (b.puntuacion?.total ?? 0) - (a.puntuacion?.total ?? 0)).slice(0, 60),
  };
}
