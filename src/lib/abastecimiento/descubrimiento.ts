/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · DESCUBRIMIENTO RECURRENTE (APAGADO por defecto)
 * ==============================================================================
 * Etapa PREVIA del circuito ABAS2, con su mismo programador, cerrojo, parada y contadores de API. Una ronda al día:
 *
 *   elegir búsquedas (reparto entre las 7 raíces, huecos primero, sin repetir) → buscar con los conectores existentes
 *   → fusionar en la caché de afiliados → clasificar y evaluar con la política → crear las categorías que lo justifiquen
 *   → guardar candidatos, historial y métricas.
 *
 * NUNCA importa ni publica: products.json no se toca. Importar sigue siendo cosa del circuito, con sus propios interruptores.
 *
 * Condiciones (TODAS): `CATALOG_DISCOVERY_ENABLED=true`, política válida con `descubrimiento.activo`, `presupuestoApiDiario` > 0,
 * sin parada y sin otro trabajo de catálogo. Cada petición de red (incluidas las puertas alternativas) pide permiso antes de salir.
 * Interrupciones: punto de control tras cada búsqueda; el siguiente tick continúa la ronda sin repetir lo hecho.
 * ==============================================================================
 */
import { DIAS_EVIDENCIA_ENVIO, readAffiliateCatalog, anotarVerificacionEnCatalogo, fusionarEnCatalogoAfiliados, renovarEnCatalogoAfiliados, type RenovacionAnuncio } from '../affiliateCatalog';
import { agruparMismoProducto, soloFaltaVerificar } from './triaje';
import { priorizar } from './bandeja';
import { consultaNoConcedida } from '../comercio/incidencias';
import { comprobacionVigente, comprobarAliExpress, comprobarEbay, type ArticuloEbay, type Comprobacion, type VarianteAliExpress } from './comprobacion';
import { readProductsFromFile } from '../productStore';
import { getCategories } from '../categories';
import { conteosPorRaiz } from '../categoriasComerciales';
import { normalizeSourceId } from '../offerIdentity';
import { resolveImportTarget } from '../jsonImport/categoryResolver';
import { isBuildCatalogJobRunning } from '../buildCatalog/job';
import { isPipelineJobRunning } from '../pipeline/job';
import { getConnector } from '../networks';
import { buscarConEstado } from '../networks/estado';
import { conContador, nuevoContador } from '../networks/contadorPeticiones';
import { PLAN_BUSQUEDAS } from '../taxonomia/busquedas';
import { RAICES_APROBADAS, nodoPorId } from '../taxonomia/arbol';
import type { UnifiedSearchParams } from '../networks/types';
import { escribirJson, leerJson } from './almacen';
import { indiceCatalogo, registroDeImportacion } from './candidatos';
import { iniciarTrabajo } from './actividad';
import { hayRelevo } from './relevo';
import { circuitoEnCurso, soltarCerrojo, tomarCerrojo } from './circuito';
import { conOrigen, consumoApiDelDia, leerEstado, registrarConsumoApi, restanteParaOrigen } from './estado';
import { calcularCandidatos, guardarCandidatos, leerCandidatosGuardados } from './lotes';
import { anotarHallazgos, leerHistorial, leerRechazados } from './memoria';
import { cargarPolitica, evaluarCandidato, motivosPublicacion } from './politica';
import { capacidadesDe, disponible, paginaSiguiente, rendimientoUtil, sinReserva, trasPagina, type EstadoConsulta, type Reserva } from './rotacion';
import { aplicarPlanTaxonomia, planTaxonomia } from './taxonomiaDinamica';
import { calcularCobertura } from './cobertura';
import { veredictoDe } from './veredicto';
import { idEnCatalogo } from '../categoriasComerciales';
import type { Candidato, Politica } from './tipos';

export { veredictoDe, type Veredicto } from './veredicto';
export const ARCHIVO_DESCUBRIMIENTO = 'abastecimiento-descubrimiento.json';
const MAX_RONDAS = 60;
const RONDAS_CON_DETALLE = 14;
const SIN_FECHA = '9999-12-31T00:00:00.000Z';

export interface Consulta { clave: string; red: string; termino: string; subcategoriaId: string | null; raizId: string | null; prioridad: number }
interface EstadoRed { erroresSeguidos: number; pausadaHasta: string | null; motivo?: string }
export interface Metricas { consultas: number; peticiones: number; recibidos: number; nuevos: number; actualizados: number; retirados: number; sinPresupuesto: boolean; errores: Array<{ red: string; termino: string; motivo: string }> }
export interface Ronda {
  clave: string; dia: string; empezada: string; terminada: string | null; plan: Consulta[]; hechas: string[]; metricas: Metricas;
  /** Qué dio cada búsqueda. «Nuevos» = no estaban en la caché; «nunca vistos» = tampoco en el historial. */
  rendimiento?: RendimientoConsulta[];
  refresco?: { peticiones: number; pedidos: number; renovados: number; precioCambiado: number; sinRespuesta: number };
  comprobacion?: { peticiones: number; pedidos: number; comprobados: number; sinRespuesta: number };
  veredictos?: Record<string, number>; categoriasCreadas?: string[]; motivosRechazo?: Record<string, number>; error?: string;
}
export interface RendimientoConsulta { clave: string; pagina: number; encontrados: number; nuevos: number; nuncaVistos: number; admisibles: number; publicables: number; descanso?: string; /** claves de caché nuevas, sólo mientras la ronda está abierta */ claves?: string[] }
export interface EstadoDescubrimiento {
  version: 1;
  consultas: Record<string, EstadoConsulta>;
  redes: Record<string, EstadoRed>;
  ronda: Ronda | null;
  rondas: Array<Omit<Ronda, 'plan' | 'hechas'> & { planificadas: number }>;
  raicesSinValidos: Record<string, number>;
}

export const descubrimientoGlobalActivo = () => String(process.env.CATALOG_DISCOVERY_ENABLED ?? '').trim().toLowerCase() === 'true';
export const claveRonda = (ahora: Date) => `desc-${ahora.toISOString().slice(0, 10).replace(/-/g, '')}`;
const estadoVacio = (): EstadoDescubrimiento => ({ version: 1, consultas: {}, redes: {}, ronda: null, rondas: [], raicesSinValidos: {} });

export function leerEstadoDescubrimiento(): EstadoDescubrimiento {
  const raw = leerJson<Partial<EstadoDescubrimiento> | null>(ARCHIVO_DESCUBRIMIENTO, null);
  return raw && raw.version === 1 ? { ...estadoVacio(), ...raw } : estadoVacio();
}
const guardar = (e: EstadoDescubrimiento) => escribirJson(ARCHIVO_DESCUBRIMIENTO, e);

/* ───────────────────────── Condiciones ───────────────────────── */
export interface ContextoDescubrimiento {
  ahora?: Date;
  /** Sólo pruebas y simulaciones: política en memoria y conectores sin red. */
  politica?: Politica;
  conector?: (red: string) => unknown;
  origen?: 'programado' | 'manual';
}

function politicaDe(ctx: ContextoDescubrimiento) {
  return ctx.politica ? { politica: ctx.politica, errores: [] as string[], existe: true } : cargarPolitica();
}

export function condicionesDescubrimiento(ahora = new Date(), ctx: ContextoDescubrimiento = {}) {
  const { politica, errores, existe } = politicaDe(ctx);
  const motivos: string[] = [];
  const clave = claveRonda(ahora);
  if (!descubrimientoGlobalActivo()) motivos.push('interruptor_global_apagado:CATALOG_DISCOVERY_ENABLED');
  if (!existe) motivos.push('politica_inexistente');
  if (errores.length) motivos.push('politica_con_errores');
  if (!politica.descubrimiento.activo) motivos.push('descubrimiento_desactivado_en_politica');
  if (politica.presupuestoApiDiario <= 0) motivos.push('presupuesto_api_cero');
  const lectura = leerEstado();
  if (!lectura.legible) motivos.push('estado_ilegible');
  else if (lectura.estado.parada.activa) motivos.push('parada_automatica_activa');
  const ronda = leerEstadoDescubrimiento().ronda;
  if (ronda?.clave === clave && ronda.terminada) motivos.push('ronda_del_dia_terminada');
  if (isBuildCatalogJobRunning() || isPipelineJobRunning()) motivos.push('otro_proceso_de_catalogo_en_marcha');
  if (circuitoEnCurso()) motivos.push('circuito_en_curso');
  if (hayRelevo(ahora)) motivos.push('despliegue_en_curso');
  return { puede: motivos.length === 0, motivos, clave, dia: ahora.toISOString().slice(0, 10), politica };
}

/* ───────────────────────── Planificación (pura) ───────────────────────── */
export function consultasPosibles(politica: Politica): Consulta[] {
  const mercado = politica.mercados[0] ?? 'ES';
  const out: Consulta[] = [];
  const vistas = new Set<string>();
  for (const [red, activa] of Object.entries(politica.descubrimiento.redes)) {
    // eBay sólo se busca cuando el propietario ha confirmado que la campaña configurada es suya.
    if (!activa || (red === 'ebay' && !politica.ebayCampanaValidada)) continue;
    if (red === 'awin') { out.push({ clave: `awin|${mercado}|`, red, termino: '', subcategoriaId: null, raizId: null, prioridad: 1 }); continue; }
    for (const e of PLAN_BUSQUEDAS) {
      for (const termino of red === 'ebay' ? e.ebay : e.aliexpress) {
        const clave = `${red}|${mercado}|${termino}`;
        if (vistas.has(clave)) continue;
        vistas.add(clave);
        out.push({ clave, red, termino, subcategoriaId: e.sub, raizId: e.sub.split('--')[0], prioridad: e.prioridad });
      }
    }
  }
  return out;
}

/**
 * `existentes` (ids del árbol con categoría en administración): si se da, las búsquedas de subcategorías que aún no existen van
 * DETRÁS de las demás. No se quitan: con `taxonomia.crearCategorias` la ronda puede crearlas cuando haya una agrupación real.
 */
export function planificarRonda(politica: Politica, estado: EstadoDescubrimiento, cobertura: Record<string, number>, ahora = new Date(), carencias: Record<string, number> = {}, existentes?: ReadonlySet<string>, reserva?: Readonly<Record<string, Reserva>>, reservadas: Readonly<Record<string, number>> = {}): Consulta[] {
  const carencia = (c: Consulta) => carencias[c.subcategoriaId ?? ''] ?? 0;
  const fueraDeAdministracion = (c: Consulta) => (existentes && c.subcategoriaId && !existentes.has(c.subcategoriaId) ? 1 : 0);
  const cubierta = (c: Consulta) => (carencia(c) > 0 ? 0 : 1);
  const d = politica.descubrimiento;
  const pausada = (red: string) => { const h = estado.redes[red]?.pausadaHasta; return Boolean(h && Date.parse(h) > ahora.getTime()); };
  const enfriando = (c: Consulta) => !disponible(estado.consultas[c.clave], d.enfriamientoDias, ahora);
  const agotada = (c: Consulta) => ((estado.consultas[c.clave]?.sinNuevosSeguidos ?? 0) >= 2 ? 1 : 0);
  const libres = consultasPosibles(politica).filter((c) => !pausada(c.red) && !enfriando(c))
    .sort((a, b) => agotada(a) - agotada(b) || fueraDeAdministracion(a) - fueraDeAdministracion(b) || cubierta(a) - cubierta(b) || (estado.consultas[a.clave]?.ultima ?? '').localeCompare(estado.consultas[b.clave]?.ultima ?? '') || carencia(b) - carencia(a) || a.prioridad - b.prioridad || a.clave.localeCompare(b.clave));
  const porSub: Record<string, number> = {};
  const porRed: Record<string, number> = {};
  const porRaiz: Record<string, number> = {};
  const elegidas: Consulta[] = [];
  const cabe = (c: Consulta) => (porRed[c.red] ?? 0) < (d.consultasPorRonda[c.red] ?? 0) - (reservadas[c.red] ?? 0) && !elegidas.includes(c);
  const tomar = (c: Consulta) => { elegidas.push(c); porRed[c.red] = (porRed[c.red] ?? 0) + 1; if (c.subcategoriaId) porSub[c.subcategoriaId] = (porSub[c.subcategoriaId] ?? 0) + 1; if (c.raizId) porRaiz[c.raizId] = (porRaiz[c.raizId] ?? 0) + 1; };
  libres.filter((c) => !c.raizId && cabe(c)).forEach(tomar);
  const raices = [...RAICES_APROBADAS].sort((a, b) => (cobertura[a] ?? 0) - (cobertura[b] ?? 0));
  if (reserva) {
    const cuota = Object.entries(d.redes).filter(([, on]) => on).reduce((s, [r]) => s + Math.max(0, (d.consultasPorRonda[r] ?? 0) - (reservadas[r] ?? 0)), 0);
    const rinde = (c: Consulta) => rendimientoUtil(estado.consultas[c.clave]);
    const mejor = (lista: Consulta[]) => lista.sort((a, b) => rinde(b) - rinde(a) || (estado.consultas[a.clave]?.ultima ?? '').localeCompare(estado.consultas[b.clave]?.ultima ?? '') || a.clave.localeCompare(b.clave))[0];
    // 1 · Hasta la mitad de la ronda para subcategorías reales sin candidatos suficientes para abrirse: una búsqueda a cada una, las más vacías antes.
    const vacias = [...new Set(libres.filter((c) => c.subcategoriaId && !fueraDeAdministracion(c) && sinReserva(reserva[c.subcategoriaId])).map((c) => c.subcategoriaId!))]
      .sort((a, b) => (reserva[a]?.distintos ?? 0) - (reserva[b]?.distintos ?? 0) || a.localeCompare(b));
    for (const sub of vacias) {
      if (elegidas.length >= Math.ceil(cuota / 2)) break;
      const c = mejor(libres.filter((x) => x.subcategoriaId === sub && cabe(x)));
      if (c) tomar(c);
    }
    // 2 · Mínimo de búsquedas por categoría, para que ninguna se quede sin explorar.
    for (const r of raices) {
      while ((porRaiz[r] ?? 0) < d.minimoPorRaiz) {
        const c = mejor(libres.filter((x) => x.raizId === r && cabe(x)));
        if (!c) break;
        tomar(c);
      }
    }
    // 3 · El resto, a lo que más candidatos útiles da por petición, repartido entre subcategorías y con ventaja a las que aún no se ven.
    const valor = (c: Consulta) => (rinde(c) * (cubierta(c) ? 1 : 2) * (reserva[c.subcategoriaId ?? '']?.visible ? 1 : 1.5)) / (1 + (porSub[c.subcategoriaId ?? ''] ?? 0)) / (fueraDeAdministracion(c) ? 10 : 1);
    for (;;) {
      const c = libres.filter((x) => cabe(x)).sort((a, b) => valor(b) - valor(a) || (estado.consultas[a.clave]?.ultima ?? '').localeCompare(estado.consultas[b.clave]?.ultima ?? '') || a.clave.localeCompare(b.clave))[0];
      if (!c) break;
      tomar(c);
    }
    return elegidas;
  }
  // Cada vuelta da una búsqueda a la raíz que menos lleva (a igualdad, la que menos productos tiene): reparto parejo con ventaja a los huecos.
  for (;;) {
    const siguiente = [...raices].sort((a, b) => (porRaiz[a] ?? 0) - (porRaiz[b] ?? 0) || raices.indexOf(a) - raices.indexOf(b))
      // Dentro de la raíz, primero la subcategoría a la que menos búsquedas se han dado en esta ronda (se conserva el orden anterior entre iguales).
      .map((r) => libres.filter((c) => c.raizId === r && cabe(c)).sort((a, b) => fueraDeAdministracion(a) - fueraDeAdministracion(b) || (porSub[a.subcategoriaId!] ?? 0) - (porSub[b.subcategoriaId!] ?? 0))[0]).find(Boolean);
    if (!siguiente) break;
    tomar(siguiente);
  }
  return elegidas;
}

/* ───────────────────────── Veredictos y cobertura ───────────────────────── */
export function coberturaPorRaiz(candidatos: Candidato[], politica: Politica, ahora = new Date()) {
  const publicados = conteosPorRaiz();
  const out: Record<string, { nombre: string; publicados: number; admisibles: number; revision: number }> = {};
  for (const id of RAICES_APROBADAS) out[id] = { nombre: nodoPorId(id)!.nombre, publicados: publicados.get(id) ?? 0, admisibles: 0, revision: 0 };
  for (const c of candidatos) {
    const fila = out[c.clasificacion?.categoriaId ?? ''];
    if (!fila) continue;
    const v = veredictoDe(c, politica, ahora).veredicto;
    if (v === 'admisible') fila.admisibles += 1;
    else if (v === 'revision') fila.revision += 1;
  }
  return out;
}

/** Candidatos distintos y vendedores que hay esperando en cada subcategoría: dice si buscar más ayuda o si lo que falta es revisar. */
export function reservaPorSubcategoria(candidatos: Candidato[], filas: ReadonlyArray<{ id: string; visible: boolean }>, politica: Politica, ahora = new Date()): Record<string, Reserva> {
  const m = new Map(filas.map((f) => [f.id, { suyos: [] as Candidato[], tiendas: new Set<string>(), visible: f.visible }]));
  for (const c of candidatos) {
    const id = c.clasificacion?.subcategoriaId ?? '';
    const fila = m.get(id) ?? m.get(id.split('--').slice(0, 2).join('--'));
    if (!fila || veredictoDe(c, politica, ahora).veredicto !== 'admisible') continue;
    fila.suyos.push(c);
    if (c.comercio) fila.tiendas.add(c.comercio.toLowerCase());
  }
  return Object.fromEntries([...m].map(([id, f]) => [id, { distintos: new Set(agruparMismoProducto(f.suyos.map((c) => ({ id: c.clave, titulo: c.titulo, imagen: c.imagen, gtin: c.gtin }))).values()).size, vendedores: f.tiendas.size, visible: f.visible }]));
}

/** Días sin sincronizar a partir de los que un candidato se renueva por id: deja margen antes de que caduque (14 días). */
export const DIAS_PARA_RENOVAR = 8;
const POR_REFRESCO = 50;

/** Admisibles que caducarían pronto, los más antiguos primero, en grupos de una petición. Sólo redes que permiten consultar por id. */
export function gruposDeRefresco(candidatos: Candidato[], politica: Politica, ahora = new Date()): Array<{ red: string; ids: string[] }> {
  const d = politica.descubrimiento;
  if (!d.refrescosPorRonda) return [];
  const encontrado = new Map((readAffiliateCatalog()?.products ?? []).map((p: any) => [`${p.network}:${normalizeSourceId(String(p.externalId ?? ''))}`, { id: String(p.externalId), en: String(p.encontradoEn ?? p.syncedAt ?? ''), sync: String(p.syncedAt ?? '') }]));
  const viejos = candidatos.filter((c) => d.redes[c.red] && capacidadesDe(c.red).refrescoPorId && veredictoDe(c, politica, ahora).veredicto === 'admisible')
    .map((c) => ({ red: c.red, ...encontrado.get(`${c.red}:${normalizeSourceId(c.sourceId)}`) }))
    .filter((x): x is { red: string; id: string; en: string; sync: string } => Boolean(x.id) && ahora.getTime() - Date.parse(x.sync!) >= DIAS_PARA_RENOVAR * 86_400_000 && ahora.getTime() - Date.parse(x.en!) <= DIAS_EVIDENCIA_ENVIO * 86_400_000)
    .sort((a, b) => a.sync.localeCompare(b.sync) || a.id.localeCompare(b.id));
  const out: Array<{ red: string; ids: string[] }> = [];
  for (const red of new Set(viejos.map((v) => v.red))) {
    const ids = [...new Set(viejos.filter((v) => v.red === red).map((v) => v.id))];
    for (let i = 0; i < ids.length && out.length < d.refrescosPorRonda; i += POR_REFRESCO) out.push({ red, ids: ids.slice(i, i + POR_REFRESCO) });
  }
  return out;
}

/** Categoría oficial de la red que mejor representa una subcategoría: al menos 3 candidatos admisibles y el 70 % de los de esa categoría, suyos. */
export function categoriasOficiales(candidatos: Candidato[], politica: Politica, ahora = new Date()): Map<string, string> {
  const ids = new Map((readAffiliateCatalog()?.products ?? []).filter((p: any) => p.categoriaOrigenId).map((p: any) => [`${p.network}:${normalizeSourceId(String(p.externalId ?? ''))}`, String(p.categoriaOrigenId)]));
  const cuenta = new Map<string, Map<string, number>>();
  for (const c of candidatos) {
    const oficial = ids.get(`${c.red}:${normalizeSourceId(c.sourceId)}`), sub = c.clasificacion?.subcategoriaId;
    if (!oficial || !sub || veredictoDe(c, politica, ahora).veredicto !== 'admisible') continue;
    const k = `${c.red}|${oficial}`; const m = cuenta.get(k) ?? new Map<string, number>(); m.set(sub, (m.get(sub) ?? 0) + 1); cuenta.set(k, m);
  }
  const out = new Map<string, { id: string; n: number }>();
  for (const [k, m] of cuenta) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    for (const [sub, n] of m) if (n >= 3 && n / total >= 0.7) { const [red, id] = k.split('|'); const clave = `${red}|${sub}`; if (n > (out.get(clave)?.n ?? 0)) out.set(clave, { id, n }); }
  }
  return new Map([...out].map(([k, v]) => [k, v.id]));
}

/* ───────────────────────── Ronda ───────────────────────── */
export interface ResultadoRonda { ejecutada: boolean; mensaje: string; motivos: string[]; ronda?: Ronda }

const metricasVacias = (): Metricas => ({ consultas: 0, peticiones: 0, recibidos: 0, nuevos: 0, actualizados: 0, retirados: 0, sinPresupuesto: false, errores: [] });

function restanteDe(politica: Politica, red: string, ahora: Date): { global: number; red: number; limiteRed?: number } {
  const consumo = consumoApiDelDia(leerEstado().estado, ahora.toISOString().slice(0, 10));
  const global = restanteParaOrigen(politica, ahora);
  const limiteRed = politica.porRed[red]?.presupuestoApiDiario;
  return { global, red: Math.min(global, typeof limiteRed === 'number' ? Math.max(0, limiteRed - (consumo.porRed[red] ?? 0)) : global), limiteRed };
}

function publicadosEnCache(): Set<string> {
  const indice = indiceCatalogo(readProductsFromFile());
  const out = new Set<string>();
  for (const p of readAffiliateCatalog()?.products ?? []) if (indice.has(`${String(p.network).toLowerCase()}:${normalizeSourceId(String(p.externalId ?? ''))}`)) out.add(`${p.network}:${p.externalId}`);
  return out;
}

/** El descubrimiento es una tarea programada: gasta de la reserva salvo que se pida lo contrario (`origen: 'manual'`). */
export async function ejecutarRonda(ctx: ContextoDescubrimiento = {}): Promise<ResultadoRonda> {
  return conOrigen(ctx.origen ?? 'programado', 'descubrimiento', () => ejecutarRondaInterna(ctx));
}

async function ejecutarRondaInterna(ctx: ContextoDescubrimiento): Promise<ResultadoRonda> {
  const ahora = ctx.ahora ?? new Date();
  const cond = condicionesDescubrimiento(ahora, ctx);
  if (!cond.puede) return { ejecutada: false, mensaje: `No se ejecuta: ${cond.motivos.join(', ')}.`, motivos: cond.motivos };
  if (!tomarCerrojo()) return { ejecutada: false, mensaje: 'Hay otro trabajo de abastecimiento en curso.', motivos: ['circuito_en_curso'] };
  const trabajo = iniciarTrabajo('descubrimiento', cond.clave);
  if (!trabajo) { soltarCerrojo(); return { ejecutada: false, mensaje: 'Hay un despliegue en curso: la ronda no empieza.', motivos: ['despliegue_en_curso'] }; }
  try {
    const politica = cond.politica;
    const d = politica.descubrimiento;
    const estado = leerEstadoDescubrimiento();
    const previos = leerCandidatosGuardados()?.candidatos ?? [];
    const filasCobertura = calcularCobertura({ politica, candidatos: previos, ahora }).subcategorias;
    if (estado.ronda?.clave !== cond.clave) {
      const filas = coberturaPorRaiz(previos, politica, ahora);
      const cobertura = Object.fromEntries(Object.entries(filas).map(([id, f]) => [id, f.publicados + f.admisibles]));
      const carencias = Object.fromEntries(filasCobertura.map((s) => [s.id, s.faltaBuscar]));
      const existentes = new Set(filasCobertura.filter((s) => s.existe).map((s) => s.id));
      const refrescos = gruposDeRefresco(previos, politica, ahora);
      const porComprobar = candidatosPorComprobar(previos, filasCobertura, politica, ahora);
      const reservadas = [...refrescos, ...porComprobar].reduce<Record<string, number>>((m, g) => { m[g.red] = (m[g.red] ?? 0) + 1; return m; }, {});
      estado.ronda = { clave: cond.clave, dia: cond.dia, empezada: ahora.toISOString(), terminada: null, plan: planificarRonda(politica, estado, cobertura, ahora, carencias, existentes, reservaPorSubcategoria(previos, filasCobertura, politica, ahora), reservadas), hechas: [], metricas: metricasVacias() };
      guardar(estado);
    }
    const ronda = estado.ronda!;
    const m = ronda.metricas;
    const conservar = publicadosEnCache();
    const oficiales = d.filtrosProveedor ? categoriasOficiales(previos, politica, ahora) : new Map<string, string>();
    if (!ronda.refresco) { await renovarCandidatos(ctx, politica, estado, ronda, gruposDeRefresco(previos, politica, ahora), ahora); guardar(estado); }
    if (!ronda.comprobacion) { await comprobarCandidatos(ctx, politica, estado, ronda, candidatosPorComprobar(previos, filasCobertura, politica, ahora), ahora); guardar(estado); }
    for (const q of ronda.plan) {
      if (ronda.hechas.includes(q.clave)) continue;
      if (leerEstado().estado.parada.activa) return { ejecutada: true, mensaje: 'Ronda interrumpida por la parada automática.', motivos: ['parada_automatica_activa'], ronda };
      const red = (estado.redes[q.red] ??= { erroresSeguidos: 0, pausadaHasta: null });
      if (red.pausadaHasta && Date.parse(red.pausadaHasta) > ahora.getTime()) { ronda.hechas.push(q.clave); continue; }
      const quedan = restanteDe(politica, q.red, ahora);
      if (quedan.global <= 0) { m.sinPresupuesto = true; break; }
      if (quedan.red <= 0) { m.sinPresupuesto = true; ronda.hechas.push(q.clave); continue; }
      const contador = nuevoContador(quedan.red);
      const { pagina, tamano } = paginaSiguiente(estado.consultas[q.clave], q.red, d.resultadosPorConsulta, ahora);
      let total: number | null = null;
      const cap = capacidadesDe(q.red);
      const oficial = cap.filtroCategoria && q.subcategoriaId ? oficiales.get(`${q.red}|${q.subcategoriaId}`) : undefined;
      const params: UnifiedSearchParams = { ...(q.termino ? { query: q.termino } : {}), limit: tamano, page: pagina, mercado: politica.mercados[0] ?? 'ES', uso: 'descubrimiento', alResponder: (i) => { total = i.total; },
        ...(d.filtrosProveedor && cap.filtroPrecio && politica.calidad.precioMinimo > 0 ? { minPrice: politica.calidad.precioMinimo } : {}), ...(oficial ? { category: oficial } : {}) };
      const conector = (ctx.conector ? ctx.conector(q.red) : getConnector(q.red)) as Parameters<typeof buscarConEstado>[0];
      const { productos, estado: resultado } = await conContador(contador, () => buscarConEstado(conector, params));
      if (contador.enviadas) {
        m.peticiones += contador.enviadas;
        registrarConsumoApi(q.red, contador.enviadas, { global: politica.presupuestoApiDiario, porRed: { [q.red]: quedan.limiteRed } }, ahora, 'descubrimiento');
      }
      m.consultas += 1;
      if (resultado.estado === 'ok' || resultado.estado === 'sin_resultados') {
        const fusion = fusionarEnCatalogoAfiliados(productos, { conservar, retencionDias: d.retencionDias, maximo: d.maxCache });
        if (!fusion.guardado) throw new Error(fusion.mensaje);
        m.recibidos += productos.length; m.nuevos += fusion.nuevos; m.actualizados += fusion.actualizados; m.retirados += fusion.retirados;
        const tras = trasPagina(estado.consultas[q.clave], { pagina, tamano, recibidos: productos.length, nuevos: fusion.nuevos, total }, q.red, d.paginasMaximas, ahora);
        estado.consultas[q.clave] = tras;
        (ronda.rendimiento ??= []).push({ clave: q.clave, pagina, encontrados: productos.length, nuevos: fusion.nuevos, nuncaVistos: 0, admisibles: 0, publicables: 0, ...(tras.motivoDescanso ? { descanso: tras.motivoDescanso } : {}), claves: fusion.clavesNuevas ?? [] });
        red.erroresSeguidos = 0; red.pausadaHasta = null; delete red.motivo;
      } else if (contador.bloqueadas) {
        m.sinPresupuesto = true; // se quedó sin presupuesto a mitad: no es un fallo de la red
      } else {
        m.errores.push({ red: q.red, termino: q.termino, motivo: `${resultado.estado}: ${resultado.motivo}`.slice(0, 200) });
        red.erroresSeguidos += 1; red.motivo = `${resultado.estado}: ${resultado.motivo}`.slice(0, 200);
        if (['sin_configurar', 'credenciales_rechazadas', 'sin_conector', 'mercado_no_soportado'].includes(resultado.estado)) red.pausadaHasta = SIN_FECHA;
        else if (red.erroresSeguidos >= d.erroresParaPausa) red.pausadaHasta = new Date(ahora.getTime() + d.pausaHoras * 3_600_000).toISOString();
      }
      ronda.hechas.push(q.clave); // sin reintento dentro de la misma ronda
      guardar(estado);          // punto de control
    }
    await cerrarRonda(estado, politica, ahora);
    guardar(estado);
    return { ejecutada: true, mensaje: `Ronda ${ronda.clave}: ${m.consultas} búsqueda(s), ${m.peticiones} petición(es), ${m.nuevos} producto(s) nuevo(s). No se ha importado nada.`, motivos: [], ronda };
  } finally {
    soltarCerrojo();
    trabajo.terminar();
  }
}

/** Renueva por id los candidatos que caducarían. Un fallo no retira nada ni gasta reintentos; todo sale del mismo presupuesto y del mismo cupo de la ronda. */
async function renovarCandidatos(ctx: ContextoDescubrimiento, politica: Politica, estado: EstadoDescubrimiento, ronda: Ronda, grupos: Array<{ red: string; ids: string[] }>, ahora: Date): Promise<void> {
  const r = { peticiones: 0, pedidos: 0, renovados: 0, precioCambiado: 0, sinRespuesta: 0 };
  ronda.refresco = r;
  for (const g of grupos) {
    const red = (estado.redes[g.red] ??= { erroresSeguidos: 0, pausadaHasta: null });
    if (red.erroresSeguidos || (red.pausadaHasta && Date.parse(red.pausadaHasta) > ahora.getTime())) continue; // red con fallos: que decida la búsqueda
    const quedan = restanteDe(politica, g.red, ahora);
    if (quedan.red <= 0) { ronda.metricas.sinPresupuesto = true; break; }
    const conector = (ctx.conector ? ctx.conector(g.red) : getConnector(g.red)) as { getProductDetails?: (ids: string[]) => Promise<Map<string, import('../networks/connectors/aliexpress').DetalleAliExpress>> } | undefined;
    if (typeof conector?.getProductDetails !== 'function') continue;
    const contador = nuevoContador(quedan.red);
    try {
      const detalles = await conContador(contador, () => conector.getProductDetails!(g.ids));
      const datos = new Map<string, RenovacionAnuncio>();
      // Sólo vale lo que llega con precio en euros y enlace de afiliado real; lo demás se queda como estaba.
      for (const [id, x] of detalles) if (x.price > 0 && x.currency === 'EUR' && x.hostAfiliado === 's.click.aliexpress.com' && x.enlaceAfiliado) datos.set(id, { precio: x.price, moneda: x.currency, precioOriginal: x.originalPrice, comision: x.comision, enlaceAfiliado: x.enlaceAfiliado, ventas: x.ventas, sku: x.skuId || undefined });
      const f = renovarEnCatalogoAfiliados(g.red, datos, ahora);
      r.pedidos += g.ids.length; r.renovados += f.renovados; r.precioCambiado += f.precioCambiado; r.sinRespuesta += g.ids.length - datos.size;
    } catch (error) {
      const motivo = String((error as Error)?.message ?? error).slice(0, 200);
      if (contador.bloqueadas) ronda.metricas.sinPresupuesto = true; // sin presupuesto a mitad: no es un fallo de la red
      else { ronda.metricas.errores.push({ red: g.red, termino: '(renovación por id)', motivo }); red.erroresSeguidos += 1; red.motivo = motivo; }
    }
    if (contador.enviadas) {
      r.peticiones += contador.enviadas; ronda.metricas.peticiones += contador.enviadas;
      registrarConsumoApi(g.red, contador.enviadas, { global: politica.presupuestoApiDiario, porRed: { [g.red]: quedan.limiteRed } }, ahora, 'descubrimiento');
    }
  }
}

const COMPRUEBA: Record<string, 'getSkuDetails' | 'getItemFacts'> = { aliexpress: 'getSkuDetails', ebay: 'getItemFacts' };

/** Los primeros del lote prioritario que aún no tienen una comprobación vigente ni verificación. Uno por petición, dentro del cupo de su red. */
export function candidatosPorComprobar(candidatos: Candidato[], filas: ReturnType<typeof calcularCobertura>['subcategorias'], politica: Politica, ahora = new Date()): Candidato[] {
  const d = politica.descubrimiento;
  if (!d.comprobacionesPorRonda) return [];
  const { sel, T } = priorizar({ filas, candidatos, productos: readProductsFromFile() as Array<Record<string, any>>, politica, ahora });
  const porClave = new Map(candidatos.map((c) => [c.clave, c]));
  const porRed: Record<string, number> = {};
  return sel.elegidos.map((x) => porClave.get(x.clave)!).filter((c) => d.redes[c.red] && COMPRUEBA[c.red] && T.get(c.clave)!.clase !== 'verificado' && soloFaltaVerificar(T.get(c.clave)!) && !comprobacionVigente(c, ahora))
    .filter((c) => (porRed[c.red] = (porRed[c.red] ?? 0) + 1) <= Math.floor((d.consultasPorRonda[c.red] ?? 0) / 2)).slice(0, d.comprobacionesPorRonda);
}

/** Pregunta a la API por los candidatos prioritarios y guarda lo que ha dicho. No publica, no retira y no sustituye la verificación de una persona. */
async function comprobarCandidatos(ctx: ContextoDescubrimiento, politica: Politica, estado: EstadoDescubrimiento, ronda: Ronda, lista: Candidato[], ahora: Date): Promise<void> {
  const r = { peticiones: 0, pedidos: 0, comprobados: 0, sinRespuesta: 0 };
  ronda.comprobacion = r;
  const cotizado = new Map((readAffiliateCatalog()?.products ?? []).filter((p: any) => p.skuCotizado).map((p: any) => [`${p.network}:${normalizeSourceId(String(p.externalId ?? ''))}`, String(p.skuCotizado)]));
  const noConcedidas = new Set<string>();
  for (const c of lista) {
    const red = (estado.redes[c.red] ??= { erroresSeguidos: 0, pausadaHasta: null });
    if (noConcedidas.has(c.red) || red.erroresSeguidos || (red.pausadaHasta && Date.parse(red.pausadaHasta) > ahora.getTime())) continue;
    const quedan = restanteDe(politica, c.red, ahora);
    if (quedan.red <= 0) { ronda.metricas.sinPresupuesto = true; break; }
    const conector = (ctx.conector ? ctx.conector(c.red) : getConnector(c.red)) as unknown as Partial<Record<'getSkuDetails' | 'getItemFacts', (id: string, pais: string) => Promise<unknown>>> | undefined;
    const metodo = COMPRUEBA[c.red];
    if (typeof conector?.[metodo] !== 'function') continue;
    const contador = nuevoContador(quedan.red);
    r.pedidos += 1;
    try {
      const datos = await conContador(contador, () => conector[metodo]!(c.sourceId, c.mercado ?? 'ES'));
      const dicho: Comprobacion | null = !datos ? null : c.red === 'ebay' ? comprobarEbay(c, datos as ArticuloEbay, ahora) : comprobarAliExpress(c, datos as VarianteAliExpress[], cotizado.get(`${c.red}:${normalizeSourceId(c.sourceId)}`) ?? null, ahora);
      if (dicho && [dicho.variante, dicho.existencias, dicho.condicion].some((h) => h.estado !== 'sin_respuesta') && anotarVerificacionEnCatalogo(c.red, c.sourceId, dicho as unknown as Record<string, unknown>, 'comprobacion').ok) r.comprobados += 1;
      else r.sinRespuesta += 1;
    } catch (error) {
      const motivo = String((error as Error)?.message ?? error).slice(0, 200);
      if (contador.bloqueadas) ronda.metricas.sinPresupuesto = true;
      else if (consultaNoConcedida(error)) { noConcedidas.add(c.red); r.sinRespuesta += 1; } // buscar en esa red sigue funcionando: no se pausa
      else { ronda.metricas.errores.push({ red: c.red, termino: '(comprobación)', motivo }); red.erroresSeguidos += 1; red.motivo = motivo; }
    }
    if (contador.enviadas) {
      r.peticiones += contador.enviadas; ronda.metricas.peticiones += contador.enviadas;
      registrarConsumoApi(c.red, contador.enviadas, { global: politica.presupuestoApiDiario, porRed: { [c.red]: quedan.limiteRed } }, ahora, 'descubrimiento');
    }
  }
}

/** Reparte el resultado de la ronda entre las búsquedas que lo trajeron y lo acumula en cada término. */
function anotarRendimiento(estado: EstadoDescubrimiento, ronda: Ronda, candidatos: Candidato[], politica: Politica, ahora: Date): void {
  const historial = leerHistorial();
  const porClave = new Map(candidatos.map((c) => [`${c.red}:${normalizeSourceId(c.sourceId)}`, c]));
  for (const f of ronda.rendimiento ?? []) {
    for (const k of f.claves ?? []) {
      const i = k.indexOf(':');
      const c = porClave.get(`${k.slice(0, i)}:${normalizeSourceId(k.slice(i + 1))}`);
      if (!c) continue;
      if (!historial[c.clave]) f.nuncaVistos += 1;
      if (veredictoDe(c, politica, ahora).veredicto !== 'admisible') continue;
      f.admisibles += 1;
      if (!motivosPublicacion(politica, c, ahora).length) f.publicables += 1;
    }
    delete f.claves;
    const a = estado.consultas[f.clave]?.acumulado;
    if (a) { a.admisibles += f.admisibles; a.publicables += f.publicables; }
  }
}

/** Evalúa lo descubierto, crea las categorías que lo justifiquen y guarda candidatos, historial y métricas. */
async function cerrarRonda(estado: EstadoDescubrimiento, politica: Politica, ahora: Date): Promise<void> {
  const ronda = estado.ronda!;
  try {
    const { candidatos } = await calcularCandidatos({ ahora, politica });
    if (politica.taxonomia.crearCategorias) ronda.categoriasCreadas = aplicarPlanTaxonomia(planTaxonomia(candidatos, politica, ahora)).creadas;
    guardarCandidatos(candidatos, { origen: 'descubrimiento', ronda: ronda.clave });
    anotarRendimiento(estado, ronda, candidatos, politica, ahora); // antes de anotar los hallazgos: necesita el historial previo
    const veredictos: Record<string, number> = {};
    const motivosRechazo: Record<string, number> = {};
    const hallazgos = candidatos.map((c) => {
      const v = veredictoDe(c, politica, ahora);
      veredictos[v.veredicto] = (veredictos[v.veredicto] ?? 0) + 1;
      if (v.veredicto === 'rechazado') for (const x of v.motivos.slice(0, 1)) motivosRechazo[x] = (motivosRechazo[x] ?? 0) + 1;
      return { clave: c.clave, veredicto: v.veredicto, motivos: v.motivos, precio: c.precio };
    });
    anotarHallazgos(hallazgos, ahora);
    ronda.veredictos = veredictos; ronda.motivosRechazo = motivosRechazo;
    for (const [id, fila] of Object.entries(coberturaPorRaiz(candidatos, politica, ahora))) estado.raicesSinValidos[id] = fila.admisibles ? 0 : (estado.raicesSinValidos[id] ?? 0) + 1;
  } catch (error) {
    ronda.error = String((error as Error)?.message ?? error).slice(0, 300);
    console.error('[Descubrimiento] No se pudo cerrar la ronda:', error);
  }
  ronda.terminada = new Date(ahora).toISOString();
  const { plan, hechas: _hechas, ...resumen } = ronda;
  for (const f of resumen.rendimiento ?? []) delete f.claves;
  // El detalle por búsqueda se guarda sólo de las últimas rondas; los totales, de todas.
  estado.rondas = [...estado.rondas, { ...resumen, planificadas: plan.length }].slice(-MAX_RONDAS).map((x, i, l) => (i < l.length - RONDAS_CON_DETALLE && x.rendimiento ? { ...x, rendimiento: undefined } : x));
}

/** Tick del programador: como mucho una ronda al día, a partir de la hora configurada. */
export async function tickDescubrimiento(ahora = new Date()): Promise<ResultadoRonda> {
  if (!descubrimientoGlobalActivo()) return { ejecutada: false, mensaje: 'Descubrimiento apagado.', motivos: ['interruptor_global_apagado:CATALOG_DISCOVERY_ENABLED'] };
  const { politica } = cargarPolitica();
  if (ahora.getUTCHours() < politica.descubrimiento.horaUTC) return { ejecutada: false, mensaje: `Antes de las ${politica.descubrimiento.horaUTC}:00 UTC.`, motivos: ['antes_de_hora'] };
  return ejecutarRonda({ ahora });
}

export function reanudarRed(red: string): { ok: boolean; mensaje: string } {
  const estado = leerEstadoDescubrimiento();
  if (!estado.redes[red]?.pausadaHasta) return { ok: false, mensaje: 'Esa red no está en pausa.' };
  estado.redes[red] = { erroresSeguidos: 0, pausadaHasta: null };
  guardar(estado);
  return { ok: true, mensaje: 'Red reanudada: volverá a consultarse en la próxima ronda.' };
}

/* ───────────────────────── Vista y entrega al importador JSON ───────────────────────── */
/** Última ronda búsqueda a búsqueda, y cuántos términos descansan por agotados o repetidos. */
export function resumenBusquedas(estado: EstadoDescubrimiento, ahora = new Date()) {
  const consultas = Object.values(estado.consultas);
  const descansan = consultas.filter((c) => c.descansaHasta && Date.parse(c.descansaHasta) > ahora.getTime());
  const ultima = [...estado.rondas].reverse().find((r) => r.rendimiento?.length);
  const filas = (ultima?.rendimiento ?? []).map((f) => { const [red, , termino] = f.clave.split('|'); return { ...f, red, termino: termino || '(catálogo completo)' }; })
    .sort((a, b) => b.publicables - a.publicables || b.admisibles - a.admisibles || b.nuevos - a.nuevos || a.clave.localeCompare(b.clave));
  return { usadas: consultas.length, descansan: descansan.length, dia: ultima?.dia ?? null, refresco: ultima?.refresco ?? null, filas };
}

export function vistaDescubrimiento(ahora = new Date()) {
  const cond = condicionesDescubrimiento(ahora);
  const politica = cond.politica;
  const estado = leerEstadoDescubrimiento();
  const guardados = leerCandidatosGuardados();
  const candidatos = guardados?.candidatos ?? [];
  const plan = planTaxonomia(candidatos, politica, ahora);
  const dudosos = candidatos
    .map((c) => ({ c, v: veredictoDe(c, politica, ahora) }))
    .filter((x) => x.v.veredicto === 'revision')
    .sort((a, b) => a.c.clave.localeCompare(b.c.clave));
  const rechazados = leerRechazados();
  const consumo = consumoApiDelDia(leerEstado().estado, cond.dia);
  return {
    activo: cond.puede,
    motivos: cond.motivos,
    interruptorGlobal: descubrimientoGlobalActivo(),
    politica: { descubrimiento: politica.descubrimiento, taxonomia: politica.taxonomia, ebayCampanaValidada: politica.ebayCampanaValidada, presupuestoApiDiario: politica.presupuestoApiDiario, existeCategorias: getCategories().length },
    consumo: { usadas: consumo.llamadas, presupuesto: politica.presupuestoApiDiario, porRed: consumo.porRed },
    candidatosGeneradosEn: guardados?.generadoEn ?? null,
    subcategorias: calcularCobertura({ politica, candidatos, ahora }),
    cobertura: Object.entries(coberturaPorRaiz(candidatos, politica, ahora)).map(([id, f]) => ({ id, ...f, rondasSinValidos: estado.raicesSinValidos[id] ?? 0 })),
    categoriasPorCrear: plan.crear,
    categoriasCercanas: plan.cercanas,
    redesEnPausa: Object.entries(estado.redes).filter(([, r]) => r.pausadaHasta && Date.parse(r.pausadaHasta) > ahora.getTime()).map(([red, r]) => ({ red, hasta: r.pausadaHasta === SIN_FECHA ? null : r.pausadaHasta, motivo: r.motivo ?? '' })),
    rondas: estado.rondas.slice(-10).reverse(),
    busquedas: resumenBusquedas(estado, ahora),
    revision: { total: dudosos.length, muestra: dudosos.slice(0, 10).map(({ c, v }) => ({ clave: c.clave, titulo: c.titulo, red: c.red, categoria: c.clasificacion?.categoriaId ?? null, confianza: c.clasificacion?.confianza ?? 'sin_clasificar', motivos: v.motivos.slice(0, 4) })) },
    rechazados: Object.entries(rechazados).slice(-20).reverse().map(([clave, r]) => ({ clave, ...r })),
  };
}

/**
 * Candidatos admisibles AHORA, listos para el importador JSON existente (POST /api/admin/json-import): un grupo por categoría de destino
 * con sus `records`. No importa nada. Los que aún no tienen categoría de destino se cuentan aparte.
 */
export async function paqueteImportacion(ahora = new Date()) {
  const { politica } = cargarPolitica();
  const { candidatos, cache } = await calcularCandidatos({ ahora, politica });
  const categorias = getCategories();
  const grupos = new Map<string, { target: { categoryId: string; subcategoryId?: string }; claves: string[]; records: Array<Record<string, unknown>> }>();
  let sinCategoria = 0;
  for (const c of candidatos) {
    if (!evaluarCandidato(politica, c, ahora).admitido) continue;
    const categoryId = idEnCatalogo(c.clasificacion!.categoriaId!, categorias);
    const subcategoryId = c.clasificacion?.subcategoriaId ? idEnCatalogo(c.clasificacion.subcategoriaId, categorias) : '';
    const destino = resolveImportTarget({ categoryId, subcategoryId }, categorias).target ?? resolveImportTarget({ categoryId }, categorias).target;
    if (!destino) { sinCategoria += 1; continue; }
    const k = `${destino.categoryId}|${destino.subcategoryId ?? ''}`;
    const g = grupos.get(k) ?? { target: { categoryId: destino.categoryId, ...(destino.subcategoryId ? { subcategoryId: destino.subcategoryId } : {}) }, claves: [], records: [] };
    g.claves.push(c.clave);
    g.records.push(registroDeImportacion(c, cache.get(c.clave) ?? {}));
    grupos.set(k, g);
  }
  // Las subcategorías con más carencia, primero.
  const falta = new Map(calcularCobertura({ politica, candidatos, ahora }).subcategorias.map((s) => [idEnCatalogo(s.id, categorias), s.falta]));
  const ordenados = [...grupos.values()].sort((a, b) => (falta.get(b.target.subcategoryId ?? '') ?? 0) - (falta.get(a.target.subcategoryId ?? '') ?? 0));
  return { generadoEn: ahora.toISOString(), formato: 'json-import', grupos: ordenados, sinCategoriaDeDestino: sinCategoria };
}
