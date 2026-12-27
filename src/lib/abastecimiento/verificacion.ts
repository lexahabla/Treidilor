/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · VERIFICACIÓN COMERCIAL ASISTIDA (B2, 10/12/2026)
 * ==============================================================================
 * La API de afiliados de AliExpress no da existencias ni descripción, y sin la verificación comercial (`motivosPublicacion`)
 * ningún candidato se publica. Aquí una PERSONA del panel la aporta tras abrir el anuncio:
 *   - variante que ha visto y su precio, que debe COINCIDIR con el de la API (el precio nunca se escribe a mano);
 *   - existencias que ha visto;
 *   - una descripción escrita por ella, en español, sin afirmaciones que no pueda comprobar.
 * Sólo se verifican candidatos ADMISIBLES (calidad y clasificación ya superadas: un recambio con aviso no se puede verificar).
 * La verificación caduca como cualquier otra (`DIAS_VERIFICACION`) y se pierde si cambia el precio (`fusionarEnCatalogoAfiliados`).
 * Se guarda en la caché de afiliados (de donde salen los candidatos en cada ronda) y en los candidatos guardados, con historial.
 * Nada de esto importa ni publica: lo hace el lote diario, con sus interruptores y límites.
 * ==============================================================================
 */
import { anotarVerificacionEnCatalogo } from '../affiliateCatalog';
import { estaEnEspanol } from '../comercio/idioma';
import { rutaDe } from '../taxonomia/arbol';
import { PLAN_BUSQUEDAS } from '../taxonomia/busquedas';
import { ARCHIVO_CANDIDATOS, escribirJson, leerJson } from './almacen';
import { cargarPolitica, DESCRIPCION_MINIMA, DIAS_VERIFICACION, motivosPublicacion } from './politica';
import type { Comprobacion } from './comprobacion';
import { veredictoDe } from './veredicto';
import { conCorreccion } from './candidatos';
import { leerCorrecciones, leerRechazados } from './memoria';
import { posiblesDuplicados } from './triaje';
import { readProductsFromFile } from '../productStore';
import type { Candidato, Politica, VerificacionComercial } from './tipos';

export const ARCHIVO_VERIFICACIONES = 'abastecimiento-verificaciones.json';
export const DESCRIPCION_MAXIMA = 2000;
const HISTORIAL_MAXIMO = 1000;

/** Afirmaciones que quien verifica no puede comprobar mirando el anuncio (mismo criterio que `afirmacionesSinVerificar` del motor). */
const AFIRMACIONES_NO_COMPROBABLES: ReadonlyArray<[RegExp, string]> = [
  [/\b(homologad[oa]s?|certificad[oa]s?|dgt|vpm|aprobad[oa] por)\b/, 'homologaciones o certificados'],
  [/\b(el|la|los|las) (mejor(es)?|mas vendid[oa]s?|n(umero|º|o)\.? ?1)\b/, 'superlativos o rankings'],
  [/\b(mas vendid[oa]s?|superventas|best ?seller|top ventas)\b/, 'cifras o rankings de ventas'],
  [/\b(oferta|descuento|rebajad[oa]|chollo|precio minimo|mas barat[oa])\b/, 'precios u ofertas'],
  [/\b(envio gratis|envio gratuito|entrega en \d+|llega en \d+)\b/, 'envío o plazos de entrega'],
  [/\bgarantia\b/, 'garantías'],
];
const sinTildes = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Hueco que deja el borrador: mientras siga en el texto, la verificación no se guarda. */
export const POR_COMPLETAR = '[completa:';
const MEDIDAS = /(?<![\w.,/-])(\d{1,5}(?:[.,]\d{1,2})?)\s?(W|mAh|GB|TB|kg|ml|cm|mm|pulgadas|Hz)(?![\w/])/gi;
const CONEXIONES: ReadonlyArray<[RegExp, string]> = [[/\bbluetooth\b/i, 'Bluetooth'], [/\b(?:usb[ -]?c|tipo c|type[ -]c)\b/i, 'USB-C'], [/\bwi-?fi\b/i, 'wifi'], [/\bhdmi\b/i, 'HDMI']];

/**
 * Principio de la descripción con lo que dicen el título y la API, para no volver a teclearlo. No afirma nada propio («según el anuncio») y
 * termina en un hueco que sólo puede llenar quien ha visto el anuncio: tal cual no se puede guardar ni publicar.
 */
export function borradorDescripcion(c: Pick<Candidato, 'titulo' | 'atributos'>, comprobado: Pick<Comprobacion, 'variante'> | null = null): string {
  const medidas = [...new Map([...c.titulo.matchAll(MEDIDAS)].map((m) => [m[2].toLowerCase(), `${m[1].replace('.', ',')} ${m[2]}`])).values()].slice(0, 3);
  const conexiones = CONEXIONES.filter(([re]) => re.test(c.titulo)).map(([, n]) => n).slice(0, 2);
  const datos = [...medidas, ...conexiones]; const marca = c.atributos?.marca;
  const variante = comprobado?.variante.estado === 'probado' && comprobado.variante.valor !== 'Única' ? comprobado.variante.valor : '';
  return [marca ? `Producto de la marca ${marca}.` : '', variante ? `Variante: ${variante}.` : '', datos.length ? `Según el anuncio: ${datos.join(', ')}.` : '', `${POR_COMPLETAR} qué es, para qué sirve y qué incluye la caja]`].filter(Boolean).join(' ');
}

export interface EntradaVerificacion {
  clave: string;
  /** SKU o identificador de la variante, si la página lo muestra; si no, se usa el id del anuncio. */
  sku?: string;
  varianteNombre: string;
  /** Precio que la persona ve en la página para esa variante. */
  precio: number;
  disponibilidad: 'in_stock' | 'out_of_stock';
  descripcion: string;
  /** Confirma que ha abierto el anuncio y que lo anterior es lo que ha visto. */
  confirmo: boolean;
  /** El artículo del anuncio es nuevo (la API no lo dice). */
  nuevo: boolean;
  /** Sólo si se parece a una ficha publicada: confirma que no es el mismo producto. */
  noEsDuplicado?: boolean;
  /** Tiempo medido por el panel, entre 1 s y 1 h; fuera de eso no se anota. */
  segundos?: number;
}

/** Lo último que escribió quien verificó: se ofrece al volver a verificar (la verificación caduca a los pocos días). */
export interface VerificacionAnterior { varianteNombre: string; sku: string; descripcion: string; en: string }

export type AccionRegistrada = 'verificar' | 'anular' | 'rechazar' | 'restaurar' | 'corregir' | 'quitar_correccion';
export interface RegistroVerificacion { en: string; actor: string; accion: AccionRegistrada; clave: string; resultado: 'guardada' | 'rechazada'; motivos: string[];
  /** Lo que ha tardado la persona con ese candidato delante (sólo en la revisión rápida). Es la única medida real del trabajo humano. */
  segundos?: number }

/** Enlace directo al anuncio (sin afiliado: abrirlo no cuenta como clic de la tienda). */
export function enlaceDirecto(c: Pick<Candidato, 'red' | 'sourceId'> & { mercado?: string | null }): string | null {
  if (c.red === 'ebay' && c.mercado === 'ES' && /^\d{9,15}$/.test(String(c.sourceId))) return `https://www.ebay.es/itm/${c.sourceId}`;
  return c.red === 'aliexpress' && /^\d{8,20}$/.test(String(c.sourceId)) ? `https://es.aliexpress.com/item/${c.sourceId}.html` : null;
}

/** ¿Se puede verificar este candidato? Sólo admisibles cuyo único impedimento es la verificación (o una verificación caducada). */
export function verificable(c: Candidato, politica: Politica, ahora = new Date()): { ok: boolean; motivo?: string } {
  const v = veredictoDe(c, politica, ahora);
  if (v.veredicto !== 'admisible') return { ok: false, motivo: `El candidato no es admisible (${v.veredicto}${v.motivos[0] ? `: ${v.motivos[0]}` : ''}).` };
  return { ok: true };
}

/** Comprueba lo que ha escrito la persona y construye la verificación. No escribe nada. */
export function construirVerificacion(c: Candidato, e: EntradaVerificacion, actor: string, ahora = new Date(), posibleDuplicado: string | null = null): { ok: true; verificacion: VerificacionComercial } | { ok: false; motivos: string[] } {
  const m: string[] = [];
  const nombre = String(e.varianteNombre ?? '').trim();
  const sku = String(e.sku ?? '').trim();
  const descripcion = String(e.descripcion ?? '').replace(/<[^>]*>/g, ' ').replace(/[ \t]+/g, ' ').trim();
  if (e.confirmo !== true) m.push('Falta confirmar que has abierto el anuncio y has visto la variante.');
  if (e.nuevo !== true) m.push('Falta confirmar que el artículo es nuevo.');
  if (posibleDuplicado && e.noEsDuplicado !== true) m.push(`Se parece a la ficha publicada «${posibleDuplicado}»: confirma que no es el mismo producto, o recházalo por duplicado.`);
  if (!nombre || nombre.length > 200) m.push('Indica el nombre de la variante que has visto (p. ej. «Negro» o «Única»), hasta 200 caracteres.');
  if (sku.length > 80 || /[^\w.:/-]/.test(sku)) m.push('El SKU sólo admite letras, números y . : / - (hasta 80).');
  if (typeof e.precio !== 'number' || !Number.isFinite(e.precio) || e.precio <= 0) m.push('Indica el precio que ves en la página.');
  else if (typeof c.precio !== 'number' || Math.abs(e.precio - c.precio) >= 0.005) m.push(`El precio de la página (${e.precio.toFixed(2)}) no coincide con el de la API (${typeof c.precio === 'number' ? c.precio.toFixed(2) : 'sin precio'} ${c.moneda ?? ''}). Elige la variante con ese precio o espera a la próxima sincronización: el precio no se corrige a mano.`);
  if (e.disponibilidad !== 'in_stock' && e.disponibilidad !== 'out_of_stock') m.push('Indica si la variante tiene existencias.');
  if (descripcion.includes(POR_COMPLETAR)) m.push('Completa el borrador: falta escribir qué es, para qué sirve y qué incluye según el anuncio.');
  else if (descripcion.length < DESCRIPCION_MINIMA) m.push(`La descripción necesita al menos ${DESCRIPCION_MINIMA} caracteres (tiene ${descripcion.length}).`);
  else if (descripcion.length > DESCRIPCION_MAXIMA) m.push(`La descripción admite hasta ${DESCRIPCION_MAXIMA} caracteres.`);
  else if (!estaEnEspanol(descripcion)) m.push('La descripción debe estar en español.');
  const t = sinTildes(descripcion);
  for (const [re, que] of AFIRMACIONES_NO_COMPROBABLES) if (re.test(t)) m.push(`Quita de la descripción las afirmaciones sobre ${que}: no se pueden comprobar en el anuncio.`);
  if (m.length) return { ok: false, motivos: m };
  return {
    ok: true,
    verificacion: {
      varianteId: sku ? `${c.sourceId}:${sku}` : String(c.sourceId), varianteNombre: nombre,
      precio: c.precio as number, moneda: c.moneda as string, disponibilidad: e.disponibilidad, descripcion,
      fuente: `revision_manual:${actor}`, verificadoEn: ahora.toISOString(), condicion: 'nuevo',
      ...(posibleDuplicado ? { descartaDuplicado: true } : {}),
    },
  };
}

interface ArchivoVerificaciones { historial?: RegistroVerificacion[]; ultimas?: Record<string, VerificacionAnterior> }
const leerArchivo = () => leerJson<ArchivoVerificaciones>(ARCHIVO_VERIFICACIONES, {});
/** Anota en el historial (y, si se da, lo último que se escribió de cada candidato). Una sola escritura por acción, aunque sea un lote. */
export function registrar(r: RegistroVerificacion | RegistroVerificacion[], ultima?: [string, VerificacionAnterior]): void {
  const previo = leerArchivo();
  const ultimas = Object.entries({ ...previo.ultimas, ...(ultima ? { [ultima[0]]: ultima[1] } : {}) }).sort((a, b) => a[1].en.localeCompare(b[1].en)).slice(-HISTORIAL_MAXIMO);
  escribirJson(ARCHIVO_VERIFICACIONES, { historial: [...(previo.historial ?? []), ...[r].flat()].slice(-HISTORIAL_MAXIMO), ultimas: Object.fromEntries(ultimas) });
}
export const verificacionesAnteriores = (): Record<string, VerificacionAnterior> => leerArchivo().ultimas ?? {};
export interface RitmoVerificacion { hoy: number; medidos: number; medianaSegundos: number | null }
/** Decisiones guardadas hoy (hora de Madrid) y mediana de los tiempos medidos: con menos de 5 no se da una cifra. */
export function ritmoVerificacion(ahora = new Date(), historial: RegistroVerificacion[] = leerArchivo().historial ?? []): RitmoVerificacion {
  const dia = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const utiles = historial.filter((r) => r.resultado === 'guardada' && (r.accion === 'verificar' || r.accion === 'rechazar'));
  const t = utiles.filter((r) => r.accion === 'verificar' && r.segundos).map((r) => r.segundos!).slice(-100).sort((a, b) => a - b);
  return { hoy: utiles.filter((r) => dia(new Date(r.en)) === dia(ahora)).length, medidos: t.length, medianaSegundos: t.length >= 5 ? t[Math.floor(t.length / 2)] : null };
}
export const historialVerificacion = (n = 20): RegistroVerificacion[] => (leerArchivo().historial ?? []).slice(-n).reverse();

/** Sustituye la verificación del candidato en el archivo de candidatos guardados (lo que ve el panel hasta la próxima ronda). */
function anotarEnGuardados(clave: string, verificacion: VerificacionComercial | null): void {
  const raw = leerJson<Record<string, unknown> & { candidatos?: Candidato[] }>(ARCHIVO_CANDIDATOS, {});
  if (!Array.isArray(raw.candidatos)) return;
  let cambio = false;
  const candidatos = raw.candidatos.map((c) => (c.clave === clave ? ((cambio = true), { ...c, verificacion }) : c));
  if (cambio) escribirJson(ARCHIVO_CANDIDATOS, { ...raw, candidatos });
}

/**
 * Los candidatos de la última ronda con las decisiones tomadas DESPUÉS (rechazos y subcategorías corregidas): lo que ve y puede
 * verificar una persona. Restaurar un rechazo anterior a la ronda no se ve hasta la siguiente (la ronda ya lo descartó).
 */
export function candidatosVigentes(): Candidato[] {
  const rechazados = leerRechazados(); const correcciones = leerCorrecciones();
  return (leerJson<{ candidatos?: Candidato[] }>(ARCHIVO_CANDIDATOS, {}).candidatos ?? []).map((c) => {
    const conCategoria = correcciones[c.clave] && c.clasificacion ? { ...c, clasificacion: conCorreccion(correcciones[c.clave], c.clasificacion) } : c;
    return rechazados[c.clave] && c.estado !== 'publicado' ? { ...conCategoria, estado: 'descartado' as const, motivos: [...new Set([...c.motivos, 'rechazado_por_el_administrador'])] } : conCategoria;
  });
}
const candidatoGuardado = (clave: string): Candidato | null => candidatosVigentes().find((c) => c.clave === clave) ?? null;

export function verificarCandidato(e: EntradaVerificacion, actor: string, ahora = new Date(), politica: Politica = cargarPolitica().politica): { ok: boolean; mensaje: string; motivos?: string[]; publicable?: boolean } {
  const rechazo = (motivos: string[]) => { registrar({ en: ahora.toISOString(), actor, accion: 'verificar', clave: String(e.clave ?? ''), resultado: 'rechazada', motivos }); return { ok: false, mensaje: motivos[0], motivos }; };
  const c = candidatoGuardado(String(e.clave ?? ''));
  if (!c) return rechazo(['El candidato no está en la última ronda de candidatos.']);
  const puede = verificable(c, politica, ahora);
  if (!puede.ok) return rechazo([puede.motivo!]);
  const r = construirVerificacion(c, e, actor, ahora, posiblesDuplicados([c], readProductsFromFile() as Array<Record<string, any>>).get(c.clave) ?? null);
  if (!r.ok) return rechazo(r.motivos);
  const cat = anotarVerificacionEnCatalogo(c.red, c.sourceId, r.verificacion as unknown as Record<string, unknown>);
  if (!cat.ok) return rechazo([cat.mensaje]);
  anotarEnGuardados(c.clave, r.verificacion);
  registrar({ en: ahora.toISOString(), actor, accion: 'verificar', clave: c.clave, resultado: 'guardada', motivos: [], ...(Number.isFinite(e.segundos) && e.segundos! >= 1 && e.segundos! <= 3600 ? { segundos: Math.round(e.segundos!) } : {}) },
    [c.clave, { varianteNombre: r.verificacion.varianteNombre, sku: String(e.sku ?? '').trim(), descripcion: r.verificacion.descripcion, en: ahora.toISOString() }]);
  const faltan = motivosPublicacion(politica, { ...c, verificacion: r.verificacion }, ahora);
  return {
    ok: true, publicable: !faltan.length,
    mensaje: faltan.length
      ? `Verificación guardada, pero aún no es publicable: ${faltan.join(', ')}.`
      : `Verificado: ya es publicable durante ${DIAS_VERIFICACION} días. Entrará en el lote diario si el lote está activado (no se importa desde aquí).`,
  };
}

export function anularVerificacion(clave: string, actor: string, ahora = new Date()): { ok: boolean; mensaje: string } {
  const c = candidatoGuardado(clave);
  if (!c) return { ok: false, mensaje: 'El candidato no está en la última ronda de candidatos.' };
  const cat = anotarVerificacionEnCatalogo(c.red, c.sourceId, null);
  if (!cat.ok) return { ok: false, mensaje: cat.mensaje };
  anotarEnGuardados(c.clave, null);
  registrar({ en: ahora.toISOString(), actor, accion: 'anular', clave, resultado: 'guardada', motivos: [] });
  return { ok: true, mensaje: 'Verificación quitada.' };
}

/* ───────────────────────── vista para el panel ───────────────────────── */

export interface FilaPendiente {
  clave: string; titulo: string; precio: number | null; moneda: string | null; comercio: string; imagen: string | null; enlace: string | null;
  verificadoEn: string | null; caducaEn: string | null; publicable: boolean; faltan: string[];
}
export interface GrupoVerificacion { subcategoriaId: string; nombre: string; raiz: string; validosEnWeb: number; pendientes: FilaPendiente[]; verificados: FilaPendiente[] }

/**
 * Candidatos verificables agrupados por subcategoría: primero las que menos productos válidos tienen en la web; a igualdad, la prioridad
 * del plan de búsquedas y, después, las que tienen candidatos de más vendedores distintos. Dentro de
 * cada una, un candidato por vendedor antes de repetir vendedor (la regla 3/2 pide 2 vendedores). `porSubcategoria` limita la lista.
 */
export function vistaVerificacion(opts: { candidatos?: Candidato[]; validosPorSub?: Record<string, number>; existentes?: ReadonlySet<string>; politica?: Politica; ahora?: Date; porSubcategoria?: number } = {}): { grupos: GrupoVerificacion[]; total: number; diasValidez: number; historial: RegistroVerificacion[] } {
  const ahora = opts.ahora ?? new Date();
  const politica = opts.politica ?? cargarPolitica().politica;
  const candidatos = opts.candidatos ?? candidatosVigentes();
  const porSub = new Map<string, GrupoVerificacion>();
  let total = 0;
  for (const c of candidatos) {
    if (!verificable(c, politica, ahora).ok) continue;
    const ruta = rutaDe(c.clasificacion?.subcategoriaId ?? '');
    const sub = ruta[1];
    // Sin categoría en administración el lote no puede importarlo: no se pide verificarlo.
    if (!sub || (opts.existentes && !opts.existentes.has(sub.id))) continue;
    const faltan = motivosPublicacion(politica, c, ahora);
    const t = Date.parse(c.verificacion?.verificadoEn ?? '');
    const fila: FilaPendiente = {
      clave: c.clave, titulo: c.titulo, precio: c.precio ?? null, moneda: c.moneda ?? null, comercio: c.comercio, imagen: c.imagen ?? null, enlace: enlaceDirecto(c),
      verificadoEn: c.verificacion?.verificadoEn ?? null, caducaEn: Number.isFinite(t) ? new Date(t + DIAS_VERIFICACION * 86_400_000).toISOString() : null,
      publicable: !faltan.length, faltan,
    };
    const g = porSub.get(sub.id) ?? { subcategoriaId: sub.id, nombre: sub.nombre, raiz: ruta[0].nombre, validosEnWeb: opts.validosPorSub?.[sub.id] ?? 0, pendientes: [], verificados: [] };
    (fila.publicable || c.verificacion ? g.verificados : g.pendientes).push(fila);
    porSub.set(sub.id, g);
    total += 1;
  }
  const limite = opts.porSubcategoria ?? 6;
  const grupos = [...porSub.values()].map((g) => {
    const vistos = new Set<string>();
    const primero = g.pendientes.filter((f) => !vistos.has(f.comercio) && vistos.add(f.comercio));
    const resto = g.pendientes.filter((f) => !primero.includes(f));
    return { ...g, pendientes: [...primero, ...resto].slice(0, limite) };
  });
  const prioridad = (id: string) => Math.min(3, ...PLAN_BUSQUEDAS.filter((e) => e.sub === id).map((e) => e.prioridad));
  const vendedores = new Map([...porSub.values()].map((g) => [g.subcategoriaId, new Set(g.pendientes.map((f) => f.comercio)).size]));
  grupos.sort((a, b) => a.validosEnWeb - b.validosEnWeb || prioridad(a.subcategoriaId) - prioridad(b.subcategoriaId) || vendedores.get(b.subcategoriaId)! - vendedores.get(a.subcategoriaId)! || a.nombre.localeCompare(b.nombre, 'es'));
  const historial = historialVerificacion();
  return { grupos, total, diasValidez: DIAS_VERIFICACION, historial };
}
