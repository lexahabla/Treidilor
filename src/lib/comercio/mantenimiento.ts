/**
 * ==============================================================================
 * TREIDILOR — MANTENIMIENTO DIARIO DEL CATÁLOGO Y DE LOS CONTENIDOS
 * ==============================================================================
 * Una pasada al día, DESPUÉS del descubrimiento (03:00) y del ciclo comercial (04:00), dentro del programador
 * existente (nada de temporizadores nuevos). No compite con AUTO: no hace llamadas a proveedores ni gasta
 * presupuesto, y se aparta si hay un ciclo vivo o un despliegue en curso.
 *
 * Cada hallazgo se clasifica: `detectado` (sólo informe), `correccion_segura` (corregido, reversible y registrado),
 * `investigar` (hay que completar datos o cobertura) o `humano` (decide una persona). No se borra nada: lo corregido
 * conserva copia y el registro dice qué se hizo.
 *
 *   1 salud del catálogo · 2 cobertura por categoría y subcategoría · 3 portada · 4 historias ·
 *   5 precios y disponibilidad (alta en la vigilancia diaria) · 6 actividad comercial · 7 consumo
 *
 * Cada ejecución tiene identificador (`mant-AAAAMMDD`) y queda en `comercio-mantenimiento.json`. Una ejecución termina
 * cuando acaba sus tareas; un fallo en una tarea no detiene las demás ni se reintenta en bucle.
 * ==============================================================================
 */
import fs from 'node:fs';
import { analizarDuplicados } from '../abastecimiento/duplicados';
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { mantenerEditorial } from '../editorial/articulos';
import { proponerTemas } from '../editorial/temas';
import { mantenerCampanas } from '../campanas/campanas';
import { hayRelevo } from '../abastecimiento/relevo';
import { hayTrabajoVivo, iniciarTrabajo } from '../abastecimiento/actividad';
import { cargarPolitica } from '../abastecimiento/politica';
import { descubrimientoGlobalActivo } from '../abastecimiento/descubrimiento';
import { conOrigen, consumoApiDelDia, leerEstado, restanteParaOrigen } from '../abastecimiento/estado';
import { categoriasDeProducto, categoriasVisibles, idEnArbol, idEnCatalogo, MINIMO_SUBCATEGORIA_VISIBLE, resolverRaizComercial } from '../categoriasComerciales';
import { getCatalogProducts, getCatalogProductsInterno } from '../catalog';
import { getCategories, writeCategories } from '../categories';
import { readHomeLayout } from '../homeLayout/store';
import { buildInitialStories } from '../homeLayout/initialStories';
import { localImageExists } from '../homeLayout/public';
import { loadSources } from '../homeLayout/sources';
import { blockingErrors, checkStories, type Story } from '../homeLayout/stories';
import { readStories, writeStories } from '../homeLayout/storiesStore';
import { dataFile } from '../paths';
import { readProductsFromFile, writeProductsToFile } from '../productStore';
import { readLockedFields } from '../reimportMerge';
import { aplicarPlanTaxonomia } from '../abastecimiento/taxonomiaDinamica';
import { iconoRaizAprobada, raizPropiaDeCategoria } from '../categoriasComerciales';
import { buildPurchaseUrl, hasAffiliateTracking } from '../purchaseUrl';
import { clasificarProducto } from '../taxonomia/clasificar';
import { nodoPorId, RAICES_APROBADAS } from '../taxonomia/arbol';
import { leerInvestigacion } from './investigacion';
import { leerEstadoMotor, leerProductosComerciales, rendimientoPorRaiz, reevaluarPublicados } from './motor';
import { actualizarPortada, leerEstadoPortada, productosARevisar } from './portada';
import { filasEnCopia } from './feeds';
import { leerFuentes, motivoDesactivada } from './fuentes';
import { INCIDENCIAS } from './incidencias';
import { leerVigilados, vigilar } from './reverificacion';

export const ARCHIVO_MANTENIMIENTO = 'comercio-mantenimiento.json';
export const ARCHIVO_HISTORIAL_HISTORIAS = 'comercio-historias-historial.json';
/** Hora UTC a partir de la cual se ejecuta (tras descubrimiento 03:00 y ciclo comercial 04:00). */
export const HORA_MANTENIMIENTO_UTC = 5;
export const MINIMO_SUBCATEGORIA = MINIMO_SUBCATEGORIA_VISIBLE;
export const MINIMO_RAIZ = 6;
export const ALTAS_DIARIAS_VIGILANCIA = 25;
/** Con muchas pendientes, un tercio al día (darlas de alta no consulta nada): ninguna ficha publicada espera más de unos días a que la vigilen. */
const altasDeHoy = (pendientes: number): number => Math.max(ALTAS_DIARIAS_VIGILANCIA, Math.ceil(pendientes / 3));
const MAX_EJECUCIONES = 60;
const MAX_HALLAZGOS = 40;
const MAX_INTENTOS_DIA = 3;
const DIA_MS = 86_400_000;

type Any = Record<string, any>;
export type ClaseHallazgo = 'detectado' | 'correccion_segura' | 'investigar' | 'humano';
export interface Hallazgo { tipo: string; clase: ClaseHallazgo; objeto?: string; detalle: string; corregido?: boolean }
export interface Tarea { id: string; nombre: string; estado: 'ok' | 'error' | 'omitida'; resumen: string; datos: Record<string, unknown>; hallazgos: Hallazgo[] }
export interface EjecucionMantenimiento {
  clave: string; empezada: string; terminada: string | null; actor: string;
  estado: 'en_curso' | 'completa' | 'parcial' | 'interrumpida' | 'omitida';
  motivo?: string;
  tareas: Tarea[];
  totales: Record<ClaseHallazgo, number>;
}
export interface ContextoMantenimiento { ahora?: Date; actor?: string; /** false = informa sin corregir nada. */ corregir?: boolean }

export const leerEjecucionesMantenimiento = (): EjecucionMantenimiento[] => leerJson<{ ejecuciones?: EjecucionMantenimiento[] }>(ARCHIVO_MANTENIMIENTO, {}).ejecuciones ?? [];
export const claveMantenimiento = (ahora: Date) => `mant-${ahora.toISOString().slice(0, 10).replace(/-/g, '')}`;

function guardar(e: EjecucionMantenimiento): void {
  const otras = leerEjecucionesMantenimiento().filter((x) => !(x.clave === e.clave && x.empezada === e.empezada));
  escribirJson(ARCHIVO_MANTENIMIENTO, { actualizadoEn: new Date().toISOString(), ejecuciones: [...otras, e].slice(-MAX_EJECUCIONES) });
}

/** Raíz aprobada de una ficha, con el mismo criterio que la navegación pública (categoría, subcategoría y nombre). */
const raicesDe = (p: Any): string[] => [...new Set(categoriasDeProducto(p).map((c) => resolverRaizComercial(c)).filter((x): x is string => Boolean(x)))];
/** Enlace tal y como sale hacia la tienda (añade la etiqueta de Amazon y la campaña de eBay si están configuradas). */
const enlaceDeSalida = (p: Any): string => { try { return buildPurchaseUrl(p as never); } catch { return String(p.affiliateUrl ?? ''); } };
const tarea = (id: string, nombre: string): Tarea => ({ id, nombre, estado: 'ok', resumen: '', datos: {}, hallazgos: [] });
const hallar = (t: Tarea, h: Hallazgo) => { if (t.hallazgos.length < MAX_HALLAZGOS) t.hallazgos.push(h); };
const fechaDe = (p: Any): number => {
  const c = [p.lastPriceSync, p.extra?.refresh?.lastVerifiedAt, p.extra?.priceReading?.capturedAt, p.capturedAt].map((v) => Date.parse(String(v ?? ''))).filter(Number.isFinite);
  return c.length ? Math.max(...c) : NaN;
};

/* ───────────── 1 · salud del catálogo ───────────── */

function saludCatalogo(ahora: Date, diasCaducado: number): Tarea {
  const t = tarea('salud_catalogo', 'Salud del catálogo');
  const todos = readProductsFromFile() as Any[];
  const P = todos.filter((p) => !p.retirado);
  const c = { total: todos.length, retirados: todos.length - P.length, sinImagen: 0, descripcionCorta: 0, sinEspecificaciones: 0, sinSubcategoria: 0, enlaceSinAfiliacion: 0, enlaceNoActivo: 0, precioCaducado: 0, precioNuncaVerificado: 0, existenciasDesconocidas: 0, agotados: 0, clasificacionDudosa: 0 };
  for (const p of P) {
    if (!p.image) { c.sinImagen++; hallar(t, { tipo: 'sin_imagen', clase: 'investigar', objeto: p.id, detalle: 'La ficha no tiene imagen principal.' }); }
    if (String(p.description ?? '').trim().length < 40) c.descripcionCorta++;
    if (!p.specs || !Object.keys(p.specs).length) c.sinEspecificaciones++;
    if (!p.subcategory_id) c.sinSubcategoria++;
    if (!hasAffiliateTracking(enlaceDeSalida(p))) { c.enlaceSinAfiliacion++; hallar(t, { tipo: 'enlace_sin_afiliacion', clase: 'humano', objeto: p.id, detalle: `El enlace con el que se sale hacia la tienda (${p.network ?? 'sin red'}) no lleva un seguimiento de afiliado reconocible.` }); }
    if (p.link_status && p.link_status !== 'active') { c.enlaceNoActivo++; hallar(t, { tipo: 'enlace_no_activo', clase: 'detectado', objeto: p.id, detalle: `Estado del enlace en la ficha: ${p.link_status}.` }); }
    const f = fechaDe(p);
    if (!Number.isFinite(f)) c.precioNuncaVerificado++; else if (ahora.getTime() - f > diasCaducado * DIA_MS) c.precioCaducado++;
    if (p.inStock === undefined) c.existenciasDesconocidas++; else if (p.inStock === false) { c.agotados++; hallar(t, { tipo: 'agotado', clase: 'detectado', objeto: p.id, detalle: 'La ficha figura sin existencias.' }); }
    try {
      const raices = raicesDe(p);
      const r = clasificarProducto({ titulo: String(p.title ?? '') });
      if (raices.length && r.confianza === 'segura' && r.categoriaId && !raices.includes(r.categoriaId)) { c.clasificacionDudosa++; hallar(t, { tipo: 'clasificacion_dudosa', clase: 'humano', objeto: p.id, detalle: `Está en «${raices.join(', ')}» y el clasificador propone «${r.categoriaId}».` }); }
    } catch { /* un título ilegible no detiene la revisión */ }
  }
  const dup = analizarDuplicados(P as never);
  for (const g of dup.grupos.slice(0, 10)) hallar(t, { tipo: 'posible_duplicado', clase: 'humano', objeto: g.ids.join(', '), detalle: `Clase ${g.clase}: ${g.justificacion.slice(0, 2).join('; ')}` });
  t.datos = { ...c, gruposDuplicados: dup.grupos.length, duplicadosPorClase: dup.resumen };
  if (c.sinSubcategoria) hallar(t, { tipo: 'sin_subcategoria', clase: 'investigar', detalle: `${c.sinSubcategoria} ficha(s) sin subcategoría.` });
  if (c.descripcionCorta) hallar(t, { tipo: 'descripcion_corta', clase: 'investigar', detalle: `${c.descripcionCorta} ficha(s) con descripción de menos de 40 caracteres.` });
  if (c.sinEspecificaciones) hallar(t, { tipo: 'sin_especificaciones', clase: 'investigar', detalle: `${c.sinEspecificaciones} ficha(s) sin especificaciones.` });
  t.resumen = `${P.length} fichas activas: ${c.sinImagen} sin imagen, ${c.descripcionCorta} con descripción corta, ${c.sinEspecificaciones} sin especificaciones, ${c.enlaceSinAfiliacion} con enlace sin afiliación, ${dup.grupos.length} grupo(s) de posibles duplicados.`;
  return t;
}

/* ───────────── 1b · editorial y campañas (mismo programador; sin llamadas externas) ───────────── */

function editorialYCampanas(ahora: Date, corregir: boolean): Tarea {
  const t = tarea('editorial_campanas', 'Guías, comparativas y campañas');
  const ed = mantenerEditorial(ahora, corregir);
  const cm = mantenerCampanas(ahora, corregir);
  // Propone temas (solo propuestas: nada se redacta ni se publica solo). Con corregir=false no guarda.
  const temas = proponerTemas(ahora, corregir);
  for (const x of ed.devueltosARevision) hallar(t, { tipo: 'articulo_a_revision', clase: 'humano', objeto: x.id, detalle: `Un artículo publicado ya no supera los controles (${x.motivo}); ${corregir ? 'pasa a revisión y deja de mostrarse' : 'se informaría y pasaría a revisión'}.`, corregido: corregir });
  for (const a of ed.avisos) hallar(t, { tipo: 'articulo_programado_no_publicado', clase: 'humano', detalle: a });
  for (const id of cm.caducadas) hallar(t, { tipo: 'campana_caducada', clase: 'correccion_segura', objeto: id, detalle: 'La fecha de fin pasó: la campaña deja de mostrarse y se archiva.', corregido: corregir });
  for (const x of cm.pausadasPorInvalidas) hallar(t, { tipo: 'campana_invalida', clase: 'humano', objeto: x.id, detalle: `La campaña activa ya no es válida (${x.motivo}); ${corregir ? 'se pausa' : 'se pausaría'}.`, corregido: corregir });
  if (temas.nuevas.length) hallar(t, { tipo: 'temas_propuestos', clase: 'investigar', detalle: `${temas.nuevas.length} tema(s) editorial(es) propuesto(s) para revisar en el panel.` });
  t.datos = { articulosPublicadosAhora: ed.publicadosAhora.length, articulosDevueltosARevision: ed.devueltosARevision.length, programadosPendientes: ed.programadosPendientes, campanasActivas: cm.activas, campanasCaducadas: cm.caducadas.length, campanasPausadas: cm.pausadasPorInvalidas.length, temasPropuestos: temas.nuevas.length, temasPendientes: temas.pendientes };
  t.resumen = `Editorial: ${ed.publicadosAhora.length} publicado(s) por programación, ${ed.devueltosARevision.length} a revisión. Campañas: ${cm.activas} activa(s), ${cm.caducadas.length} caducada(s). ${temas.nuevas.length} tema(s) propuesto(s).`;
  return t;
}

/* ───────────── 2 · cobertura por categoría y subcategoría ───────────── */

function cobertura(): Tarea {
  const t = tarea('cobertura', 'Cobertura por categoría y subcategoría');
  const P = (readProductsFromFile() as Any[]).filter((p) => !p.retirado);
  const categorias = getCategories();
  const visibles = new Set(categoriasVisibles(categorias, P).map((x) => x.id));
  const porRaiz: Record<string, number> = Object.fromEntries(RAICES_APROBADAS.map((r) => [r, 0]));
  const porSub = new Map<string, number>();
  for (const p of P) {
    for (const raiz of raicesDe(p)) porRaiz[raiz] += 1;
    if (p.subcategory_id) porSub.set(String(p.subcategory_id), (porSub.get(String(p.subcategory_id)) ?? 0) + 1);
  }
  const subs = categorias.filter((c) => c.parentId);
  const conFichas = subs.filter((c) => (porSub.get(c.id) ?? 0) > 0);
  const debiles = conFichas.filter((c) => (porSub.get(c.id) ?? 0) < MINIMO_SUBCATEGORIA);
  const vacias = subs.filter((c) => !(porSub.get(c.id) ?? 0));
  // Una subcategoría vacía NUNCA debe verse; una con fichas se ve (decisión vigente), pero la débil queda anotada como candidata.
  const vacíasVisibles = vacias.filter((c) => visibles.has(c.id));
  for (const [raiz, n] of Object.entries(porRaiz)) if (n < MINIMO_RAIZ) hallar(t, { tipo: 'raiz_con_cobertura_insuficiente', clase: 'investigar', objeto: raiz, detalle: `${n} ficha(s); objetivo mínimo ${MINIMO_RAIZ}. El descubrimiento diario prioriza los huecos.` });
  for (const c of debiles.slice(0, 15)) hallar(t, { tipo: 'subcategoria_debil', clase: 'detectado', objeto: c.id, detalle: `${porSub.get(c.id)} ficha(s): candidata interna, oculta al público hasta llegar a ${MINIMO_SUBCATEGORIA}.` });
  for (const c of vacíasVisibles.slice(0, 15)) hallar(t, { tipo: 'subcategoria_vacia_visible', clase: 'humano', objeto: c.id, detalle: 'Está vacía y aparece en la navegación.' });
  const ocultasPorMinimo = debiles.filter((c) => !visibles.has(c.id)).length;
  t.datos = { porRaiz, subcategoriasTotal: subs.length, conFichas: conFichas.length, debiles: debiles.length, ocultasPorMinimo, vacias: vacias.length, vacíasVisibles: vacíasVisibles.length, visibles: visibles.size };
  t.resumen = `Raíces: ${Object.entries(porRaiz).map(([k, n]) => `${k} ${n}`).join(' · ')}. Subcategorías: ${conFichas.length} con fichas (${debiles.length} con menos de ${MINIMO_SUBCATEGORIA}), ${vacias.length} vacías, ${vacíasVisibles.length} vacías visibles.`;
  return t;
}

/* ───────────── 2a · subcategorías: poblar y crear con el gestor existente ───────────── */

/**
 * Asigna la subcategoría que falta cuando el clasificador único está SEGURO, la subcategoría ya existe, cuelga de la misma raíz que la
 * ficha y la ficha no la tiene bloqueada; y crea (con el gestor de categorías existente) las subcategorías aprobadas que reúnan los
 * productos y vendedores que exige la política. Lo dudoso o entre raíces distintas se informa; nada se mueve de una subcategoría a otra.
 */
function organizarSubcategorias(ahora: Date, politica: Parameters<typeof reevaluarPublicados>[2], corregir: boolean): Tarea {
  const t = tarea('subcategorias', 'Subcategorías: población y creación');
  const productos = readProductsFromFile() as Any[];
  const categorias = getCategories();
  const existentes = new Map(categorias.map((c) => [c.id, c]));
  const activos = productos.filter((p) => !p.retirado);
  const faltantes = new Map<string, { n: number; vendedores: Set<string>; productos: Any[] }>();
  const asignar: Array<{ p: Any; sub: string }> = [];
  const dudosos: string[] = [];
  const sufijo = (id: string) => String(id ?? '').split('--')[1] ?? '';
  let mal = 0;
  for (const p of activos) {
    let r: ReturnType<typeof clasificarProducto>;
    try { r = clasificarProducto({ titulo: String(p.title ?? ''), categoriaOrigen: p.category ?? null, marca: p.brand ?? null, red: p.network ?? null }); } catch { continue; }
    const sub = r.subcategoriaId; const actual = p.subcategory_id ? String(p.subcategory_id) : '';
    if (!sub || r.confianza !== 'segura') { if (!actual && sub) dudosos.push(`${p.id}: ${sufijo(sub)} (${r.confianza})`); continue; }
    const nodo = nodoPorId(sub);
    if (!nodo || nodo.nivel !== 2 || !raicesDe(p).includes(String(nodo.padre))) { if (!actual) dudosos.push(`${p.id}: propuesta en otra raíz`); continue; }
    if (actual) {
      // Ya tiene subcategoría: sólo se avisa si otra distinta parece más precisa; nada se mueve solo.
      if (sufijo(actual) !== sufijo(sub) && actual !== sub) { mal++; hallar(t, { tipo: 'subcategoria_discutible', clase: 'humano', objeto: p.id, detalle: `Está en «${sufijo(actual)}» y el clasificador propone «${sufijo(sub)}» con seguridad.` }); }
      continue;
    }
    const real = idEnCatalogo(sub, categorias);
    if (existentes.has(real)) { if (!readLockedFields(p as never).includes('subcategory_id')) asignar.push({ p, sub: real }); else dudosos.push(`${p.id}: subcategoría bloqueada`); continue; }
    const g = faltantes.get(real) ?? { n: 0, vendedores: new Set<string>(), productos: [] };
    g.n++; g.vendedores.add(String(p.merchant ?? p.network ?? '?')); g.productos.push(p); faltantes.set(real, g);
  }
  // Subcategorías aprobadas que faltan y cumplen el mínimo de la política (gestor existente; sin padre existente no se puede crear).
  const cfg = politica.taxonomia;
  const nodoDe = (id: string) => nodoPorId(idEnArbol(id));
  const padreDe = (id: string) => idEnCatalogo(String(nodoDe(id)?.padre), categorias);
  const crear = [...faltantes].filter(([id, g]) => cfg.crearCategorias && g.n >= cfg.minimoCandidatos && g.vendedores.size >= cfg.minimoVendedores && existentes.has(padreDe(id)))
    .map(([id, g]) => ({ id, nombre: nodoDe(id)!.nombre, padre: padreDe(id), candidatos: g.n, vendedores: g.vendedores.size }));
  const cercanas = [...faltantes].filter(([id]) => !crear.some((c) => c.id === id)).map(([id, g]) => ({ id, fichas: g.n, vendedores: g.vendedores.size, sinPadre: !existentes.has(padreDe(id)) }));
  let creadas: string[] = [];
  if (corregir && crear.length) {
    const r = aplicarPlanTaxonomia({ crear, cercanas: [] });
    creadas = r.creadas;
    for (const o of r.omitidas) hallar(t, { tipo: 'subcategoria_no_creada', clase: 'humano', objeto: o.id, detalle: o.motivo });
    for (const id of creadas) for (const p of faltantes.get(id)!.productos) if (!readLockedFields(p as never).includes('subcategory_id')) asignar.push({ p, sub: id });
  }
  let asignadas = 0;
  if (corregir && asignar.length) {
    const todos = readProductsFromFile() as Any[];
    for (const { p, sub } of asignar) {
      const vivo = todos.find((x) => x.id === p.id);
      if (!vivo || vivo.subcategory_id) continue;
      vivo.subcategory_id = sub;
      vivo.extra = { ...(vivo.extra ?? {}), subcategoriaAsignada: { en: ahora.toISOString(), por: 'mantenimiento', antes: null, despues: sub } };
      asignadas++;
      hallar(t, { tipo: 'subcategoria_asignada', clase: 'correccion_segura', objeto: p.id, detalle: `Sin subcategoría → «${sufijo(sub)}» (clasificador único, confianza segura).`, corregido: true });
    }
    if (asignadas) writeProductsToFile(todos as never);
  } else for (const { p, sub } of asignar) hallar(t, { tipo: 'subcategoria_asignable', clase: 'correccion_segura', objeto: p.id, detalle: `Sin subcategoría; se asignaría «${sufijo(sub)}» (modo informe).`, corregido: false });
  for (const c of crear) if (!creadas.includes(c.id) && !corregir) hallar(t, { tipo: 'subcategoria_creable', clase: 'correccion_segura', objeto: c.id, detalle: `${c.candidatos} fichas de ${c.vendedores} vendedores (modo informe).` });
  for (const c of cercanas.slice(0, 10)) hallar(t, { tipo: 'subcategoria_candidata', clase: 'detectado', objeto: c.id, detalle: `${c.fichas} ficha(s) de ${c.vendedores} vendedor(es); mínimo ${cfg.minimoCandidatos} y ${cfg.minimoVendedores}${c.sinPadre ? '; su raíz aún no existe como categoría' : ''}.` });
  for (const d of dudosos.slice(0, 8)) hallar(t, { tipo: 'sin_subcategoria_dudosa', clase: 'investigar', detalle: d });
  // Las raíces con el icono genérico de «carpeta» comparten símbolo con otras: se les pone el de la taxonomía aprobada (sólo el icono; ids y URLs no cambian).
  const iconos = getCategories().filter((c) => !c.parentId).map((c) => ({ c, raiz: raizPropiaDeCategoria(c.id) })).filter((x): x is { c: (typeof categorias)[number]; raiz: string } => Boolean(x.raiz) && ['📦', '', undefined].includes(x.c.icon as string | undefined) && iconoRaizAprobada(x.raiz!) !== '📦');
  if (iconos.length) {
    if (corregir) writeCategories(getCategories().map((c) => { const i = iconos.find((x) => x.c.id === c.id); return i ? { ...c, icon: iconoRaizAprobada(i.raiz) } : c; }));
    for (const { c, raiz } of iconos) hallar(t, { tipo: 'icono_de_categoria', clase: 'correccion_segura', objeto: c.id, detalle: `Icono ${c.icon || '(vacío)'} → ${iconoRaizAprobada(raiz)} (el de la taxonomía aprobada).`, corregido: corregir });
  }
  const ya = activos.filter((p) => p.subcategory_id).length;
  t.datos = { iconosCorregidos: corregir ? iconos.length : 0, fichas: activos.length, conSubcategoria: ya + asignadas, sinSubcategoria: activos.length - ya - asignadas, asignadas, creadas, creables: crear.map((c) => c.id), candidatas: cercanas.length, discutibles: mal, dudosas: dudosos.length };
  t.resumen = `${ya + asignadas} de ${activos.length} fichas con subcategoría (${asignadas} asignadas hoy); ${creadas.length} subcategoría(s) creada(s), ${cercanas.length} candidata(s) sin mínimo; ${mal} asignación(es) discutible(s) para una persona.`;
  return t;
}

/* ───────────── 2b · publicados que ya no cumplen los criterios ───────────── */

/** Vuelve a puntuar lo publicado con las reglas de hoy y los feeds ya guardados (sin llamadas). Marca, nunca retira. */
function revisarPublicados(ahora: Date, umbralPolitica: Parameters<typeof reevaluarPublicados>[2], corregir: boolean): Tarea {
  const t = tarea('publicados', 'Publicados a reevaluar');
  const r = reevaluarPublicados(filasEnCopia(), ahora, umbralPolitica, corregir);
  const items = leerProductosComerciales();
  for (const reg of Object.values(items).filter((x) => x.revision?.estado === 'reevaluar')) hallar(t, { tipo: 'publicado_a_reevaluar', clase: 'humano', objeto: reg.productId ?? reg.clave, detalle: `${reg.revision!.motivo} Sigue publicada; no se destaca en la portada. Desde ${reg.revision!.desde.slice(0, 10)}.`, corregido: false });
  t.datos = { revisados: r.revisados, cambios: r.cambios, marcados: r.marcados };
  t.resumen = `${r.revisados} ficha(s) publicadas por el motor revisadas con las reglas de hoy: ${r.marcados.length} a reevaluar (sin retirar ni destacar).`;
  return t;
}

/* ───────────── 3 · portada ───────────── */

function auditarPortada(ahora: Date, corregir: boolean, publicar: boolean): Tarea {
  const t = tarea('portada', 'Portada');
  const estado = leerEstadoPortada();
  const P = new Map((readProductsFromFile() as Any[]).map((p) => [String(p.id), p]));
  const vig = leerVigilados();
  let ids: string[] = [];
  try { ids = (JSON.parse(estado.firma ?? '[]')[2] as Array<[string, string[]]>).filter(([b]) => !/categorias$/.test(b)).flatMap(([, refs]) => refs); } catch { /* sin firma: no hay versión del motor que auditar */ }
  const aRevisar = productosARevisar();
  const vistos = new Set<string>(); let invalidos = 0, repetidos = 0;
  for (const id of ids) {
    const p = P.get(id), v = vig[id];
    const motivos: string[] = [];
    if (!p) motivos.push('ya no existe'); else {
      if (p.retirado) motivos.push('retirado del escaparate');
      if (p.inStock === false) motivos.push('sin existencias');
      if (aRevisar.has(id)) motivos.push('marcado a reevaluar: ya no supera los criterios');
      if (!hasAffiliateTracking(enlaceDeSalida(p))) motivos.push('enlace sin afiliación');
      if (!v?.verificadoEn || ahora.getTime() - Date.parse(v.verificadoEn) > 72 * 3_600_000) motivos.push('precio sin reverificar en 72 h');
    }
    if (motivos.length) { invalidos++; hallar(t, { tipo: 'portada_producto_no_elegible', clase: 'correccion_segura', objeto: id, detalle: motivos.join(', ') }); }
  }
  for (const id of ids) { if (vistos.has(id)) repetidos++; vistos.add(id); }
  // El hero y la campaña no tienen productos; «motor-cat-*» puede repetir uno de los destacados por diseño, así que sólo se cuentan los repetidos dentro de un mismo bloque.
  const antigua = estado.publicadaEn ? (ahora.getTime() - Date.parse(estado.publicadaEn)) / 3_600_000 : null;
  let accion = 'sin cambios';
  if (invalidos && corregir && publicar) {
    try {
      const r = actualizarPortada(leerInvestigacion(), rendimientoPorRaiz(ahora), { publicar: true, ahora });
      accion = r.mensaje;
      for (const h of t.hallazgos) if (h.tipo === 'portada_producto_no_elegible') h.corregido = /publicada/i.test(r.mensaje);
    } catch (error) { accion = `no se pudo actualizar: ${(error as Error).message}`; }
  } else if (invalidos) accion = 'hay productos no elegibles y la publicación automática de portada no está activa: se informa';
  if (ids.length === 0) hallar(t, { tipo: 'portada_sin_version_del_motor', clase: 'detectado', detalle: 'La portada activa no procede del motor comercial (o no hay versión): no se audita ni se toca.' });
  t.datos = { versionMotor: estado.ultimaVersion, versionPrevia: estado.versionPrevia, publicadaEn: estado.publicadaEn, horasDesdePublicacion: antigua === null ? null : Math.round(antigua), productos: ids.length, noElegibles: invalidos, repetidosEnLaPortada: repetidos, accion };
  t.resumen = `Versión ${estado.ultimaVersion ?? '—'} (${antigua === null ? 'sin fecha' : `hace ${Math.round(antigua)} h`}); ${ids.length} producto(s) auditados, ${invalidos} no elegible(s). ${accion}.`;
  return t;
}

/* ───────────── 4 · historias ───────────── */

const FECHA = /(\d{2})\/(\d{2})\/(\d{4})/g;
export function fechasCitadas(textos: string[]): number[] {
  const out: number[] = [];
  for (const t of textos) for (const m of String(t).matchAll(FECHA)) { const ms = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])); if (Number.isFinite(ms)) out.push(ms); }
  return out;
}
/** Una historia con precios, descuentos o recuentos fechados hace más de `dias` días ya no es una afirmación vigente. */
export function historiaCaducada(s: Story, ahora: Date, dias: number): boolean {
  const f = fechasCitadas(s.screens.flatMap((x) => [x.title, x.text ?? '']));
  return f.length > 0 && ahora.getTime() - Math.min(...f) > dias * DIA_MS;
}

function revisarHistorias(ahora: Date, diasCaducado: number, corregir: boolean): Tarea {
  const t = tarea('historias', 'Historias');
  const leido = readStories();
  if (leido.status !== 'ok') { t.estado = 'omitida'; t.resumen = `El archivo de historias está en estado «${leido.status}»: no se toca.`; hallar(t, { tipo: 'historias_no_legibles', clase: 'humano', detalle: t.resumen }); return t; }
  const doc = leido.doc; const historias = doc.draft.stories as Story[];
  const problemas = checkStories(historias, loadSources());
  const rotas = new Set(blockingErrors(historias, problemas).map((i) => i.storyId));
  // Sólo con fichas de precio reciente: una historia nueva no puede afirmar cifras que la propia web ya considera caducadas.
  // Lectura PÚBLICA: el texto de una historia se publica tal cual, así que una ficha con el precio oculto (Amazon) no puede entrar aquí.
  const frescos = (getCatalogProducts() as Any[]).filter((p) => { const f = fechaDe(p); return Number.isFinite(f) && ahora.getTime() - f <= diasCaducado * DIA_MS; });
  const nuevas = buildInitialStories({ products: frescos, categories: getCategories(), retiredIds: new Set(), imageOk: (i) => !i.startsWith('/') || localImageExists(i), now: ahora });
  const generadas = new Map(nuevas.stories.map((s) => [s.id, s]));
  // Una historia que enseña un producto cuyo precio ya caducó tampoco es vigente, aunque su texto lleve la fecha de hoy.
  const fechaPrecio = new Map((getCatalogProductsInterno() as Any[]).map((p) => [String(p.id), fechaDe(p)]));
  const conPrecioViejo = (s: Story) => s.screens.some((x) => x.link?.type === 'product' && !(ahora.getTime() - (fechaPrecio.get(x.link.target) ?? NaN) <= diasCaducado * DIA_MS));
  const resultado: Story[] = []; const anteriores: Story[] = [];
  let revisadas = 0, vigentes = 0, caducadas = 0, actualizadas = 0, retiradas = 0;
  for (const s of historias) {
    if (s.status !== 'publicada') { resultado.push(s); continue; }
    revisadas++;
    if (rotas.has(s.id)) { hallar(t, { tipo: 'historia_con_enlaces_rotos', clase: 'detectado', objeto: s.id, detalle: 'La web ya la oculta mientras tenga errores bloqueantes.' }); resultado.push(s); continue; }
    if (!historiaCaducada(s, ahora, diasCaducado) && !conPrecioViejo(s)) { vigentes++; resultado.push(s); continue; }
    caducadas++;
    const nueva = generadas.get(s.id);
    const regenerable = nueva && !historiaCaducada({ ...nueva, status: 'publicada' }, ahora, diasCaducado) && !conPrecioViejo(nueva) ? nueva : undefined;
    if (regenerable && corregir) {
      anteriores.push(s); resultado.push({ ...regenerable, status: 'publicada' }); actualizadas++;
      hallar(t, { tipo: 'historia_caducada', clase: 'correccion_segura', objeto: s.id, detalle: 'Textos fechados hace más de lo permitido: regenerada con datos del catálogo de hoy.', corregido: true });
    } else if (corregir) {
      anteriores.push(s); resultado.push({ ...s, status: 'borrador' }); retiradas++;
      hallar(t, { tipo: 'historia_caducada', clase: 'correccion_segura', objeto: s.id, detalle: `Textos fechados hace más de ${diasCaducado} días y sin datos presentables hoy: vuelve a borrador (recuperable).`, corregido: true });
    } else hallar(t, { tipo: 'historia_caducada', clase: 'detectado', objeto: s.id, detalle: 'Textos fechados hace más de lo permitido (modo informe).' });
  }
  if (anteriores.length) {
    const nuevoDoc = { ...doc, draft: { ...doc.draft, stories: resultado, updatedAt: ahora.toISOString() } };
    const w = writeStories(nuevoDoc);
    if (!w.ok) { t.estado = 'error'; hallar(t, { tipo: 'historias_no_guardadas', clase: 'humano', detalle: `${w.reason}: ${w.errors[0] ?? ''}` }); }
    else {
      const previo = leerJson<{ versiones?: unknown[] }>(ARCHIVO_HISTORIAL_HISTORIAS, {}).versiones ?? [];
      escribirJson(ARCHIVO_HISTORIAL_HISTORIAS, { versiones: [...previo, { en: ahora.toISOString(), motivo: 'revision_diaria', historias: anteriores }].slice(-30) });
    }
  }
  for (const r of nuevas.report.filter((x) => x.status === 'omitida')) hallar(t, { tipo: 'historia_sin_productos_presentables', clase: 'investigar', objeto: r.id, detalle: r.reason ?? 'Sin productos presentables.' });
  t.datos = { publicadas: revisadas, vigentes, caducadas, actualizadas, vueltasABorrador: retiradas, conErroresBloqueantes: rotas.size, diasCaducidad: diasCaducado, historialEn: ARCHIVO_HISTORIAL_HISTORIAS };
  t.resumen = `${revisadas} historia(s) publicada(s): ${vigentes} vigente(s), ${actualizadas} regenerada(s), ${retiradas} vuelta(s) a borrador, ${rotas.size} con errores bloqueantes.`;
  return t;
}

/* ───────────── 5 · precios, disponibilidad y vigilancia ───────────── */

function preciosYDisponibilidad(ahora: Date, diasCaducado: number, corregir: boolean): Tarea {
  const t = tarea('precios', 'Precios, disponibilidad y vigilancia');
  const P = (readProductsFromFile() as Any[]).filter((p) => !p.retirado);
  const vig = leerVigilados();
  const porRed: Record<string, { fichas: number; vigiladas: number; caducadas: number }> = {};
  for (const p of P) {
    const r = (porRed[p.network ?? 'sin red'] ??= { fichas: 0, vigiladas: 0, caducadas: 0 });
    r.fichas++; if (vig[p.id]) r.vigiladas++;
    const f = fechaDe(p); if (!Number.isFinite(f) || ahora.getTime() - f > diasCaducado * DIA_MS) r.caducadas++;
  }
  // AliExpress: la API oficial permite la reverificación diaria; se dan de alta en lotes pequeños (la reverificación ya existe).
  const idAliExpress = (p: Any): string | null => String(p.sourceId ?? '').match(/^(?:AE-)?(\d{10,20})$/)?.[1] ?? null;
  // `network` es opcional en la ficha: sin él, sólo cuenta como AliExpress si su ENLACE DE AFILIADO es de AliExpress (no basta el nombre del comercio).
  const enlaceAliExpress = (p: Any): boolean => { try { return /(^|\.)aliexpress\.com$/i.test(new URL(String(p.affiliateUrl ?? '')).hostname); } catch { return false; } };
  const esAliExpress = (p: Any): boolean => p.network === 'aliexpress' || (!p.network && enlaceAliExpress(p));
  const pendientes = P.filter((p) => esAliExpress(p) && idAliExpress(p) && !vig[p.id]);
  let altas = 0;
  if (corregir) for (const p of pendientes.slice(0, altasDeHoy(pendientes.length))) {
    vigilar({ productId: p.id, red: 'aliexpress', sourceId: idAliExpress(p)!, verificadoEn: null, inscritoEn: ahora.toISOString(), precio: typeof p.price === 'number' ? p.price : null } as never);
    altas++;
  }
  if (altas) hallar(t, { tipo: 'alta_en_vigilancia', clase: 'correccion_segura', detalle: `${altas} ficha(s) de AliExpress incorporadas a la reverificación diaria (quedan ${Math.max(0, pendientes.length - altas)}).`, corregido: true });
  const amazon = porRed.amazon, ebay = porRed.ebay;
  if (amazon?.caducadas) hallar(t, { tipo: 'precios_amazon_sin_fuente', clase: 'humano', detalle: `${amazon.caducadas} ficha(s) de Amazon sin verificar: la API oficial exige 10 ventas cualificadas y el refresco existente usa ScraperAPI (de pago, no autorizado).` });
  if (ebay?.caducadas) hallar(t, { tipo: 'precios_ebay_sin_fuente', clase: 'humano', detalle: `${ebay.caducadas} ficha(s) de eBay sin verificar: la campaña no está confirmada, no se consulta.` });
  const fuentes = leerFuentes().observaciones as Record<string, { estado: string; incidencia?: string; en: string }>;
  const sinDatos = Object.entries(fuentes).filter(([id, o]) => !motivoDesactivada(id) && /SIN_PRODUCTOS_UTILES|SIN_SERVICIO|LIMITADA|DEGRADADA|PENDIENTE/.test(o.estado));
  for (const [id, o] of sinDatos) hallar(t, { tipo: 'fuente_sin_datos_utiles', clase: 'detectado', objeto: id, detalle: `${o.estado.replace(/_/g, ' ').toLowerCase()}${o.incidencia ? `: ${String(o.incidencia).slice(0, 120)}` : ''}` });
  const retirados = Object.values(vig).filter((v) => v.retirado);
  for (const v of retirados) hallar(t, { tipo: 'retirada_por_reverificacion', clase: 'humano', objeto: v.productId, detalle: `${v.retirado!.motivo} (${v.retirado!.en.slice(0, 10)}). Reversible: se repone si vuelve a cumplir.` });
  const enDuda = Object.values(vig).filter((v) => v.incidencia?.persona && !v.retirado);
  for (const v of enDuda) hallar(t, { tipo: 'oferta_en_duda', clase: 'humano', objeto: v.productId, detalle: `${INCIDENCIAS[v.incidencia!.tipo].etiqueta} desde ${v.incidencia!.desde.slice(0, 10)}. Se decide en Abastecimiento, «Incidencias de las ofertas».` });
  t.datos = { porRed, vigiladas: Object.keys(vig).length, pendientesDeAlta: Math.max(0, pendientes.length - altas), altasHoy: altas, retiradasPorReverificacion: retirados.length, fuentesSinDatos: sinDatos.map(([k]) => k) };
  t.resumen = `${Object.keys(vig).length} fichas vigiladas (+${altas} hoy, ${Math.max(0, pendientes.length - altas)} pendientes de alta); ${retirados.length} retirada(s) por reverificación; ${sinDatos.length} fuente(s) sin datos útiles.`;
  return t;
}

/* ───────────── 6 · actividad comercial ───────────── */

function actividadComercial(ahora: Date): Tarea {
  const t = tarea('actividad', 'Actividad comercial');
  const ejecuciones = leerEstadoMotor().ejecuciones;
  const ult = ejecuciones.at(-1) ?? null;
  const items = Object.values(leerProductosComerciales());
  const razones: Record<string, number> = {};
  for (const r of items.filter((x) => x.estado !== 'PUBLISHED')) for (const m of r.razones.slice(0, 2)) { const k = m.replace(/_\d+_confianza_\w+$/, '_puntuacion_baja').replace(/\d+/g, 'N'); razones[k] = (razones[k] ?? 0) + 1; }
  const porEstado = items.reduce<Record<string, number>>((o, r) => ({ ...o, [r.estado]: (o[r.estado] ?? 0) + 1 }), {});
  const hoy = ahora.toISOString().slice(0, 10);
  const publicadosHoy = items.filter((r) => r.publicadoEn?.slice(0, 10) === hoy).length;
  t.datos = { ultimoCiclo: ult ? { clave: ult.clave, actor: ult.actor, empezada: ult.empezada, terminada: ult.terminada, errores: ult.errores.slice(0, 5), metricas: ult.metricas } : null, porEstado, publicadosHoy, principalesMotivosDeNoPublicacion: Object.entries(razones).sort((a, b) => b[1] - a[1]).slice(0, 8) };
  if (ult?.errores.some((e) => /presupuesto/.test(e))) hallar(t, { tipo: 'ciclo_sin_presupuesto', clase: 'humano', objeto: ult.clave, detalle: `El último ciclo se quedó sin presupuesto de llamadas: ${ult.errores.filter((e) => /presupuesto/.test(e)).join(', ')}.` });
  t.resumen = `Último ciclo: ${ult ? `${ult.clave} (${ult.actor}) ${ult.metricas.filas} ofertas, ${ult.metricas.publicados} publicada(s)` : 'ninguno'}. Hoy: ${publicadosHoy} publicada(s) por el motor.`;
  return t;
}

/* ───────────── 7 · consumo ───────────── */

function consumo(ahora: Date, presupuesto: number, reserva: number): Tarea {
  const t = tarea('consumo', 'Consumo y límites');
  const c = consumoApiDelDia(leerEstado().estado, ahora.toISOString().slice(0, 10));
  let tavily: { creditos: number; peticiones: number } | null = null;
  try { const r = JSON.parse(fs.readFileSync(dataFile('research-credits.json'), 'utf-8')); tavily = r.day === ahora.toISOString().slice(0, 10) ? { creditos: r.today?.credits ?? 0, peticiones: r.today?.requests ?? 0 } : { creditos: 0, peticiones: 0 }; } catch { /* sin archivo */ }
  t.datos = { llamadasDelMotor: c.llamadas, presupuesto, reservaProgramada: reserva, restanteManual: restanteParaOrigen({ presupuestoApiDiario: presupuesto, reservaProgramadaApi: reserva }, ahora, 'manual'), restanteProgramado: restanteParaOrigen({ presupuestoApiDiario: presupuesto, reservaProgramadaApi: reserva }, ahora, 'programado'), porOrigen: c.porOrigen, porTarea: c.porTarea, porFuente: c.porRed, tavilyHoy: tavily, mantenimiento: { llamadasExternas: 0 } };
  if (c.llamadas >= presupuesto) hallar(t, { tipo: 'presupuesto_agotado', clase: 'humano', detalle: `El presupuesto diario de ${presupuesto} llamadas está agotado: el próximo ciclo comercial no podrá leer ofertas hasta las 00:00 UTC.` });
  t.resumen = `Llamadas hoy: ${c.llamadas}/${presupuesto} (programadas ${c.porOrigen.programado}, manuales ${c.porOrigen.manual}; reserva programada ${reserva}; libres para lo manual ${t.datos.restanteManual})${tavily ? ` · Tavily: ${tavily.creditos} crédito(s)` : ''}. El mantenimiento no hace llamadas externas.`;
  return t;
}

/* ───────────── Ejecución y planificación ───────────── */

export function ocupado(ahora = new Date()): string | null {
  if (hayRelevo()) return 'despliegue_en_curso';
  for (const tipo of ['motor', 'descubrimiento', 'circuito'] as const) if (hayTrabajoVivo(tipo, ahora)) return `ciclo_en_curso:${tipo}`;
  return null;
}

export async function ejecutarMantenimiento(ctx: ContextoMantenimiento = {}): Promise<EjecucionMantenimiento> {
  const ahora = ctx.ahora ?? new Date();
  const { politica } = cargarPolitica();
  const corregir = ctx.corregir !== false;
  const e: EjecucionMantenimiento = { clave: claveMantenimiento(ahora), empezada: ahora.toISOString(), terminada: null, actor: ctx.actor ?? 'programador', estado: 'en_curso', tareas: [], totales: { detectado: 0, correccion_segura: 0, investigar: 0, humano: 0 } };
  const motivo = ocupado(ahora);
  if (motivo) return { ...e, estado: 'omitida', motivo, terminada: new Date().toISOString() };
  const trabajo = iniciarTrabajo('mantenimiento', e.clave);
  if (!trabajo) return { ...e, estado: 'omitida', motivo: 'despliegue_en_curso', terminada: new Date().toISOString() };
  guardar(e);
  const cfg = politica.comercio;
  const publicarPortada = cfg.modo === 'auto' && cfg.portada && !leerEstado().estado.parada.activa;
  try {
    const pasos: Array<[string, () => Tarea]> = [
      ['salud_catalogo', () => saludCatalogo(ahora, politica.diasPrecioCaducado)],
      ['subcategorias', () => organizarSubcategorias(ahora, politica, corregir)],
      ['editorial_campanas', () => editorialYCampanas(ahora, corregir)],
      ['cobertura', () => cobertura()],
      ['publicados', () => revisarPublicados(ahora, politica, corregir)],
      ['portada', () => auditarPortada(ahora, corregir, publicarPortada)],
      ['historias', () => revisarHistorias(ahora, politica.diasPrecioCaducado, corregir)],
      ['precios', () => preciosYDisponibilidad(ahora, politica.diasPrecioCaducado, corregir)],
      ['actividad', () => actividadComercial(ahora)],
      ['consumo', () => consumo(ahora, politica.presupuestoApiDiario, politica.reservaProgramadaApi)],
    ];
    for (const [id, paso] of pasos) {
      let t: Tarea;
      try { t = paso(); } catch (error) { t = { ...tarea(id, id), estado: 'error', resumen: `Falló: ${(error as Error).message.slice(0, 160)}` }; }
      e.tareas.push(t);
      for (const h of t.hallazgos) e.totales[h.clase] += 1;
      guardar(e);
    }
    e.estado = e.tareas.some((t) => t.estado === 'error') ? 'parcial' : 'completa';
  } finally {
    e.terminada = new Date().toISOString();
    if (e.estado === 'en_curso') e.estado = 'interrumpida';
    guardar(e);
    trabajo.terminar();
  }
  return e;
}

/** Cierra como interrumpidas las ejecuciones que quedaron abiertas sin un trabajo vivo (reinicio o despliegue a medias). */
export function recuperarMantenimiento(ahora = new Date()): number {
  if (hayTrabajoVivo('mantenimiento', ahora)) return 0;
  const todas = leerEjecucionesMantenimiento(); let n = 0;
  for (const e of todas) if (e.estado === 'en_curso') { e.estado = 'interrumpida'; e.terminada = ahora.toISOString(); n++; }
  if (n) escribirJson(ARCHIVO_MANTENIMIENTO, { actualizadoEn: ahora.toISOString(), ejecuciones: todas });
  return n;
}

export async function tickMantenimiento(ahora = new Date(), ctx: ContextoMantenimiento = {}): Promise<{ ejecutado: boolean; mensaje: string; motivo?: string }> {
  if (!descubrimientoGlobalActivo()) return { ejecutado: false, mensaje: 'Motor desactivado.', motivo: 'interruptor_global_apagado' };
  if (ahora.getUTCHours() < HORA_MANTENIMIENTO_UTC) return { ejecutado: false, mensaje: `Antes de las ${HORA_MANTENIMIENTO_UTC}:00 UTC.`, motivo: 'antes_de_hora' };
  recuperarMantenimiento(ahora);
  const hoy = leerEjecucionesMantenimiento().filter((e) => e.clave === claveMantenimiento(ahora) && e.actor === (ctx.actor ?? 'programador'));
  if (hoy.some((e) => e.estado === 'completa' || e.estado === 'parcial')) return { ejecutado: false, mensaje: 'El mantenimiento de hoy ya se ejecutó.', motivo: 'ya_hecho' };
  if (hoy.filter((e) => e.estado !== 'omitida').length >= MAX_INTENTOS_DIA) return { ejecutado: false, mensaje: 'Demasiados intentos hoy: se reintenta mañana.', motivo: 'demasiados_intentos' };
  const r = await conOrigen('programado', 'mantenimiento', () => ejecutarMantenimiento({ ...ctx, ahora }));
  if (r.estado === 'omitida') return { ejecutado: false, mensaje: `Mantenimiento aplazado: ${r.motivo}.`, motivo: r.motivo };
  return { ejecutado: true, mensaje: `Mantenimiento ${r.clave}: ${r.estado}; ${r.totales.correccion_segura} corrección(es) segura(s), ${r.totales.humano} incidencia(s) para una persona.` };
}

export function vistaMantenimiento(ahora = new Date()) {
  const todas = leerEjecucionesMantenimiento();
  const ultima = [...todas].reverse().find((e) => e.estado !== 'omitida') ?? null;
  const hechoHoy = todas.some((e) => e.clave === claveMantenimiento(ahora) && (e.estado === 'completa' || e.estado === 'parcial'));
  const proxima = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + (hechoHoy ? 1 : 0), HORA_MANTENIMIENTO_UTC));
  return {
    ultima, hechoHoy, hora: HORA_MANTENIMIENTO_UTC,
    proxima: (proxima.getTime() < ahora.getTime() ? ahora : proxima).toISOString(),
    recientes: todas.slice(-8).reverse().map((e) => ({ clave: e.clave, empezada: e.empezada, terminada: e.terminada, estado: e.estado, actor: e.actor, motivo: e.motivo, totales: e.totales })),
    paraUnaPersona: (ultima?.tareas ?? []).flatMap((t) => t.hallazgos.filter((h) => h.clase === 'humano').map((h) => ({ tarea: t.id, ...h }))).slice(0, 30),
  };
}
