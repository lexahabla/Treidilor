/**
 * TREIDILOR — EDITORIAL · ALMACÉN, FLUJO DE ESTADOS Y VERSIONES
 * Archivo `editorial-articulos.json` (volumen de datos, escritura atómica con .bak). Flujo: borrador → revision → aprobado → publicado → archivado.
 * Publicar exige los controles de `calidad.ts` sin errores. Cada guardado conserva una versión recuperable (máx. 20). Un artículo publicado
 * que se edita VUELVE a «revision» salvo que se guarde sin cambiar el contenido: nada cambia en la web sin pasar otra vez los controles.
 */
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { getCategories } from '../categories';
import { evaluarArticulo, slugDe, type Resultado } from './calidad';
import { resolverCatalogo, type ProductoResuelto } from './resolver';
import {
  MAX_SECCIONES, MAX_TEXTO_SECCION, MAX_VERSIONES, ORIGENES_SECCION, SCHEMA_EDITORIAL, TIPOS_ARTICULO,
  type Articulo, type Comparativa, type Contenido, type DocumentoEditorial, type EstadoArticulo, type Seccion,
} from './tipos';

export const ARCHIVO_EDITORIAL = 'editorial-articulos.json';
const TRANSICIONES: Record<EstadoArticulo, EstadoArticulo[]> = {
  borrador: ['revision', 'archivado'],
  revision: ['borrador', 'aprobado', 'archivado'],
  aprobado: ['borrador', 'revision', 'publicado', 'archivado'],
  publicado: ['revision', 'archivado'],
  archivado: ['borrador'],
};

export class ErrorEditorial extends Error {
  constructor(public codigo: string, mensaje: string, public estado = 400, public detalle?: unknown) { super(mensaje); }
}

export function leerDocumento(): DocumentoEditorial {
  const d = leerJson<Partial<DocumentoEditorial>>(ARCHIVO_EDITORIAL, {});
  return { schema: SCHEMA_EDITORIAL, articulos: Array.isArray(d.articulos) ? d.articulos : [], propuestas: Array.isArray(d.propuestas) ? d.propuestas : [] };
}
export const guardarDocumento = (d: DocumentoEditorial): void => escribirJson(ARCHIVO_EDITORIAL, d);

const txt = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
const listaIds = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 160))].slice(0, max) : []);
const idNuevo = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Normaliza y recorta lo que llega del editor. Nunca confía en el cliente: no admite estado, versiones ni fechas. */
export function normalizarContenido(raw: unknown): Contenido {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const tipo = (TIPOS_ARTICULO as readonly string[]).includes(o.tipo) ? o.tipo : 'guia';
  const secciones: Seccion[] = (Array.isArray(o.secciones) ? o.secciones : []).slice(0, MAX_SECCIONES).map((s: any, i: number) => ({
    id: txt(s?.id, 40) || `s${i + 1}`,
    titulo: txt(s?.titulo, 140),
    texto: txt(s?.texto, MAX_TEXTO_SECCION),
    origen: (ORIGENES_SECCION as readonly string[]).includes(s?.origen) ? s.origen : 'editorial',
    ...(listaIds(s?.productos, 8).length ? { productos: listaIds(s?.productos, 8) } : {}),
  }));
  let comparativa: Comparativa | undefined;
  if (tipo === 'comparativa' && o.comparativa) {
    const productos = listaIds(o.comparativa.productos, 4);
    const analisis: Comparativa['analisis'] = {};
    for (const id of productos) { const a = o.comparativa.analisis?.[id]; analisis[id] = { limitaciones: txt(a?.limitaciones, 900), paraQuien: txt(a?.paraQuien, 900) }; }
    comparativa = { productos, caracteristicas: (Array.isArray(o.comparativa.caracteristicas) ? o.comparativa.caracteristicas : []).map((x: unknown) => txt(x, 80)).filter(Boolean).slice(0, 12), analisis };
  }
  const imagen = txt(o.imagen, 300);
  return {
    tipo, titulo: txt(o.titulo, 160), resumen: txt(o.resumen, 400),
    ...(txt(o.seoTitulo, 120) ? { seoTitulo: txt(o.seoTitulo, 120) } : {}),
    ...(txt(o.categoriaId, 120) ? { categoriaId: txt(o.categoriaId, 120) } : {}),
    ...(imagen ? { imagen, imagenAlt: txt(o.imagenAlt, 200) } : {}),
    secciones, ...(comparativa ? { comparativa } : {}),
  };
}

const contenidoDe = (a: Articulo): Contenido => { const { tipo, titulo, seoTitulo, resumen, categoriaId, imagen, imagenAlt, secciones, comparativa } = a; return JSON.parse(JSON.stringify({ tipo, titulo, seoTitulo, resumen, categoriaId, imagen, imagenAlt, secciones, comparativa })); };
const mismoContenido = (a: Contenido, b: Contenido) => JSON.stringify(a) === JSON.stringify(b);
const categoriasValidas = (): Set<string> => { try { return new Set(getCategories().map((c) => c.id)); } catch { return new Set(); } };

export function evaluar(a: Articulo, doc = leerDocumento(), catalogo: Map<string, ProductoResuelto> = resolverCatalogo()): Resultado {
  return evaluarArticulo(a, catalogo, doc.articulos, { categoriasValidas: categoriasValidas() });
}

/** Crea (sin id) o guarda (con id). `revision` evita pisar la edición de otra persona (409). */
export function guardarArticulo(entrada: { id?: string; slug?: string; revision?: number; contenido: unknown; origen?: 'manual' | 'propuesta' }, autor: string, ahora = new Date()): Articulo {
  const doc = leerDocumento(); const c = normalizarContenido(entrada.contenido); const t = ahora.toISOString();
  if (c.titulo.length < 3) throw new ErrorEditorial('titulo_requerido', 'El título es obligatorio.');
  let a = entrada.id ? doc.articulos.find((x) => x.id === entrada.id) : undefined;
  if (entrada.id && !a) throw new ErrorEditorial('no_existe', 'El artículo no existe.', 404);
  if (!a) {
    const slug = slugDe(entrada.slug || c.titulo) || idNuevo('articulo');
    if (doc.articulos.some((x) => x.slug === slug)) throw new ErrorEditorial('slug_repetido', 'Ya existe un artículo con esa URL.', 409);
    a = { ...c, id: idNuevo('art'), slug, estado: 'borrador', creadoEn: t, actualizadoEn: t, revision: 1, origen: entrada.origen ?? 'manual', versiones: [] };
    a.versiones.push({ n: 1, guardadaEn: t, autor, estado: 'borrador', contenido: contenidoDe(a) });
    doc.articulos.push(a);
  } else {
    if (entrada.revision !== undefined && entrada.revision !== a.revision) throw new ErrorEditorial('conflicto', 'Otra edición se guardó antes que esta. Recarga el artículo.', 409);
    if (a.estado === 'archivado') throw new ErrorEditorial('archivado', 'Un artículo archivado no se edita: recupéralo antes como borrador.', 409);
    const antes = contenidoDe(a);
    if (!mismoContenido(antes, c)) {
      // La URL de un artículo publicado no cambia (enlaces y buscadores).
      const nuevoSlug = entrada.slug ? slugDe(entrada.slug) : a.slug;
      if (nuevoSlug !== a.slug) {
        if (a.publicadoEn) throw new ErrorEditorial('slug_publicado', 'La URL de un artículo ya publicado no se puede cambiar.', 409);
        if (doc.articulos.some((x) => x.id !== a!.id && x.slug === nuevoSlug)) throw new ErrorEditorial('slug_repetido', 'Ya existe un artículo con esa URL.', 409);
        a.slug = nuevoSlug;
      }
      Object.assign(a, { seoTitulo: undefined, categoriaId: undefined, imagen: undefined, imagenAlt: undefined, comparativa: undefined }, c);
      if (a.estado === 'publicado' || a.estado === 'aprobado') a.estado = 'revision';
      a.revision += 1; a.actualizadoEn = t; delete a.avisos;
      a.versiones.push({ n: (a.versiones.at(-1)?.n ?? 0) + 1, guardadaEn: t, autor, estado: a.estado, contenido: contenidoDe(a) });
      a.versiones = a.versiones.slice(-MAX_VERSIONES);
    }
  }
  guardarDocumento(doc);
  return a;
}

export function cambiarEstado(id: string, a: EstadoArticulo, autor: string, opciones: { programadoPara?: string | null } = {}, ahora = new Date()): { articulo: Articulo; resultado: Resultado } {
  const doc = leerDocumento(); const art = doc.articulos.find((x) => x.id === id);
  if (!art) throw new ErrorEditorial('no_existe', 'El artículo no existe.', 404);
  if (!TRANSICIONES[art.estado].includes(a)) throw new ErrorEditorial('transicion_no_permitida', `No se puede pasar de «${art.estado}» a «${a}».`, 409);
  const resultado = evaluar(art, doc);
  if ((a === 'aprobado' || a === 'publicado') && !resultado.puedePublicar) throw new ErrorEditorial('controles_no_superados', 'El artículo no supera los controles de calidad.', 422, resultado);
  const programado = opciones.programadoPara ? Date.parse(opciones.programadoPara) : NaN;
  if (a === 'publicado' && Number.isFinite(programado) && programado > ahora.getTime()) {
    // Programar: queda aprobado y el mantenimiento lo publica a su hora si sigue superando los controles.
    art.estado = 'aprobado'; art.programadoPara = new Date(programado).toISOString();
  } else {
    art.estado = a;
    if (a === 'publicado') { art.publicadoEn = art.publicadoEn ?? ahora.toISOString(); delete art.programadoPara; delete art.avisos; }
    if (a !== 'aprobado' && a !== 'publicado') delete art.programadoPara;
  }
  art.actualizadoEn = ahora.toISOString(); art.revision += 1;
  art.versiones.push({ n: (art.versiones.at(-1)?.n ?? 0) + 1, guardadaEn: ahora.toISOString(), autor, estado: art.estado, contenido: contenidoDe(art) });
  art.versiones = art.versiones.slice(-MAX_VERSIONES);
  guardarDocumento(doc);
  return { articulo: art, resultado };
}

export function restaurarVersion(id: string, n: number, autor: string, ahora = new Date()): Articulo {
  const doc = leerDocumento(); const art = doc.articulos.find((x) => x.id === id);
  if (!art) throw new ErrorEditorial('no_existe', 'El artículo no existe.', 404);
  const v = art.versiones.find((x) => x.n === n);
  if (!v) throw new ErrorEditorial('version_inexistente', 'Esa versión no existe.', 404);
  if (art.estado === 'archivado') throw new ErrorEditorial('archivado', 'Recupera antes el artículo como borrador.', 409);
  Object.assign(art, { seoTitulo: undefined, categoriaId: undefined, imagen: undefined, imagenAlt: undefined, comparativa: undefined }, JSON.parse(JSON.stringify(v.contenido)));
  if (art.estado === 'publicado' || art.estado === 'aprobado') art.estado = 'revision';
  art.revision += 1; art.actualizadoEn = ahora.toISOString(); delete art.avisos;
  art.versiones.push({ n: (art.versiones.at(-1)?.n ?? 0) + 1, guardadaEn: ahora.toISOString(), autor, estado: art.estado, contenido: contenidoDe(art) });
  art.versiones = art.versiones.slice(-MAX_VERSIONES);
  guardarDocumento(doc);
  return art;
}

/** Elimina SOLO borradores o archivados (por ejemplo, contenidos de prueba). Un artículo publicado se archiva, no se borra. */
export function eliminarArticulo(id: string): void {
  const doc = leerDocumento(); const art = doc.articulos.find((x) => x.id === id);
  if (!art) throw new ErrorEditorial('no_existe', 'El artículo no existe.', 404);
  if (art.estado !== 'borrador' && art.estado !== 'archivado') throw new ErrorEditorial('no_eliminable', 'Solo se eliminan borradores o artículos archivados.', 409);
  doc.articulos = doc.articulos.filter((x) => x.id !== id);
  guardarDocumento(doc);
}

export const publicados = (doc = leerDocumento()): Articulo[] =>
  doc.articulos.filter((a) => a.estado === 'publicado').sort((a, b) => Date.parse(b.publicadoEn ?? b.actualizadoEn) - Date.parse(a.publicadoEn ?? a.actualizadoEn));

/**
 * Tarea del mantenimiento diario (mismo programador: no hay otro). 1) Publica los artículos aprobados cuya hora llegó y que siguen superando
 * los controles. 2) Revisa los publicados: si un producto ya no existe, el artículo pasa a «revision» con el motivo (nunca queda un enlace roto
 * en la web). Con `corregir: false` solo informa.
 */
export function mantenerEditorial(ahora = new Date(), corregir = true): { publicadosAhora: string[]; devueltosARevision: Array<{ id: string; motivo: string }>; programadosPendientes: number; avisos: string[] } {
  const doc = leerDocumento(); const catalogo = resolverCatalogo(ahora);
  const out = { publicadosAhora: [] as string[], devueltosARevision: [] as Array<{ id: string; motivo: string }>, programadosPendientes: 0, avisos: [] as string[] };
  let cambio = false;
  for (const a of doc.articulos) {
    if (a.estado === 'aprobado' && a.programadoPara) {
      if (Date.parse(a.programadoPara) > ahora.getTime()) { out.programadosPendientes++; continue; }
      const r = evaluar(a, doc, catalogo);
      if (r.puedePublicar && corregir) { a.estado = 'publicado'; a.publicadoEn = ahora.toISOString(); delete a.programadoPara; a.revision += 1; out.publicadosAhora.push(a.id); cambio = true; }
      else if (!r.puedePublicar) { out.avisos.push(`«${a.titulo}» no se publicó a su hora: ${r.errores[0]}`); if (corregir) { a.estado = 'revision'; a.avisos = r.errores.slice(0, 5); delete a.programadoPara; a.revision += 1; cambio = true; } }
    } else if (a.estado === 'publicado') {
      const r = evaluar(a, doc, catalogo);
      if (!r.puedePublicar) {
        out.devueltosARevision.push({ id: a.id, motivo: r.errores[0] });
        if (corregir) { a.estado = 'revision'; a.avisos = r.errores.slice(0, 5); a.revision += 1; a.actualizadoEn = ahora.toISOString(); cambio = true; }
      }
    }
  }
  if (cambio) guardarDocumento(doc);
  return out;
}
