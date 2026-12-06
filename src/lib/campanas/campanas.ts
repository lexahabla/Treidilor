/**
 * ==============================================================================
 * TREIDILOR — CAMPAÑAS Y BANNERS · MODELO, VALIDACIÓN, ESTADO Y GENERADOR
 * ==============================================================================
 * Una campaña es una composición (plantilla + textos + imagen + botón) que apunta a algo REAL del catálogo: un producto, una categoría, una guía
 * publicada o una ruta interna. Nada se copia: el destino y la imagen se resuelven al pintar. Archivo `campanas-banners.json` (escritura atómica con
 * .bak, versiones recuperables). Los banners se componen con HTML+CSS y las imágenes ya existentes del catálogo o propias del sitio: no se generan
 * imágenes con servicios de pago ni se usan imágenes de terceros nuevas.
 *
 * Reglas de contenido (bloquean el guardado como activa): sin descuentos, porcentajes, precios ni fechas límite inventados. Las menciones a
 * descuento solo se admiten en la plantilla «promoción» con un producto cuya bajada esté VERIFICADA; «hasta el…» exige fecha de fin real.
 * ==============================================================================
 */
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { getCategories } from '../categories';
import { leerDocumento, publicados } from '../editorial/articulos';
import { eur, fechaEs, imagenSegura, resolverCatalogo, type ProductoResuelto } from '../editorial/resolver';
import { urlArticulo } from '../editorial/seo';

export const ARCHIVO_CAMPANAS = 'campanas-banners.json';
export const PLANTILLAS = ['producto', 'categoria', 'seleccion', 'estacional', 'novedad', 'promocion'] as const;
export type Plantilla = (typeof PLANTILLAS)[number];
export const UBICACIONES = ['portada-principal', 'portada-secundaria'] as const;
export type Ubicacion = (typeof UBICACIONES)[number];
export const ESTADOS_CAMPANA = ['borrador', 'activa', 'pausada', 'archivada'] as const;
export type EstadoCampana = (typeof ESTADOS_CAMPANA)[number];
export const FONDOS = ['oscuro', 'ambar', 'azul', 'verde'] as const;
export type Fondo = (typeof FONDOS)[number];
const MAX_VERSIONES = 20;

export interface Destino { tipo: 'producto' | 'categoria' | 'guia' | 'ruta'; id: string }
export interface ContenidoCampana {
  nombre: string; plantilla: Plantilla; ubicacion: Ubicacion;
  titular: string; subtitulo: string; boton: { texto: string; destino: Destino };
  imagen: { origen: 'producto' | 'propia' | 'ninguna'; productoId?: string; url?: string; alt?: string };
  fondo: Fondo;
  escritorio: { alineacion: 'izquierda' | 'centro'; imagen: 'derecha' | 'izquierda' | 'oculta' };
  movil: { alineacion: 'izquierda' | 'centro'; imagen: 'arriba' | 'oculta' };
  inicio?: string; fin?: string;
  productos: string[]; categoriaId?: string;
}
export interface VersionCampana { n: number; guardadaEn: string; autor: string; estado: EstadoCampana; contenido: ContenidoCampana }
export interface Campana extends ContenidoCampana { id: string; estado: EstadoCampana; creadaEn: string; actualizadaEn: string; revision: number; versiones: VersionCampana[] }
export interface DocumentoCampanas { schema: 1; campanas: Campana[] }

export class ErrorCampana extends Error { constructor(public codigo: string, mensaje: string, public estado = 400, public detalle?: unknown) { super(mensaje); } }

export const leerCampanas = (): DocumentoCampanas => { const d = leerJson<Partial<DocumentoCampanas>>(ARCHIVO_CAMPANAS, {}); return { schema: 1, campanas: Array.isArray(d.campanas) ? d.campanas : [] }; };
const guardarCampanas = (d: DocumentoCampanas) => escribirJson(ARCHIVO_CAMPANAS, d);
const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const en = <T extends string>(v: unknown, lista: readonly T[], def: T): T => ((lista as readonly string[]).includes(v as string) ? (v as T) : def);
const fechaIso = (v: unknown): string | undefined => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? new Date(t).toISOString() : undefined; };
const id = () => `cmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function normalizarCampana(raw: unknown): ContenidoCampana {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const d = (o.boton?.destino ?? {}) as Record<string, any>;
  const origen = en(o.imagen?.origen, ['producto', 'propia', 'ninguna'] as const, 'producto');
  return {
    nombre: txt(o.nombre, 80), plantilla: en(o.plantilla, PLANTILLAS, 'producto'), ubicacion: en(o.ubicacion, UBICACIONES, 'portada-principal'),
    titular: txt(o.titular, 90), subtitulo: txt(o.subtitulo, 180),
    boton: { texto: txt(o.boton?.texto, 40), destino: { tipo: en(d.tipo, ['producto', 'categoria', 'guia', 'ruta'] as const, 'ruta'), id: txt(d.id, 200) } },
    imagen: { origen, ...(origen === 'producto' && txt(o.imagen?.productoId, 160) ? { productoId: txt(o.imagen.productoId, 160) } : {}), ...(origen === 'propia' ? { url: txt(o.imagen?.url, 300) } : {}), alt: txt(o.imagen?.alt, 160) },
    fondo: en(o.fondo, FONDOS, 'oscuro'),
    escritorio: { alineacion: en(o.escritorio?.alineacion, ['izquierda', 'centro'] as const, 'izquierda'), imagen: en(o.escritorio?.imagen, ['derecha', 'izquierda', 'oculta'] as const, 'derecha') },
    movil: { alineacion: en(o.movil?.alineacion, ['izquierda', 'centro'] as const, 'izquierda'), imagen: en(o.movil?.imagen, ['arriba', 'oculta'] as const, 'arriba') },
    ...(fechaIso(o.inicio) ? { inicio: fechaIso(o.inicio) } : {}), ...(fechaIso(o.fin) ? { fin: fechaIso(o.fin) } : {}),
    productos: (Array.isArray(o.productos) ? o.productos : []).filter((x: unknown): x is string => typeof x === 'string').slice(0, 8),
    ...(txt(o.categoriaId, 120) ? { categoriaId: txt(o.categoriaId, 120) } : {}),
  };
}

/* ───────── destino e imagen reales ───────── */
export interface DestinoResuelto { href: string; valido: boolean; motivo?: string }
export function resolverDestino(d: Destino, catalogo: Map<string, ProductoResuelto>): DestinoResuelto {
  if (d.tipo === 'producto') { const p = catalogo.get(d.id); return p?.vigente && p.ficha ? { href: p.ficha, valido: true } : { href: '', valido: false, motivo: 'El producto de destino ya no está en el catálogo.' }; }
  if (d.tipo === 'categoria') {
    let existe = false; try { existe = getCategories().some((c) => c.id === d.id); } catch { /* sin categorías */ }
    const n = [...catalogo.values()].filter((p) => p.vigente && (p.categoriaId === d.id || p.subcategoriaId === d.id)).length;
    return existe && n > 0 ? { href: `/catalogo?category=${encodeURIComponent(d.id)}`, valido: true } : { href: '', valido: false, motivo: 'La categoría de destino no existe o no tiene productos.' };
  }
  if (d.tipo === 'guia') { const g = publicados(leerDocumento()).find((x) => x.slug === d.id); return g ? { href: urlArticulo(g.slug), valido: true } : { href: '', valido: false, motivo: 'La guía de destino no está publicada.' }; }
  return /^\/[a-z0-9\-_/]*(\?[a-z0-9=&%_\-]*)?$/i.test(d.id) && !d.id.startsWith('//') && !d.id.startsWith('/upayp1b4') && !d.id.startsWith('/api') ? { href: d.id, valido: true } : { href: '', valido: false, motivo: 'La ruta interna no es válida.' };
}
export function resolverImagen(c: ContenidoCampana, catalogo: Map<string, ProductoResuelto>): string | null {
  if (c.imagen.origen === 'ninguna') return null;
  if (c.imagen.origen === 'propia') { const u = c.imagen.url ?? ''; return u.startsWith('/') && !u.startsWith('//') && !/[\s"'<>]/.test(u) ? u : null; }
  const p = c.imagen.productoId ? catalogo.get(c.imagen.productoId) : undefined; return p?.vigente ? imagenSegura(p.imagen) : null;
}

/* ───────── controles ───────── */
const CLAIMS = /\d+\s*%|descuento|rebaja|\boferta|€|\beuros?\b|ahorra|gratis|[uú]ltimas?\s+unidades|solo\s+hoy|s[oó]lo\s+hoy|mejor\s+opci[oó]n\s+comparada|garantizad/i;
const CON_FECHA = /\bhasta\s+el\b|\btermina\b|\bsolo\s+hasta\b|\bs[oó]lo\s+hasta\b|\b[uú]ltimo\s+d[ií]a\b|\bpor\s+tiempo\s+limitado\b/i;
export interface ControlesCampana { errores: string[]; avisos: string[]; puedeActivar: boolean }

export function evaluarCampana(c: ContenidoCampana, catalogo: Map<string, ProductoResuelto>, ahora = new Date()): ControlesCampana {
  const errores: string[] = []; const avisos: string[] = [];
  if (c.nombre.length < 3) errores.push('Falta el nombre interno de la campaña.');
  if (c.titular.length < 8) errores.push('El titular es demasiado corto (mínimo 8 caracteres).');
  if (c.titular.length > 70) avisos.push('El titular supera 70 caracteres: en móvil puede ocupar demasiadas líneas.');
  if (c.boton.texto.length < 3) errores.push('El botón necesita un texto.');
  const dest = resolverDestino(c.boton.destino, catalogo); if (!dest.valido) errores.push(dest.motivo ?? 'El destino no es válido.');
  if (c.imagen.origen !== 'ninguna') { if (!resolverImagen(c, catalogo)) errores.push(c.imagen.origen === 'propia' ? 'La imagen propia debe ser una ruta del sitio que empiece por «/».' : 'La imagen elegida ya no está disponible en el catálogo.'); else if (!(c.imagen.alt ?? '').trim()) errores.push('La imagen necesita un texto alternativo.'); }
  if (c.imagen.origen === 'propia' && c.imagen.url && /^https?:/i.test(c.imagen.url)) errores.push('No se admiten imágenes de terceros: usa una imagen del catálogo o una propia del sitio.');
  let texto = `${c.titular} ${c.subtitulo} ${c.boton.texto}`.replace(/\s/g, ' ');
  // El único precio admitido es el comprobado del producto al que apunta la campaña (con su fecha en la ficha); cualquier otra cifra se rechaza.
  for (const pid of [c.boton.destino.tipo === 'producto' ? c.boton.destino.id : '', c.imagen.productoId ?? '']) { const pr = pid ? catalogo.get(pid) : undefined; if (pr?.precio != null) texto = texto.split(eur(pr.precio).replace(/\s/g, ' ')).join(' '); }
  if (CLAIMS.test(texto)) {
    const p = c.plantilla === 'promocion' && c.boton.destino.tipo === 'producto' ? catalogo.get(c.boton.destino.id) : undefined;
    if (!p?.descuentoVerificado) errores.push('El texto menciona descuentos, precios u ofertas: solo se admite en la plantilla «promoción» con un producto cuya bajada esté verificada.');
  }
  if (c.plantilla === 'promocion') { const p = c.boton.destino.tipo === 'producto' ? catalogo.get(c.boton.destino.id) : undefined; if (!p?.descuentoVerificado) errores.push('Una promoción necesita un producto de destino con descuento verificado.'); }
  if (CON_FECHA.test(texto) && !c.fin) errores.push('El texto habla de una fecha límite, pero la campaña no tiene fecha de fin.');
  if (c.inicio && c.fin && Date.parse(c.fin) <= Date.parse(c.inicio)) errores.push('La fecha de fin debe ser posterior a la de inicio.');
  if (c.fin && Date.parse(c.fin) <= ahora.getTime()) avisos.push('La fecha de fin ya pasó: la campaña no se mostrará.');
  return { errores, avisos, puedeActivar: errores.length === 0 };
}

export type EstadoEfectivo = EstadoCampana | 'programada' | 'caducada';
export function estadoEfectivo(c: Campana, ahora = new Date()): EstadoEfectivo {
  if (c.estado !== 'activa') return c.estado;
  if (c.fin && Date.parse(c.fin) <= ahora.getTime()) return 'caducada';
  if (c.inicio && Date.parse(c.inicio) > ahora.getTime()) return 'programada';
  return 'activa';
}

/* ───────── gestión ───────── */
const instantanea = (c: Campana): ContenidoCampana => { const { nombre, plantilla, ubicacion, titular, subtitulo, boton, imagen, fondo, escritorio, movil, inicio, fin, productos, categoriaId } = c; return JSON.parse(JSON.stringify({ nombre, plantilla, ubicacion, titular, subtitulo, boton, imagen, fondo, escritorio, movil, inicio, fin, productos, categoriaId })); };
const anotar = (c: Campana, autor: string, t: string) => { c.versiones.push({ n: (c.versiones.at(-1)?.n ?? 0) + 1, guardadaEn: t, autor, estado: c.estado, contenido: instantanea(c) }); c.versiones = c.versiones.slice(-MAX_VERSIONES); };

export function guardarCampana(entrada: { id?: string; revision?: number; contenido: unknown }, autor: string, ahora = new Date()): Campana {
  const doc = leerCampanas(); const c = normalizarCampana(entrada.contenido); const t = ahora.toISOString();
  if (c.nombre.length < 3) throw new ErrorCampana('nombre_requerido', 'El nombre interno es obligatorio.');
  let x = entrada.id ? doc.campanas.find((k) => k.id === entrada.id) : undefined;
  if (entrada.id && !x) throw new ErrorCampana('no_existe', 'La campaña no existe.', 404);
  if (!x) { x = { ...c, id: id(), estado: 'borrador', creadaEn: t, actualizadaEn: t, revision: 1, versiones: [] }; anotar(x, autor, t); doc.campanas.push(x); }
  else {
    if (entrada.revision !== undefined && entrada.revision !== x.revision) throw new ErrorCampana('conflicto', 'Otra edición se guardó antes. Recarga la campaña.', 409);
    if (x.estado === 'archivada') throw new ErrorCampana('archivada', 'Una campaña archivada no se edita: restáurala antes.', 409);
    if (JSON.stringify(instantanea(x)) !== JSON.stringify(c)) {
      Object.assign(x, { inicio: undefined, fin: undefined, categoriaId: undefined }, c);
      // Editar una campaña activa la devuelve a borrador: el cambio vuelve a pasar los controles antes de verse.
      if (x.estado === 'activa') x.estado = 'borrador';
      x.revision += 1; x.actualizadaEn = t; anotar(x, autor, t);
    }
  }
  guardarCampanas(doc); return x;
}

export function cambiarEstadoCampana(idc: string, a: EstadoCampana, autor: string, ahora = new Date()): { campana: Campana; controles: ControlesCampana } {
  const doc = leerCampanas(); const x = doc.campanas.find((k) => k.id === idc);
  if (!x) throw new ErrorCampana('no_existe', 'La campaña no existe.', 404);
  const controles = evaluarCampana(x, resolverCatalogo(ahora), ahora);
  if (a === 'activa' && !controles.puedeActivar) throw new ErrorCampana('controles_no_superados', 'La campaña no supera los controles.', 422, controles);
  if (a === 'pausada' && x.estado !== 'activa') throw new ErrorCampana('transicion_no_permitida', 'Solo se pausa una campaña activa.', 409);
  if (x.estado === 'archivada' && a !== 'borrador') throw new ErrorCampana('transicion_no_permitida', 'Una campaña archivada solo vuelve a borrador.', 409);
  x.estado = a; x.revision += 1; x.actualizadaEn = ahora.toISOString(); anotar(x, autor, ahora.toISOString());
  guardarCampanas(doc); return { campana: x, controles };
}
export function restaurarCampana(idc: string, n: number, autor: string, ahora = new Date()): Campana {
  const doc = leerCampanas(); const x = doc.campanas.find((k) => k.id === idc); const v = x?.versiones.find((q) => q.n === n);
  if (!x || !v) throw new ErrorCampana('no_existe', 'La campaña o la versión no existe.', 404);
  Object.assign(x, { inicio: undefined, fin: undefined, categoriaId: undefined }, JSON.parse(JSON.stringify(v.contenido)));
  x.estado = 'borrador'; x.revision += 1; x.actualizadaEn = ahora.toISOString(); anotar(x, autor, ahora.toISOString());
  guardarCampanas(doc); return x;
}
export function eliminarCampana(idc: string): void {
  const doc = leerCampanas(); const x = doc.campanas.find((k) => k.id === idc);
  if (!x) throw new ErrorCampana('no_existe', 'La campaña no existe.', 404);
  if (x.estado !== 'borrador' && x.estado !== 'archivada') throw new ErrorCampana('no_eliminable', 'Solo se eliminan campañas en borrador o archivadas.', 409);
  doc.campanas = doc.campanas.filter((k) => k.id !== idc); guardarCampanas(doc);
}

/* ───────── lectura pública ───────── */
export interface CampanaPublica { id: string; plantilla: Plantilla; ubicacion: Ubicacion; titular: string; subtitulo: string; boton: string; href: string; imagen: string | null; alt: string; fondo: Fondo; escritorio: Campana['escritorio']; movil: Campana['movil']; fin: string | null }

/** Campañas visibles AHORA: activas, dentro de fechas, con destino e imagen válidos y que siguen superando los controles. Nunca lanza. */
export function campanasVisibles(ahora = new Date(), catalogo?: Map<string, ProductoResuelto>): CampanaPublica[] {
  try {
    const cat = catalogo ?? resolverCatalogo(ahora); const out: Array<CampanaPublica & { orden: number }> = [];
    for (const c of leerCampanas().campanas) {
      if (estadoEfectivo(c, ahora) !== 'activa') continue;
      if (!evaluarCampana(c, cat, ahora).puedeActivar) continue;
      const dest = resolverDestino(c.boton.destino, cat);
      out.push({ id: c.id, plantilla: c.plantilla, ubicacion: c.ubicacion, titular: c.titular, subtitulo: c.subtitulo, boton: c.boton.texto, href: dest.href, imagen: resolverImagen(c, cat), alt: c.imagen.alt ?? '', fondo: c.fondo, escritorio: c.escritorio, movil: c.movil, fin: c.fin ?? null, orden: Date.parse(c.actualizadaEn) });
    }
    out.sort((a, b) => b.orden - a.orden);
    const principal = out.filter((x) => x.ubicacion === 'portada-principal').slice(0, 1); const secundarias = out.filter((x) => x.ubicacion === 'portada-secundaria').slice(0, 3);
    return [...principal, ...secundarias].map(({ orden: _o, ...r }) => r);
  } catch { return []; }
}

/** Mantenimiento: las campañas activas cuya fecha de fin pasó o que dejaron de ser válidas se marcan (caducada → archivada con constancia / pausada). */
export function mantenerCampanas(ahora = new Date(), corregir = true): { caducadas: string[]; pausadasPorInvalidas: Array<{ id: string; motivo: string }>; activas: number } {
  const doc = leerCampanas(); const cat = resolverCatalogo(ahora); const out = { caducadas: [] as string[], pausadasPorInvalidas: [] as Array<{ id: string; motivo: string }>, activas: 0 }; let cambio = false;
  for (const c of doc.campanas) {
    if (c.estado !== 'activa') continue;
    const ef = estadoEfectivo(c, ahora);
    if (ef === 'caducada') { out.caducadas.push(c.id); if (corregir) { c.estado = 'archivada'; c.revision += 1; c.actualizadaEn = ahora.toISOString(); anotar(c, 'mantenimiento', ahora.toISOString()); cambio = true; } continue; }
    const r = evaluarCampana(c, cat, ahora);
    if (!r.puedeActivar) { out.pausadasPorInvalidas.push({ id: c.id, motivo: r.errores[0] }); if (corregir) { c.estado = 'pausada'; c.revision += 1; c.actualizadaEn = ahora.toISOString(); anotar(c, 'mantenimiento', ahora.toISOString()); cambio = true; } } else if (ef === 'activa') out.activas++;
  }
  if (cambio) guardarCampanas(doc); return out;
}

/* ───────── propuestas del generador (no guardan nada) ───────── */
export function proponerCampanas(ahora = new Date()): ContenidoCampana[] {
  const cat = resolverCatalogo(ahora); const base = (o: Partial<ContenidoCampana>): ContenidoCampana => normalizarCampana({ ubicacion: 'portada-principal', fondo: 'oscuro', ...o });
  const out: ContenidoCampana[] = [];
  const buenos = [...cat.values()].filter((p) => p.vigente && p.imagen && p.precio !== null && p.disponibilidad !== 'agotado');
  const porCat = new Map<string, ProductoResuelto[]>(); for (const p of buenos) if (p.categoriaId) porCat.set(p.categoriaId, [...(porCat.get(p.categoriaId) ?? []), p]);
  let nombres = new Map<string, string>(); try { nombres = new Map(getCategories().map((c) => [c.id, c.name])); } catch { /* sin nombres */ }
  for (const [cid, lista] of [...porCat].sort((a, b) => b[1].length - a[1].length)) {
    if (lista.length < 3 || !nombres.get(cid) || out.length >= 3) continue;
    const p = lista.sort((a, b) => (b.descuentoVerificado?.pct ?? 0) - (a.descuentoVerificado?.pct ?? 0) || a.titulo.localeCompare(b.titulo))[0];
    out.push(base({ nombre: `Categoría · ${nombres.get(cid)}`, plantilla: 'categoria', titular: `Descubre ${nombres.get(cid)}`, subtitulo: `${lista.length} productos con precio comprobado en varios comercios.`, boton: { texto: 'Ver la categoría', destino: { tipo: 'categoria', id: cid } }, imagen: { origen: 'producto', productoId: p.id, alt: p.titulo }, categoriaId: cid, productos: lista.slice(0, 4).map((x) => x.id) }));
  }
  const conPrecio = buenos.filter((p) => p.precioVerificadoEn).sort((a, b) => Date.parse(b.precioVerificadoEn!) - Date.parse(a.precioVerificadoEn!)).slice(0, 1);
  for (const p of conPrecio) out.push(base({ nombre: `Producto · ${p.titulo.slice(0, 40)}`, plantilla: 'producto', ubicacion: 'portada-secundaria', titular: p.titulo.slice(0, 70), subtitulo: `${p.comercio || p.red} · Precio comprobado el ${fechaEs(p.precioVerificadoEn)}: ${eur(p.precio!)}`, boton: { texto: 'Ver la ficha', destino: { tipo: 'producto', id: p.id } }, imagen: { origen: 'producto', productoId: p.id, alt: p.titulo }, productos: [p.id] }));
  for (const g of publicados(leerDocumento()).slice(0, 1)) { const p = g.secciones.flatMap((s) => s.productos ?? []).map((i) => cat.get(i)).find((x) => x?.vigente && x.imagen); out.push(base({ nombre: `Guía · ${g.titulo.slice(0, 40)}`, plantilla: 'seleccion', titular: g.titulo.slice(0, 70), subtitulo: g.resumen.slice(0, 170), boton: { texto: 'Leer la guía', destino: { tipo: 'guia', id: g.slug } }, imagen: p ? { origen: 'producto', productoId: p.id, alt: p.titulo } : { origen: 'ninguna' }, categoriaId: g.categoriaId })); }
  return out;
}

/** Vista previa de cualquier campaña (aunque no esté activa) con los mismos datos resueltos que la web pública. */
export function vistaPrevia(c: Campana | ContenidoCampana, ahora = new Date()): CampanaPublica & { controles: ControlesCampana } {
  const cat = resolverCatalogo(ahora); const dest = resolverDestino(c.boton.destino, cat);
  return { id: 'id' in c ? c.id : 'previa', plantilla: c.plantilla, ubicacion: c.ubicacion, titular: c.titular, subtitulo: c.subtitulo, boton: c.boton.texto, href: dest.href || '#', imagen: resolverImagen(c, cat), alt: c.imagen.alt ?? '', fondo: c.fondo, escritorio: c.escritorio, movil: c.movil, fin: c.fin ?? null, controles: evaluarCampana(c, cat, ahora) };
}
