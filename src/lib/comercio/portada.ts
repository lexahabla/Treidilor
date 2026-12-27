/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · PORTADA AUTÓNOMA
 * ==============================================================================
 * Compone una versión de la portada con el sistema de portada existente
 * (bloques, validación, resolución, versiones y activación). Reglas:
 *  - Los bloques de producto sólo llevan fichas ELEGIBLES: vigiladas, con el
 *    precio reverificado en las últimas 48 h, no retiradas y con afiliación.
 *  - Nada se borra: la versión anterior queda en `versions` y se puede reactivar.
 *  - El borrador del propietario no se toca. Si el propietario activa otra
 *    versión, el motor deja de publicar la suya.
 *  - Sin generador de imágenes: se usan las imágenes de los propios productos.
 *  - Textos fijos del código; ninguna afirmación de superioridad ni cifra inventada.
 * ==============================================================================
 */
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { getCategories } from '../categories';
import { activationRevision, appendLog, checkForActivation, planActivate } from '../homeLayout/activation';
import { readActivation, writeActivation } from '../homeLayout/activationStore';
import { findVersion, nextVersionNumber } from '../homeLayout/publish';
import { resolveBlocks } from '../homeLayout/resolve';
import { loadSources } from '../homeLayout/sources';
import { readHomeLayout, writeHomeLayout } from '../homeLayout/store';
import type { Block, LayoutDocument } from '../homeLayout/types';
import { isSafeImageUrl, validateDocument } from '../homeLayout/validate';
import { readProductsFromFile } from '../productStore';
import { hasAffiliateTracking } from '../purchaseUrl';
import { nodoPorId, RAICES_APROBADAS } from '../taxonomia/arbol';
import { idRealDeRaiz, resolverRaizComercial } from '../categoriasComerciales';
import type { Investigacion } from './investigacion';
import { leerVigilados } from './reverificacion';

export const ARCHIVO_PORTADA = 'comercio-portada.json';
export const MINIMO_ELEGIBLES = 6;
/** Un carrusel de categoría con menos productos deja media fila en blanco: no se compone. */
export const MINIMO_CARRUSEL_CATEGORIA = 3;
const nombreDeCategoria = (id: string): string => getCategories().find((c) => c.id === id)?.name ?? nodoPorId(resolverRaizComercial(id) ?? id)?.nombre ?? id;
const HORAS_VIGENCIA = 48;

export interface EstadoPortada { versionPendiente?: number | null; ultimaVersion: number | null; versionPrevia: number | null; firma: string | null; publicadaEn: string | null; mensaje: string; propuesta: { tema: string; titular: string; categorias: string[]; destacados: string[] } | null }
export const leerEstadoPortada = (): EstadoPortada => ({ ultimaVersion: null, versionPrevia: null, firma: null, publicadaEn: null, mensaje: 'Sin ejecutar.', propuesta: null, ...leerJson<Partial<EstadoPortada>>(ARCHIVO_PORTADA, {}) });

type Any = Record<string, any>;

/** Fichas publicadas que el motor marcó «a reevaluar»: no se destacan. */
export function productosARevisar(): Set<string> {
  const items = leerJson<{ items?: Record<string, { productId?: string; revision?: { estado?: string } }> }>('comercio-productos.json', {}).items ?? {};
  return new Set(Object.values(items).filter((r) => r.productId && r.revision?.estado === 'reevaluar').map((r) => String(r.productId)));
}

export function productosElegibles(ahora = new Date()): Any[] {
  const aRevisar = productosARevisar();
  const porId = new Map((readProductsFromFile() as Any[]).map((p) => [p.id, p]));
  return Object.values(leerVigilados())
    .filter((v) => !v.retirado && !aRevisar.has(v.productId) && v.verificadoEn && ahora.getTime() - Date.parse(v.verificadoEn) <= HORAS_VIGENCIA * 3_600_000)
    .map((v) => porId.get(v.productId))
    .filter((p): p is Any => Boolean(p && !p.retirado && !p.ofertaEnDuda && typeof p.price === 'number' && p.price > 0 && p.category_id && hasAffiliateTracking(String(p.affiliateUrl ?? '')) && isSafeImageUrl(String(p.image ?? ''))));
}

export function temporada(ahora: Date): { tema: string; titular: string; rotulo: string; campana?: { titular: string; cifra: string; rotulo: string } } {
  const mes = ahora.getUTCMonth() + 1, dia = ahora.getUTCDate();
  if (mes === 12 && dia <= 24) return { tema: 'navidad', titular: 'Ideas útiles para estas fiestas', rotulo: 'Diciembre', campana: { titular: 'Navidad: compara antes de comprar', cifra: '25·12', rotulo: 'Fechas señaladas' } };
  if (mes === 1) return { tema: 'enero', titular: 'Empieza el año con compras bien miradas', rotulo: 'Enero' };
  if (mes >= 6 && mes <= 8) return { tema: 'verano', titular: 'Para el verano: casa, ruta y aire libre', rotulo: 'Verano' };
  if (mes === 9) return { tema: 'vuelta', titular: 'Vuelta a la rutina con datos', rotulo: 'Septiembre' };
  return { tema: 'general', titular: 'Compra con datos, no con prisas', rotulo: 'Selección del momento' };
}

/** Categorías con fichas, ordenadas por interés observado (clics propios y menciones en la investigación). */
export function categoriasPorInteres(inv: Investigacion, clics: Record<string, { salidas: number }>): string[] {
  const categorias = getCategories();
  // Raíces aprobadas con fichas, contando el id anterior de electrónica; se devuelve el id REAL de la categoría (el de categories.json).
  const conFichas = new Set((readProductsFromFile() as Any[]).filter((p) => !p.retirado).map((p) => resolverRaizComercial(String(p.category_id ?? ''))).filter(Boolean));
  const interes = (raiz: string, id: string) => (clics[id]?.salidas ?? clics[raiz]?.salidas ?? 0) * 10 + (inv.consultas[`demanda|${raiz}`]?.fuentes.length ?? 0) + (inv.consultas[`tendencia|${raiz}`]?.fuentes.length ?? 0);
  return RAICES_APROBADAS.filter((raiz) => conFichas.has(raiz)).map((raiz) => ({ raiz, id: idRealDeRaiz(raiz, categorias) })).filter((x): x is { raiz: string; id: string } => Boolean(x.id)).sort((a, b) => interes(b.raiz, b.id) - interes(a.raiz, a.id)).map((x) => x.id);
}

const fechaES = (d: Date) => new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Madrid' }).format(d);
const base = (id: string, parcial: Partial<Block>): Block => ({ id, modality: 'manual', format: 'carrusel', width: 12, title: id, card: 'producto', config: {}, refs: [], visible: true, ...parcial } as Block);

export function disenar(elegibles: Any[], categorias: string[], ahora: Date, anterior: Block[]): { bloques: Block[]; firma: string; propuesta: NonNullable<EstadoPortada['propuesta']> } {
  const t = temporada(ahora);
  const orden = new Map(categorias.map((c, i) => [c, i]));
  const destacados = [...elegibles].sort((a, b) => (orden.get(a.category_id) ?? 99) - (orden.get(b.category_id) ?? 99) || a.price - b.price);
  // Un producto por categoría y vuelta, para que ninguna acapare la primera fila.
  const grupos = new Map<string, Any[]>();
  for (const p of destacados) (grupos.get(p.category_id) ?? grupos.set(p.category_id, []).get(p.category_id)!).push(p);
  const mezcla: Any[] = [];
  for (let i = 0; mezcla.length < destacados.length; i++) for (const g of grupos.values()) if (g[i]) mezcla.push(g[i]);
  const ref = (p: Any) => ({ kind: 'product' as const, id: String(p.id) });
  const principal = mezcla[0];
  const bloques: Block[] = [
    base('motor-hero', { modality: 'editorial', format: 'banner', width: t.campana ? 8 : 12, title: 'Portada · presentación', card: 'promocion',
      config: { variant: 'hero', eyebrow: t.rotulo, headline: t.titular, text: `Selección con el precio comprobado el ${fechaES(ahora)}. El precio final lo confirma la tienda.`, buttonLabel: 'Ver categorías', link: { type: 'path', target: '/categorias' }, imageUrl: principal.image, ...(mezcla[1] ? { imageUrl2: mezcla[1].image } : {}) } }),
    ...(t.campana ? [base('motor-campana', { modality: 'editorial', format: 'banner', width: 4, title: 'Portada · campaña', card: 'promocion', config: { variant: 'campaign', eyebrow: t.campana.rotulo, kicker: t.campana.cifra, headline: t.campana.titular, buttonLabel: 'Ver el catálogo', link: { type: 'path', target: '/catalogo' } } })] : []),
    base('motor-destacados', { title: 'Precio recién comprobado', refs: mezcla.slice(0, 12).map(ref), subtitle: `Comprobado el ${fechaES(ahora)}` }),
    base('motor-categorias', { title: 'Compra por categoría', card: 'categoria', refs: categorias.map((id) => ({ kind: 'category' as const, id })), link: { type: 'path', target: '/categorias' } }),
    ...categorias.filter((c) => (grupos.get(c)?.length ?? 0) >= MINIMO_CARRUSEL_CATEGORIA).slice(0, 3).map((c) => base(`motor-cat-${c}`.slice(0, 60), { title: nombreDeCategoria(c), refs: grupos.get(c)!.slice(0, 10).map(ref), link: { type: 'category', target: c } })),
    ...anterior.filter((b) => b.modality === 'editorial' && (b.config as Any).variant === 'trust').slice(0, 1),
  ];
  const firma = JSON.stringify([t.tema, t.titular, bloques.map((b) => [b.id, b.refs.map((r) => r.id)])]);
  return { bloques, firma, propuesta: { tema: t.tema, titular: t.titular, categorias, destacados: mezcla.slice(0, 12).map((p) => p.id) } };
}

const anotar = (e: EstadoPortada, mensaje: string): EstadoPortada => { const n = { ...e, mensaje }; escribirJson(ARCHIVO_PORTADA, n); return n; };

export function actualizarPortada(inv: Investigacion, clics: Record<string, { salidas: number }>, opts: { publicar: boolean; ahora?: Date }): EstadoPortada {
  const ahora = opts.ahora ?? new Date();
  const estado = leerEstadoPortada();
  const elegibles = productosElegibles(ahora);
  if (elegibles.length < MINIMO_ELEGIBLES) return anotar(estado, `Sin cambios: ${elegibles.length} producto(s) con precio reverificado (mínimo ${MINIMO_ELEGIBLES}).`);
  const layout = readHomeLayout();
  const act = readActivation();
  if (layout.status !== 'ok') return anotar(estado, `Sin cambios: el archivo de portada está en estado «${layout.status}».`);
  if (estado.ultimaVersion && act.doc.pinnedVersion !== estado.ultimaVersion && act.doc.pinnedVersion !== estado.versionPendiente) return anotar(estado, `Sin cambios: el propietario tiene fijada la versión ${act.doc.pinnedVersion}.`);
  const anterior = (act.doc.pinnedVersion ? findVersion(layout.doc, act.doc.pinnedVersion)?.blocks : layout.doc.published?.blocks) ?? [];
  const d = disenar(elegibles, categoriasPorInteres(inv, clics), ahora, anterior);
  if (d.firma === estado.firma) return anotar({ ...estado, propuesta: d.propuesta }, 'Sin cambios: el diseño es el mismo que el publicado.');
  const sources = loadSources();
  const check = (blocks: readonly Block[]) => checkForActivation(blocks, resolveBlocks([...blocks], sources, { runAutomatic: true }).blocks);
  const revision = check(d.bloques);
  if (revision.blocking.length) return anotar({ ...estado, propuesta: d.propuesta }, `Sin cambios: el diseño no supera la validación (${revision.blocking.map((b) => b.code).slice(0, 3).join(', ')}).`);
  if (!opts.publicar) return anotar({ ...estado, propuesta: d.propuesta }, 'Propuesta lista (simulación): no se ha publicado.');
  const version = nextVersionNumber(layout.doc);
  const doc: LayoutDocument = { ...layout.doc, published: { version, publishedAt: ahora.toISOString(), blocks: d.bloques }, versions: layout.doc.published ? [layout.doc.published, ...layout.doc.versions] : layout.doc.versions, lastVersion: version };
  const valido = validateDocument(doc);
  if (!valido.ok) return anotar(estado, `Sin cambios: documento no válido (${valido.errors.slice(0, 2).join('; ')}).`);
  const plan = planActivate({ status: 'ok', doc }, act, { action: 'activate', version, baseRevision: activationRevision(act.doc), confirm: true }, check, ahora, 'motor-comercial');
  if (!plan.ok) return anotar(estado, `Sin cambios: ${plan.errors[0]}`);
  escribirJson(ARCHIVO_PORTADA, { ...estado, versionPendiente: version, versionPrevia: estado.ultimaVersion ? estado.versionPrevia : act.doc.pinnedVersion });
  const w1 = writeHomeLayout(plan.layout);
  if (!w1.ok) return anotar(estado, `No se pudo guardar la portada (${w1.reason}).`);
  const w2 = writeActivation(plan.doc);
  if (!w2.ok) return anotar(estado, 'La versión se guardó pero no se pudo activar.');
  const nuevo: EstadoPortada = { versionPendiente: null, ultimaVersion: version, versionPrevia: leerEstadoPortada().versionPrevia, firma: d.firma, publicadaEn: ahora.toISOString(), mensaje: `Portada publicada: versión ${version} con ${d.propuesta.destacados.length} destacados.`, propuesta: d.propuesta };
  escribirJson(ARCHIVO_PORTADA, nuevo);
  return nuevo;
}

/** Vuelve a activar la versión que había antes de la primera portada del motor. */
export function restaurarPortada(actor: string, ahora = new Date()): { ok: boolean; mensaje: string } {
  const estado = leerEstadoPortada();
  const layout = readHomeLayout();
  const act = readActivation();
  if (!estado.versionPrevia || layout.status !== 'ok' || !findVersion(layout.doc, estado.versionPrevia)) return { ok: false, mensaje: 'No hay una versión anterior que recuperar.' };
  const w = writeActivation(appendLog({ ...act.doc, active: true, pinnedVersion: estado.versionPrevia, updatedAt: ahora.toISOString() }, { at: ahora.toISOString(), by: actor, action: 'activate', version: estado.versionPrevia, result: 'ok' }));
  if (!w.ok) return { ok: false, mensaje: 'No se pudo reactivar la versión anterior.' };
  anotar(estado, `Recuperada la versión ${estado.versionPrevia} por ${actor}.`);
  return { ok: true, mensaje: `Portada anterior recuperada (versión ${estado.versionPrevia}). El motor no la sustituirá.` };
}
