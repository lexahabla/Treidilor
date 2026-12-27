/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · COBERTURA POR SUBCATEGORÍA
 * ==============================================================================
 * Qué hay y qué falta en cada subcategoría del árbol, con los criterios que YA existen:
 *   - «válido» = `evaluarElegibilidad` (el mismo de portada, historias y ranking);
 *   - candidatos = `veredictoDe` y `motivosPublicacion` de la política.
 * Un anuncio repetido en varias fichas cuenta UNA vez. La disponibilidad se informa aparte (confirmada / no indicada / agotada):
 * un precio verificado no implica stock.
 * Los objetivos son sólo de seguimiento y de orden de búsqueda: no cambian la publicación ni la visibilidad pública.
 * Sin red y sin IA. Sólo escribe `guardarObjetivo`.
 * ==============================================================================
 */
import { evaluarElegibilidad } from '../comercial/elegibilidad';
import { categoriasVisibles, idEnArbol, idEnCatalogo, resolverRaizComercial } from '../categoriasComerciales';
import { getCategories, type Category } from '../categories';
import { detectNetworkId } from '../productNetwork';
import { readProductsFromFile } from '../productStore';
import { anuncioDe as idAnuncio, tiendasDe, vendedorDe } from '../comercial/vendedor';
import { RAICES_APROBADAS, TAXONOMIA, nodoPorId, rutaDe } from '../taxonomia/arbol';
import { PLAN_BUSQUEDAS } from '../taxonomia/busquedas';
import { nombrePedidoDe } from '../taxonomia/estructuraComercial';
import { escribirJson, leerJson } from './almacen';
import { motivosPublicacion } from './politica';
import { veredictoDe } from './veredicto';
import type { Candidato, Politica } from './tipos';

type Any = Record<string, any>;

export const ARCHIVO_OBJETIVOS = 'abastecimiento-objetivos.json';
export interface Objetivo { validos: number; vendedores: number }
export interface Objetivos { porDefecto: Objetivo; porSubcategoria: Record<string, Objetivo> }

const entero = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const objetivoValido = (o: Any | undefined): o is Objetivo => Boolean(o) && entero(o!.validos, 500) && entero(o!.vendedores, 100);

export function leerObjetivos(politica: Politica): Objetivos {
  const base = { validos: politica.taxonomia.minimoCandidatos, vendedores: politica.taxonomia.minimoVendedores };
  const raw = leerJson<Partial<Objetivos> | null>(ARCHIVO_OBJETIVOS, null);
  return {
    porDefecto: objetivoValido(raw?.porDefecto) ? raw!.porDefecto : base,
    porSubcategoria: Object.fromEntries(Object.entries(raw?.porSubcategoria ?? {}).filter(([id, o]) => nodoPorId(id)?.nivel === 2 && objetivoValido(o))),
  };
}

/** `subcategoriaId` vacío = objetivo general. `validos: null` quita el objetivo propio de esa subcategoría. */
export function guardarObjetivo(politica: Politica, subcategoriaId: string, validos: number | null, vendedores: number | null): { ok: boolean; mensaje: string } {
  const o = leerObjetivos(politica);
  if (subcategoriaId && nodoPorId(subcategoriaId)?.nivel !== 2) return { ok: false, mensaje: 'Subcategoría no reconocida.' };
  if (subcategoriaId && validos === null) delete o.porSubcategoria[subcategoriaId];
  else {
    const nuevo = { validos: validos as number, vendedores: vendedores as number };
    if (!objetivoValido(nuevo)) return { ok: false, mensaje: 'Objetivo no válido: productos 0-500 y vendedores 0-100.' };
    if (subcategoriaId) o.porSubcategoria[subcategoriaId] = nuevo;
    else o.porDefecto = nuevo;
  }
  escribirJson(ARCHIVO_OBJETIVOS, o);
  return { ok: true, mensaje: 'Objetivo guardado. Cambia el orden de las próximas búsquedas, no las reglas de publicación.' };
}

export type EstadoCobertura = 'sin_productos' | 'insuficiente' | 'suficiente';
export interface FilaCobertura {
  id: string; raizId: string; nombre: string; nombrePedido: string | null;
  existe: boolean; visible: boolean;
  fichas: number; validos: number; vendedores: number; nombresVendedores: string[];
  disponibilidad: { confirmada: number; noIndicada: number; agotada: number };
  /** Productos válidos por red de origen: mide si la subcategoría depende de un solo proveedor. */
  porRed: Record<string, number>;
  pendientesVerificacion: number; descartadas: number; motivosDescarte: Record<string, number>;
  candidatos: { admisibles: number; publicables: number; revision: number; rechazados: number; motivos: Record<string, number> };
  objetivo: Objetivo; estado: EstadoCobertura;
  /** Productos válidos que faltan para el objetivo, y los que ni siquiera tienen candidato PUBLICABLE esperando. */
  falta: number; faltaBuscar: number;
  terminosBusqueda: number;
}
export interface FilaRaiz { id: string; nombre: string; fichas: number; validos: number; vendedores: number; sinProductos: number; insuficientes: number; suficientes: number }
export interface Cobertura { generadoEn: string; objetivos: Objetivos; raices: FilaRaiz[]; subcategorias: FilaCobertura[]; sinSubcategoria: number }

const SOLO_VERIFICACION = new Set(['precio_sin_verificar', 'precio_caducado', 'oferta_en_duda']);
const sumar = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
/** Subcategoría (nivel 2) del árbol a la que pertenece un id del árbol (subcategoría o familia). */
const nivel2De = (id: string | null | undefined): string | null => (id ? rutaDe(id)[1]?.id ?? null : null);

export interface EntradaCobertura { politica: Politica; candidatos: Candidato[]; productos?: Any[]; categorias?: Category[]; ahora?: Date; objetivos?: Objetivos }

export function calcularCobertura({ politica, candidatos, productos, categorias = getCategories(), ahora = new Date(), objetivos }: EntradaCobertura): Cobertura {
  const P = (productos ?? (readProductsFromFile() as Any[])).filter((p) => !p.retirado);
  const metas = objetivos ?? leerObjetivos(politica);
  const existentes = new Set(categorias.map((c) => c.id));
  const visibles = new Set(categoriasVisibles(categorias, P, undefined, ahora).map((c) => c.id));
  // Tienda real de una ficha: la del candidato con el mismo anuncio; si no se conoce, la plataforma.
  const tiendas = tiendasDe(candidatos);

  const nodos = TAXONOMIA.filter((n) => n.nivel === 2);
  const filas = new Map<string, FilaCobertura & { anuncios: Set<string>; tiendas: Set<string> }>(nodos.map((n) => [n.id, {
    id: n.id, raizId: n.padre!, nombre: n.nombre, nombrePedido: nombrePedidoDe(n.id),
    existe: existentes.has(idEnCatalogo(n.id, categorias)), visible: visibles.has(idEnCatalogo(n.id, categorias)),
    fichas: 0, validos: 0, vendedores: 0, disponibilidad: { confirmada: 0, noIndicada: 0, agotada: 0 }, porRed: {},
    pendientesVerificacion: 0, descartadas: 0, motivosDescarte: {},
    candidatos: { admisibles: 0, publicables: 0, revision: 0, rechazados: 0, motivos: {} },
    objetivo: metas.porSubcategoria[n.id] ?? metas.porDefecto, estado: 'sin_productos', falta: 0, faltaBuscar: 0,
    terminosBusqueda: PLAN_BUSQUEDAS.filter((e) => e.sub === n.id).reduce((s, e) => s + e.aliexpress.length, 0),
    nombresVendedores: [], anuncios: new Set<string>(), tiendas: new Set<string>(),
  }]));

  const porRaiz = new Map<string, { fichas: number; anuncios: Set<string>; tiendas: Set<string> }>(RAICES_APROBADAS.map((r) => [r, { fichas: 0, anuncios: new Set<string>(), tiendas: new Set<string>() }]));
  let sinSubcategoria = 0;
  for (const p of P) {
    const sub = nivel2De(idEnArbol(String(p.subcategory_id ?? '')));
    const raizId = sub ? nodoPorId(sub)!.padre! : resolverRaizComercial(String(p.category_id ?? p.category ?? ''));
    const raiz = porRaiz.get(raizId ?? '');
    const fila = sub ? filas.get(sub) : undefined;
    if (!fila) sinSubcategoria += 1;
    if (raiz) raiz.fichas += 1;
    if (fila) fila.fichas += 1;
    const e = evaluarElegibilidad(p, ahora);
    if (fila && p.inStock === false) fila.disponibilidad.agotada += 1;
    if (!e.elegible) {
      if (!fila) continue;
      if (e.motivos.every((m) => SOLO_VERIFICACION.has(m))) fila.pendientesVerificacion += 1;
      else { fila.descartadas += 1; for (const m of e.motivos) sumar(fila.motivosDescarte, m); }
      continue;
    }
    const anuncio = idAnuncio(p.sourceId) || String(p.id);
    const tienda = vendedorDe(p, tiendas);
    raiz?.anuncios.add(anuncio); if (tienda) raiz?.tiendas.add(tienda);
    if (!fila || fila.anuncios.has(anuncio)) continue;
    fila.anuncios.add(anuncio); if (tienda) fila.tiendas.add(tienda);
    sumar(fila.porRed, detectNetworkId(p as never) || 'sin red');
    fila.disponibilidad[p.inStock === true ? 'confirmada' : 'noIndicada'] += 1;
  }

  for (const c of candidatos) {
    const fila = filas.get(nivel2De(c.clasificacion?.subcategoriaId) ?? '');
    if (!fila) continue;
    const v = veredictoDe(c, politica, ahora);
    if (v.veredicto === 'admisible') { fila.candidatos.admisibles += 1; if (!motivosPublicacion(politica, c, ahora).length) fila.candidatos.publicables += 1; }
    else if (v.veredicto !== 'publicado') {
      fila.candidatos[v.veredicto === 'rechazado' ? 'rechazados' : 'revision'] += 1;
      if (v.motivos[0]) sumar(fila.candidatos.motivos, v.motivos[0]);
    }
  }

  const subcategorias = [...filas.values()].map(({ anuncios, tiendas: t, ...f }) => {
    f.validos = anuncios.size; f.vendedores = t.size; f.nombresVendedores = [...t].sort();
    const cumple = f.validos >= f.objetivo.validos && f.vendedores >= f.objetivo.vendedores;
    f.estado = f.validos === 0 ? 'sin_productos' : cumple ? 'suficiente' : 'insuficiente';
    // Con productos de sobra pero de un solo vendedor sigue faltando uno de otra tienda.
    f.falta = Math.max(0, f.objetivo.validos - f.validos, f.objetivo.vendedores - f.vendedores);
    // Sólo cuenta como cubierto lo que podría publicarse: un admisible sin verificación comercial no llena la subcategoría
    // (10/12/2026: 877 admisibles y 0 publicables hacían que el descubrimiento diera por cubiertas las subcategorías vacías).
    f.faltaBuscar = Math.max(0, f.falta - f.candidatos.publicables);
    return f;
  });
  const raices = RAICES_APROBADAS.map((id) => {
    const r = porRaiz.get(id)!;
    const suyas = subcategorias.filter((f) => f.raizId === id);
    return { id, nombre: nodoPorId(id)!.nombre, fichas: r.fichas, validos: r.anuncios.size, vendedores: r.tiendas.size,
      sinProductos: suyas.filter((f) => f.estado === 'sin_productos').length, insuficientes: suyas.filter((f) => f.estado === 'insuficiente').length, suficientes: suyas.filter((f) => f.estado === 'suficiente').length };
  });
  return { generadoEn: ahora.toISOString(), objetivos: metas, raices, subcategorias, sinSubcategoria };
}
