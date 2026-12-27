/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · BANDEJA DE VERIFICACIÓN (CATALOGO-UNIFICADO-03)
 * ==============================================================================
 * Lo que necesita el panel de verificación existente para trabajar con TODOS los candidatos: clase y motivo de cada uno, evidencias, filtros,
 * lote prioritario para abrir subcategorías y decisiones en lote (rechazar con motivo, corregir la subcategoría y deshacer ambas).
 * No importa ni publica. La verificación comercial sigue siendo una a una: exige haber abierto cada anuncio (`verificacion.ts`).
 * ==============================================================================
 */
import { readAffiliateCatalog } from '../affiliateCatalog';
import { getCategories } from '../categories';
import { idEnCatalogo } from '../categoriasComerciales';
import { normalizeSourceId } from '../offerIdentity';
import { readProductsFromFile } from '../productStore';
import { nodoPorId, rutaDe, TAXONOMIA } from '../taxonomia/arbol';
import { guardarCorreccion, leerCorrecciones, leerRechazados, rechazar, restaurar, type Correccion, type Rechazo } from './memoria';
import { cargarPolitica, DIAS_VERIFICACION } from './politica';
import { seleccionarParaCobertura, type FilaCobertura, type Senales } from './seleccionCobertura';
import { comprobacionVigente } from './comprobacion';
import { agruparMismoProducto, nivelDe, posiblesDuplicados, soloFaltaVerificar, triar, type Clase, type Nivel, type Requisito, type Triaje } from './triaje';
import type { Candidato, Politica } from './tipos';
import { borradorDescripcion, candidatosVigentes, enlaceDirecto, historialVerificacion, registrar, ritmoVerificacion, verificable, verificacionesAnteriores, type AccionRegistrada, type RegistroVerificacion, type RitmoVerificacion, type VerificacionAnterior } from './verificacion';

export const POR_PAGINA = 20;
export const MAXIMO_POR_LOTE = 50;
/** Motivos de rechazo que ofrece el panel; también se puede escribir otro. */
export const MOTIVOS_RECHAZO = ['Recambio o accesorio, no el aparato', 'Duplicado de otra ficha', 'Agotado o anuncio retirado', 'Título o información engañosos', 'Calidad insuficiente', 'Precio que no corresponde', 'No encaja en la tienda'] as const;

/** Orden para enseñar los niveles, del más cercano a publicarse al más lejano. */
export const NIVELES_VISIBLES: readonly Nivel[] = ['verificado_por_persona', 'automatica_completa', 'automatica_parcial', 'pendiente_humana', 'informacion_insuficiente', 'caducada', 'duplicado', 'incompatible', 'rechazado'];

export interface FiltrosBandeja { vista: 'prioritarios' | 'todos'; clase: Clase | ''; nivel?: Nivel | ''; motivo: string; sub: string; texto: string; pagina: number; /** Uno a uno: sólo lo que espera una decisión. */ rapida?: boolean }
export function leerFiltros(q: URLSearchParams): FiltrosBandeja {
  const clase = q.get('vclase') ?? '';
  const hayFiltro = ['vclase', 'vnivel', 'vmotivo', 'vsub', 'vtexto'].some((k) => q.get(k));
  return {
    vista: q.get('vvista') === 'todos' || (hayFiltro && q.get('vvista') !== 'prioritarios') ? 'todos' : 'prioritarios',
    clase: (['verificado', 'revision_humana', 'rechazado', 'pendiente_actualizacion'] as const).find((c) => c === clase) ?? '',
    nivel: NIVELES_VISIBLES.find((n) => n === q.get('vnivel')) ?? '',
    motivo: (q.get('vmotivo') ?? '').slice(0, 80), sub: (q.get('vsub') ?? '').slice(0, 120), texto: (q.get('vtexto') ?? '').trim().slice(0, 80),
    rapida: q.get('vrapida') === '1',
    pagina: Math.max(1, Math.min(9999, Number.parseInt(q.get('vpag') ?? '1', 10) || 1)),
  };
}

export interface FilaBandeja {
  clave: string; titulo: string; precio: number | null; moneda: string | null; red: string; comercio: string; imagen: string | null; enlace: string | null;
  clase: Clase; nivel: Nivel; nivelMotivo: string; motivos: string[]; requisitos: Requisito[]; verificable: boolean;
  /** Lo que ya ha demostrado una API: se ofrece relleno, pero lo confirma la persona. */
  sugerido: { varianteNombre: string; sku: string; existencias: boolean; nuevo: boolean } | null;
  /** Principio de descripción con lo que dice el anuncio; incompleto a propósito. */
  borrador: string;
  /** Qué cambia en la web si se verifica. */
  impacto: string | null;
  subcategoriaId: string | null; subcategoria: string | null; confianza: string;
  /** Subcategoría que existe en administración: sin ella el lote no puede importarlo. */
  destinoExiste: boolean;
  duplicado: { id: string; titulo: string } | null; copias: number;
  puesto: number | null; suplente: boolean; senales: Senales;
  rechazo: Rechazo | null; correccion: Correccion | null; anterior: VerificacionAnterior | null; verificadoEn: string | null; caducaEn: string | null;
}
export interface Bandeja {
  filtros: FiltrosBandeja; filas: FilaBandeja[]; coincidencias: number; paginas: number;
  porClase: Record<Clase, number>; porNivel: Partial<Record<Nivel, number>>; motivos: Array<{ motivo: string; n: number }>; subcategorias: Array<{ id: string; nombre: string; raiz: string; n: number }>;
  destinos: Array<{ id: string; nombre: string; raiz: string }>;
  apertura: { abre: number; necesarios: number; suplentes: number; sinReserva: Array<{ nombre: string; motivo: string }> };
  historial: RegistroVerificacion[]; diasValidez: number; ritmo: RitmoVerificacion;
}

const sinDetalle = (m: string) => m.split(':')[0];
const subDe = (c: Candidato) => rutaDe(c.clasificacion?.subcategoriaId ?? '')[1] ?? null;

/** Subcategorías del árbol que existen en administración (las únicas que se pueden asignar). */
export function destinosPosibles(): Bandeja['destinos'] {
  const cats = getCategories().map((c) => ({ id: c.id, slug: c.slug, parentId: c.parentId ?? null })); const ids = new Set(cats.map((c) => c.id));
  return TAXONOMIA.filter((n) => n.nivel === 2 && ids.has(idEnCatalogo(n.id, cats))).map((n) => ({ id: n.id, nombre: n.nombre, raiz: nodoPorId(n.padre)?.nombre ?? '' }));
}

/** Ventas, valoración y comisión que declara la fuente (no se guardan en el candidato). */
export function senalesDeCache(productos: Array<Record<string, any>> = readAffiliateCatalog()?.products ?? []): Map<string, Senales> {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  return new Map(productos.map((p) => [`${p.network}:${normalizeSourceId(String(p.externalId ?? ''))}`, { ventas: n(p.sales), valoracion: n(p.rating), comision: n(p.commissionRate) }]));
}

/** Triaje de todos los candidatos y orden en que conviene comprobarlos. Lo usan el panel y la ronda (que comprueba por API los primeros). */
export function priorizar(e: { filas: FilaCobertura[]; candidatos: Candidato[]; productos: Array<Record<string, any>>; politica: Politica; senales?: Map<string, Senales>; ahora: Date }) {
  const candidatos = e.candidatos.filter((c) => c.estado !== 'publicado');
  const parecidos = posiblesDuplicados(candidatos, e.productos);
  const T = new Map<string, Triaje>(candidatos.map((c) => [c.clave, triar(c, e.politica, e.ahora, parecidos.get(c.clave) ?? null)]));
  const vivos = candidatos.filter((c) => T.get(c.clave)!.clase !== 'rechazado');
  const grupo = agruparMismoProducto(vivos.map((c) => ({ id: c.clave, titulo: c.titulo, imagen: c.imagen, gtin: c.gtin, ambito: subDe(c)?.id })));
  const cache = e.senales ?? senalesDeCache();
  const senales = new Map(vivos.map((c) => [c.clave, cache.get(`${c.red}:${c.sourceId}`) ?? { ventas: null, valoracion: null, comision: null }]));
  const sel = seleccionarParaCobertura({ filas: e.filas, candidatos: vivos, apto: (c) => soloFaltaVerificar(T.get(c.clave)!), grupo, senales });
  return { candidatos, T, vivos, grupo, senales, sel };
}

export function bandeja(e: { filas: FilaCobertura[]; filtros: FiltrosBandeja; candidatos?: Candidato[]; politica?: Politica; productos?: Array<Record<string, any>>; senales?: Map<string, Senales>; ahora?: Date }): Bandeja {
  const ahora = e.ahora ?? new Date(); const politica = e.politica ?? cargarPolitica().politica;
  const productos = e.productos ?? (readProductsFromFile() as Array<Record<string, any>>);
  const { candidatos, T, grupo, senales, sel } = priorizar({ filas: e.filas, candidatos: e.candidatos ?? candidatosVigentes(), productos, politica, senales: e.senales, ahora });
  const N = new Map(candidatos.map((c) => [c.clave, nivelDe(T.get(c.clave)!)]));
  const copias = new Map<string, number>(); for (const g of grupo.values()) copias.set(g, (copias.get(g) ?? 0) + 1);
  const elegido = new Map(sel.elegidos.map((x) => [x.clave, x]));
  const porVerificar = (clave: string) => T.get(clave)!.clase !== 'verificado';
  const apertura = new Map(sel.aperturas.map((a) => [a.id, { nombre: a.nombre, faltan: a.elegidos.filter(porVerificar).length, abre: a.abre }]));
  const impactoDe = (clave: string): string | null => {
    const x = elegido.get(clave); const a = x && apertura.get(x.subcategoriaId);
    if (!x || !a?.abre) return null;
    return !x.titular ? `Suplente de «${a.nombre}»` : a.faltan <= 1 ? `Es el último que falta para abrir «${a.nombre}»` : `Faltan ${a.faltan} para abrir «${a.nombre}»`;
  };

  const porClase: Record<Clase, number> = { verificado: 0, revision_humana: 0, rechazado: 0, pendiente_actualizacion: 0 };
  const porNivel: Partial<Record<Nivel, number>> = {};
  const motivos = new Map<string, number>(); const subs = new Map<string, number>();
  for (const c of candidatos) {
    const t = T.get(c.clave)!; porClase[t.clase!] += 1; const nv = N.get(c.clave)!.nivel; porNivel[nv] = (porNivel[nv] ?? 0) + 1;
    for (const m of new Set(t.motivos.map(sinDetalle))) motivos.set(m, (motivos.get(m) ?? 0) + 1);
    const s = subDe(c); if (s && t.clase !== 'rechazado') subs.set(s.id, (subs.get(s.id) ?? 0) + 1);
  }
  const { filtros: f } = e; const texto = f.texto.toLowerCase();
  const lista = candidatos.filter((c) => {
    const t = T.get(c.clave)!;
    return (!f.rapida || (t.clase !== 'verificado' && t.clase !== 'rechazado')) && (f.vista === 'todos' || elegido.has(c.clave)) && (!f.clase || t.clase === f.clase) && (!f.nivel || N.get(c.clave)!.nivel === f.nivel) && (!f.motivo || t.motivos.some((m) => sinDetalle(m) === f.motivo))
      && (!f.sub || subDe(c)?.id === f.sub) && (!texto || c.titulo.toLowerCase().includes(texto) || c.comercio.toLowerCase().includes(texto) || c.clave.includes(texto));
  }).sort((a, b) => (elegido.get(a.clave)?.puesto ?? 1e9) - (elegido.get(b.clave)?.puesto ?? 1e9) || (senales.get(b.clave)?.ventas ?? 0) - (senales.get(a.clave)?.ventas ?? 0) || a.clave.localeCompare(b.clave));
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA)); const pagina = Math.min(f.pagina, paginas);
  const destinos = destinosPosibles(); const existe = new Set(destinos.map((d) => d.id));
  const rechazados = leerRechazados(); const correcciones = leerCorrecciones(); const anteriores = verificacionesAnteriores();
  const titulo = new Map(productos.map((p) => [String(p.id), String(p.title ?? p.id)]));
  const filas = lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map((c): FilaBandeja => {
    const t = T.get(c.clave)!; const s = subDe(c); const x = elegido.get(c.clave); const k = comprobacionVigente(c, ahora); const v = Date.parse(c.verificacion?.verificadoEn ?? '');
    return {
      clave: c.clave, titulo: c.titulo, precio: c.precio, moneda: c.moneda, red: c.red, comercio: c.comercio, imagen: c.imagen, enlace: enlaceDirecto(c),
      clase: t.clase!, nivel: N.get(c.clave)!.nivel, nivelMotivo: N.get(c.clave)!.motivo,
      sugerido: k && (k.variante.estado === 'probado' || k.existencias.estado === 'probado') ? { varianteNombre: k.variante.estado === 'probado' ? k.variante.valor : '', sku: k.sku ?? '', existencias: k.existencias.estado === 'probado', nuevo: k.condicion.estado === 'probado' } : null,
      borrador: borradorDescripcion(c, k), impacto: impactoDe(c.clave),
      motivos: t.motivos, requisitos: t.requisitos, verificable: verificable(c, politica, ahora).ok,
      subcategoriaId: s?.id ?? null, subcategoria: s?.nombre ?? null, confianza: c.clasificacion?.confianza ?? 'sin_clasificar', destinoExiste: Boolean(s && existe.has(s.id)),
      duplicado: t.posibleDuplicado ? { id: t.posibleDuplicado, titulo: titulo.get(t.posibleDuplicado) ?? t.posibleDuplicado } : null,
      copias: (copias.get(grupo.get(c.clave) ?? '') ?? 1) - 1, puesto: x?.puesto ?? null, suplente: Boolean(x && !x.titular), senales: senales.get(c.clave) ?? { ventas: null, valoracion: null, comision: null },
      rechazo: rechazados[c.clave] ?? null, correccion: correcciones[c.clave] ?? null, anterior: anteriores[c.clave] ?? null,
      verificadoEn: c.verificacion?.verificadoEn ?? null, caducaEn: Number.isFinite(v) ? new Date(v + DIAS_VERIFICACION * 86_400_000).toISOString() : null,
    };
  });
  return {
    filtros: { ...f, pagina }, filas, coincidencias: lista.length, paginas, porClase, porNivel,
    motivos: [...motivos].map(([motivo, n]) => ({ motivo, n })).sort((a, b) => b.n - a.n),
    subcategorias: [...subs].map(([id, n]) => ({ id, nombre: nodoPorId(id)!.nombre, raiz: nodoPorId(nodoPorId(id)!.padre)?.nombre ?? '', n })).sort((a, b) => a.raiz.localeCompare(b.raiz, 'es') || a.nombre.localeCompare(b.nombre, 'es')),
    destinos,
    apertura: { abre: sel.abre, necesarios: sel.necesarios, suplentes: sel.elegidos.length - sel.necesarios, sinReserva: sel.aperturas.filter((a) => !a.abre).map((a) => ({ nombre: a.nombre, motivo: a.motivo! })) },
    historial: historialVerificacion(), diasValidez: DIAS_VERIFICACION, ritmo: ritmoVerificacion(ahora),
  };
}

/* ───────────────────────── decisiones en lote ───────────────────────── */

export type AccionLote = Exclude<AccionRegistrada, 'verificar' | 'anular'>;
export const ACCIONES_LOTE: readonly AccionLote[] = ['rechazar', 'restaurar', 'corregir', 'quitar_correccion'];

/** Aplica UNA decisión a varios candidatos. Lo que no se puede aplicar se dice; lo demás se guarda. */
export function decidirEnLote(e: { accion: AccionLote; claves: string[]; motivo?: string; subcategoriaId?: string }, actor: string, ahora = new Date()): { ok: boolean; mensaje: string; aplicados: string[]; fallos: Array<{ clave: string; motivo: string }> } {
  const claves = [...new Set(e.claves)]; const motivo = String(e.motivo ?? '').trim();
  const no = (mensaje: string) => ({ ok: false, mensaje, aplicados: [], fallos: [] });
  if (!claves.length) return no('No has marcado ningún candidato.');
  if (claves.length > MAXIMO_POR_LOTE) return no(`Como máximo ${MAXIMO_POR_LOTE} candidatos a la vez.`);
  if (e.accion === 'rechazar' && motivo.length < 3) return no('Indica el motivo del rechazo.');
  const destino = e.accion === 'corregir' ? destinosPosibles().find((d) => d.id === e.subcategoriaId) : undefined;
  if (e.accion === 'corregir' && !destino) return no('Elige una subcategoría que exista en administración.');
  const porClave = new Map(candidatosVigentes().map((c) => [c.clave, c]));
  const aplicados: string[] = []; const fallos: Array<{ clave: string; motivo: string }> = [];
  for (const clave of claves) {
    const c = porClave.get(clave);
    let r: { ok: boolean; mensaje: string };
    if (!c && (e.accion === 'rechazar' || e.accion === 'corregir')) r = { ok: false, mensaje: 'No está en la última ronda de candidatos.' };
    else if (c?.estado === 'publicado') r = { ok: false, mensaje: 'Ya es una ficha publicada: se gestiona en el catálogo.' };
    else if (e.accion === 'rechazar') r = rechazar(clave, motivo, actor, c!.titulo);
    else if (e.accion === 'restaurar') r = restaurar(clave);
    else if (e.accion === 'quitar_correccion') r = guardarCorreccion(clave, null);
    else if (c!.clasificacion?.motivo?.startsWith('fuera_de_taxonomia')) r = { ok: false, mensaje: 'Es de un tema excluido de la tienda: no se puede clasificar.' };
    else r = guardarCorreccion(clave, { subcategoriaId: destino!.id, anterior: c!.clasificacion?.subcategoriaId ?? null, motivo, actor });
    if (r.ok) aplicados.push(clave); else fallos.push({ clave, motivo: r.mensaje });
  }
  registrar(claves.map((clave): RegistroVerificacion => {
    const f = fallos.find((x) => x.clave === clave);
    return { en: ahora.toISOString(), actor, accion: e.accion, clave, resultado: f ? 'rechazada' : 'guardada', motivos: [f?.motivo ?? (destino?.nombre || motivo)].filter(Boolean) };
  }));
  const hecho = { rechazar: 'rechazado(s)', restaurar: 'restaurado(s)', corregir: `movido(s) a ${destino?.nombre}`, quitar_correccion: 'devuelto(s) al clasificador' }[e.accion];
  return { ok: aplicados.length > 0, mensaje: `${aplicados.length} candidato(s) ${hecho}${fallos.length ? ` · ${fallos.length} sin aplicar: ${fallos[0].motivo}` : ''}.`, aplicados, fallos };
}
