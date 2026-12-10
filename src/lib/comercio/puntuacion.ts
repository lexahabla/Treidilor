/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · PUNTUACIÓN (0-100) CON CONFIANZA
 * ==============================================================================
 * Demanda 35 · tendencia 20 · competitividad 15 · rentabilidad 20 · calidad 10.
 * Regla: la AUSENCIA de datos puntúa 0, nunca por defecto. Cada punto lleva su
 * señal y su naturaleza: `observado` (leído en una fuente), `estimado`
 * (calculado) o `inferido` (razonamiento). Función pura: sin red ni ficheros.
 * Las reglas son fijas en el código: ningún modelo de IA puede cambiarlas.
 * ==============================================================================
 */
import type { Anunciante } from './anunciantes';
import { mismoProducto, modeloDe, varianteDe, type Comparacion } from './competidores';
import type { FichaComercio } from './fichaComercio';
import type { Fuente, Investigacion } from './investigacion';

export const PESOS = { demanda: 35, tendencia: 20, competitividad: 15, rentabilidad: 20, calidad: 10 } as const;
export type Dimension = keyof typeof PESOS;
export type Confianza = 'alta' | 'media' | 'baja';
/**
 * Naturaleza del dato: `observado` = leído directamente en una fuente; `declarado` = condición publicada por la parte
 * (p. ej. la comisión del programa); `estimado` = calculado con datos indirectos (extractos del buscador); `inferido` = razonamiento.
 */
export type Naturaleza = 'observado' | 'declarado' | 'estimado' | 'inferido';
export interface Senal { dimension: Dimension; puntos: number; naturaleza: Naturaleza; texto: string; urls?: string[] }
export interface Puntuacion {
  total: number; dimensiones: Record<Dimension, number>; confianza: Confianza; senales: Senal[]; sinDatos: Dimension[]; comparaciones?: Comparacion[];
  /** Versión de las reglas con las que se calculó (trazabilidad al cambiarlas). */
  reglas?: string;
  /** Puntos que descansan en datos indirectos (estimado o inferido). */
  indirectos?: number;
  /** De dónde salen los precios de la competencia: lecturas directas, extractos del buscador y si la cifra es una estimación. */
  competencia?: { directas: number; extractos: number; estimada: boolean };
}

export const REGLAS = 'p2-2026-12-06';
/** Máximo de competitividad cuando no hay dos precios leídos directamente. */
export const MAX_COMPETITIVIDAD_ESTIMADA = 9;
/** Con este número de puntos indirectos o más, la confianza nunca es alta. */
export const INDIRECTOS_MATERIALES = 5;

export interface ProductoPuntuable {
  titulo: string;
  marca: string;
  tipo: string;
  raiz: string;
  precio: number;
  descripcion: string;
  imagenes: number;
  gtin: string;
}

const normalizar = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/**
 * La puntuación de un ciclo compara miles de ofertas con los MISMOS textos de la investigación. Normalizarlos en cada comparación
 * bloqueaba el proceso decenas de segundos (informe del 10/12/2026). Se recuerda el resultado (función pura: mismo texto, mismo valor);
 * la memoria se vacía al llegar al tope para no crecer sin límite.
 */
const MAX_MEMORIA = 50_000;
const memoriaNormal = new Map<string, string>();
const normal = (s: string): string => {
  const k = String(s ?? '');
  let v = memoriaNormal.get(k);
  if (v === undefined) { if (memoriaNormal.size >= MAX_MEMORIA) memoriaNormal.clear(); v = normalizar(k); memoriaNormal.set(k, v); }
  return v;
};
// Palabras genéricas: «mujer» o «cuidado» casan con cualquier lista y no prueban demanda del tipo de producto.
const VACIAS = new Set(['otros', 'otras', 'anexos', 'para', 'con', 'las', 'los', 'del', 'mujer', 'mujeres', 'hombre', 'hombres', 'unisex', 'cuidado', 'lavado', 'accesorios', 'accesorio', 'productos', 'producto', 'maquina', 'liquido', 'general', 'varios']);
/** Palabras del tipo de producto (hoja de la categoría del comercio), en singular aproximado. */
export function terminosDeTipo(tipo: string): string[] {
  return normal(tipo).split(' ').filter((t) => t.length >= 4 && !VACIAS.has(t)).map((t) => t.replace(/(es|s)$/, '')).filter((t) => t.length >= 3);
}
/** Texto normalizado de cada fuente de la investigación, guardado junto al propio objeto (se libera con él). */
const memoriaFuente = new WeakMap<Fuente, string>();
const textoDe = (f: Fuente): string => {
  let v = memoriaFuente.get(f);
  if (v === undefined) { v = normalizar(`${f.titulo} ${f.extracto}`); memoriaFuente.set(f, v); }
  return v;
};
const memoriaTermino = new Map<string, RegExp>();
const menciona = (texto: string, termino: string) => {
  let re = memoriaTermino.get(termino);
  if (!re) { if (memoriaTermino.size >= MAX_MEMORIA) memoriaTermino.clear(); re = new RegExp(`(^| )${termino}(es|s)?( |$)`); memoriaTermino.set(termino, re); }
  return re.test(texto);
};
const DEMANDA = /mas vendid|mas comprad|superventas|best seller|mejores|popular|demanda|top ventas|lideres? de venta/;
const CRECIMIENTO = /tendencia|crece|crecimiento|auge|en alza|novedad|cada vez mas/;
const dominio = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function fuentes(inv: Investigacion, filtro: (clave: string) => boolean): Fuente[] {
  return Object.values(inv.consultas).filter((c) => filtro(c.clave)).flatMap((c) => c.fuentes);
}

/**
 * Precios (€) que extractos de OTROS dominios citan para EL MISMO producto (GTIN, o marca y modelo exactos en el título:
 * otra versión del modelo no vale). De varios precios plausibles se toma el MENOR, el criterio más exigente para nosotros.
 */
export function preciosObservados(lista: Fuente[], p: Pick<ProductoPuntuable, 'marca' | 'titulo' | 'gtin' | 'precio'>, propio: string): Array<{ precio: number; url: string; nombre: string; fecha: string | null }> {
  const out = new Map<string, { precio: number; url: string; nombre: string; fecha: string | null }>();
  for (const f of lista) {
    const d = dominio(f.url);
    if (!d || d === propio || !(`${f.titulo} ${f.extracto}`.includes(p.gtin) || mismoProducto(p, f.titulo, null))) continue;
    const precios = [...`${f.titulo} ${f.extracto}`.matchAll(/(\d{1,4}[.,]\d{2})\s?(?:€|EUR)|(?:€|EUR)\s?(\d{1,4}[.,]\d{2})/g)].map((m) => Number((m[1] ?? m[2]).replace(',', '.')));
    // Sólo precios del mismo orden de magnitud: un extracto mezcla formatos y artículos distintos.
    const menor = precios.filter((x) => x >= p.precio * 0.5 && x <= p.precio * 2).sort((a, b) => a - b)[0];
    if (menor !== undefined && !out.has(d)) out.set(d, { url: f.url, precio: menor, nombre: f.titulo, fecha: f.fecha });
  }
  return [...out.values()];
}

export function puntuar(p: ProductoPuntuable, a: Anunciante, inv: Investigacion, ficha: FichaComercio | null, rendimiento: { visitas: number; salidas: number } = { visitas: 0, salidas: 0 }): Puntuacion {
  const senales: Senal[] = [];
  const s = (dimension: Dimension, puntos: number, naturaleza: Senal['naturaleza'], texto: string, urls?: string[]) => { if (puntos > 0) senales.push({ dimension, puntos, naturaleza, texto, ...(urls?.length ? { urls: urls.slice(0, 5) } : {}) }); };
  const tipos = terminosDeTipo(p.tipo);
  const marca = normal(p.marca);
  const generales = fuentes(inv, (k) => k.startsWith('demanda|') || k.startsWith('tendencia|') || k === `competencia|${p.gtin}`);
  const sobreTipo = (f: Fuente) => { const t = textoDe(f); return tipos.some((x) => menciona(t, x)); };
  const sobreMarca = (f: Fuente) => marca.length >= 3 && menciona(textoDe(f), marca);
  const conDemanda = generales.filter((f) => DEMANDA.test(textoDe(f)));

  /* ── Demanda ── */
  const opiniones = ficha?.opiniones ?? 0;
  s('demanda', opiniones >= 50 ? 15 : opiniones >= 10 ? 10 : opiniones >= 1 ? 4 : 0, 'observado', `${opiniones} opinión(es) del producto en la tienda`, ficha ? [ficha.url] : []);
  const dTipo = conDemanda.filter(sobreTipo); const nTipo = new Set(dTipo.map((f) => dominio(f.url))).size;
  s('demanda', nTipo >= 3 ? 14 : nTipo === 2 ? 9 : nTipo === 1 ? 4 : 0, 'observado', `${nTipo} sitio(s) tratan «${p.tipo}» como producto demandado o recomendado`, dTipo.map((f) => f.url));
  const dMarca = conDemanda.filter(sobreMarca); const nMarca = new Set(dMarca.map((f) => dominio(f.url))).size;
  s('demanda', nMarca >= 3 ? 8 : nMarca === 2 ? 6 : nMarca === 1 ? 3 : 0, 'observado', `${nMarca} sitio(s) citan la marca ${p.marca} entre lo demandado o recomendado`, dMarca.map((f) => f.url));
  s('demanda', rendimiento.salidas >= 5 ? 6 : rendimiento.salidas >= 1 ? 3 : 0, 'observado', `${rendimiento.salidas} clic(s) de salida de visitantes independientes en esta categoría (clics, no ventas)`);

  /* ── Tendencia ── */
  const enGoogle = inv.tendencias.terminos.filter((t) => { const n = normal(t.termino); return tipos.some((x) => menciona(n, x)) || (marca.length >= 4 && menciona(n, marca)); });
  s('tendencia', enGoogle.length ? 12 : 0, 'observado', `En las búsquedas en tendencia de Google (España): ${enGoogle.map((t) => t.termino).slice(0, 3).join(', ')}`, ['https://trends.google.com/trending/rss?geo=ES']);
  const creciendo = generales.filter((f) => CRECIMIENTO.test(textoDe(f)) && (sobreTipo(f) || sobreMarca(f)));
  const nCre = new Set(creciendo.map((f) => dominio(f.url))).size;
  // El RSS diario de Google casi nunca nombra un producto: una corroboración amplia (5 o más sitios) pesa más que antes.
  s('tendencia', nCre >= 5 ? 14 : nCre === 4 ? 11 : nCre === 3 ? 8 : nCre === 2 ? 6 : nCre === 1 ? 3 : 0, 'observado', `${nCre} sitio(s) hablan de tendencia o novedad`, creciendo.map((f) => f.url));

  /* ── Competitividad ── */
  const deCompetencia = (k: string) => k === `competencia|${p.gtin}` || k.startsWith(`competencia|${p.gtin}|`);
  // Primero los precios LEÍDOS en la ficha de otra tienda (mismo producto); los de extractos sólo completan otros dominios.
  const leidos = new Map<string, Comparacion>();
  const consultas = Object.values(inv.consultas).filter((x) => deCompetencia(x.clave));
  // Un precio guardado se vuelve a contrastar con las reglas de identidad vigentes.
  for (const c of consultas) for (const x of c.precios ?? []) {
    if (x.identidad === 'modelo' && !mismoProducto(p, x.nombre, null)) continue;
    leidos.set(x.dominio, { url: x.url, comercio: x.dominio, modelo: modeloDe(x.nombre ?? '', p.marca).join(' '), variante: varianteDe(x.nombre ?? ''), precio: x.precio, observadoEn: x.consultadoEn ?? null, metodo: 'directa' });
  }
  const extractos: Comparacion[] = consultas.flatMap((c) => preciosObservados(c.fuentes, p, a.dominio).map((x) => ({ url: x.url, comercio: dominio(x.url), modelo: modeloDe(x.nombre, p.marca).join(' '), variante: varianteDe(x.nombre), precio: x.precio, observadoEn: c.consultadoEn ?? x.fecha, metodo: 'extracto' as const })))
    .filter((x, i, l) => !leidos.has(x.comercio) && l.findIndex((y) => y.comercio === x.comercio) === i);
  const precios = leidos.size >= 2 ? [...leidos.values()] : [...leidos.values(), ...extractos];
  if (precios.length >= 2) {
    const orden = precios.map((x) => x.precio).sort((x, y) => x - y);
    const mediana = (orden[Math.floor((orden.length - 1) / 2)] + orden[Math.ceil((orden.length - 1) / 2)]) / 2;
    const origen = leidos.size >= 2 ? 'fichas de otras tiendas' : 'otras webs (fichas y extractos)';
    const directa = leidos.size >= 2;
    const base = p.precio <= mediana ? 15 : p.precio <= mediana * 1.15 ? 9 : 3;
    s('competitividad', directa ? base : Math.min(base, MAX_COMPETITIVIDAD_ESTIMADA), directa ? 'observado' : 'estimado', `${p.precio.toFixed(2)} € frente a una mediana de ${mediana.toFixed(2)} € en ${precios.length} ${origen}${directa ? '' : ` (estimación: máximo ${MAX_COMPETITIVIDAD_ESTIMADA} puntos sin dos lecturas directas)`}`, precios.map((x) => x.url));
  }

  /* ── Rentabilidad: comisión que recibiría TREIDILOR por una venta (máximo publicado), no el margen del comercio ── */
  const comision = p.precio * a.comisionEstandar;
  s('rentabilidad', comision >= 5 ? 20 : comision >= 2 ? 16 : comision >= 1 ? 11 : comision >= 0.5 ? 7 : comision >= 0.25 ? 4 : 1, 'declarado', `Comisión estándar por unidad ≈ ${comision.toFixed(2)} € (${(a.comisionEstandar * 100).toFixed(0)} % publicado por el programa; no es un ingreso previsto)`, [a.evidencias.find((e) => /merchant-profile/.test(e.url))?.url ?? a.evidencias[0].url]);

  /* ── Calidad comercial ── */
  if (ficha) {
    s('calidad', ficha.gtin === p.gtin ? 3 : 0, 'observado', 'La ficha del comercio confirma el mismo GTIN');
    s('calidad', ficha.disponibilidad === 'in_stock' ? 2 : 0, 'observado', 'La tienda declara existencias');
    s('calidad', Math.max(ficha.imagenes, p.imagenes) >= 3 ? 2 : Math.max(ficha.imagenes, p.imagenes) >= 1 ? 1 : 0, 'observado', 'Imágenes del producto');
    s('calidad', p.descripcion.length >= 200 ? 2 : p.descripcion.length >= 80 ? 1 : 0, 'observado', 'Descripción del comercio');
    s('calidad', (ficha.devolucionDias ?? 0) >= 14 ? 1 : 0, 'observado', `Devolución declarada: ${ficha.devolucionDias} días`);
  }

  const dimensiones = Object.fromEntries((Object.keys(PESOS) as Dimension[]).map((d) => [d, Math.min(PESOS[d], senales.filter((x) => x.dimension === d).reduce((n, x) => n + x.puntos, 0))])) as Record<Dimension, number>;
  const sinDatos = (Object.keys(PESOS) as Dimension[]).filter((d) => dimensiones[d] === 0);
  const sitios = new Set(senales.filter((x) => x.dimension === 'demanda' || x.dimension === 'tendencia').flatMap((x) => (x.urls ?? []).map(dominio))).size;
  const indirectos = senales.filter((x) => x.naturaleza === 'estimado' || x.naturaleza === 'inferido').reduce((n, x) => n + x.puntos, 0);
  // La confianza alta exige que la puntuación no descanse materialmente en datos indirectos.
  const confianza: Confianza = ficha && sitios >= 4 && sinDatos.length === 0 && indirectos < INDIRECTOS_MATERIALES ? 'alta' : ficha && sitios >= 2 && dimensiones.demanda > 0 ? 'media' : 'baja';
  return {
    total: Object.values(dimensiones).reduce((n, x) => n + x, 0), dimensiones, confianza, senales, sinDatos, comparaciones: precios, reglas: REGLAS, indirectos,
    competencia: { directas: precios.filter((x) => x.metodo === 'directa').length, extractos: precios.filter((x) => x.metodo === 'extracto').length, estimada: precios.length >= 2 && leidos.size < 2 },
  };
}

export type Decision = 'seleccionado' | 'observacion' | 'seguimiento' | 'sin_informacion' | 'descartado';
/** Sin evidencia de demanda o con confianza baja nadie es prioritario, aunque sume puntos. */
export function decidir(p: Puntuacion, umbral: number): Decision {
  // Más de un 15 % por encima de los precios LEÍDOS en otras tiendas: no es competitivo, sume lo que sume.
  const caro = p.senales?.some((s) => s.dimension === 'competitividad' && s.naturaleza === 'observado' && s.puntos <= 3);
  if (p.total >= umbral && p.confianza === 'alta' && p.dimensiones.demanda > 0 && !caro) return 'seleccionado';
  if (p.total >= 65) return 'observacion';
  if (p.total >= 50) return 'seguimiento';
  // Sin ninguna señal de demanda no se sabe si la hay: queda pendiente de investigar, no descartado.
  return p.dimensiones.demanda === 0 || p.confianza === 'baja' ? 'sin_informacion' : 'descartado';
}
