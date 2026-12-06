/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · ESTADO DE LA AUTOMATIZACIÓN (parada automática)
 * ==============================================================================
 * `abastecimiento-estado.json` (carpeta de datos, escritura atómica + `.bak`):
 *   - parada: cortacircuitos. Activa ⇒ NINGÚN lote real se ejecuta (ni el
 *     programador, ni `ejecutarLote('real')`) hasta que un administrador lo
 *     REANUDE expresamente (API con sesión de admin + CSRF, o token).
 *   - escalón actual (1 = piloto) y su historial de promociones;
 *   - consumo diario de llamadas externas (presupuesto de API);
 *   - ejecuciones del circuito, verificaciones de integridad por lote y
 *     alertas de la supervisión de productos incorporados.
 *
 * FALLA CERRADA: si el archivo existe pero no se puede leer (JSON roto), se
 * considera PARADO con el motivo `estado_ilegible` (no se recurre a la copia
 * `.bak`: podría ser anterior a una parada). Si no existe, el estado inicial es
 * «sin parada, escalón piloto»; aun así nada se ejecuta mientras el
 * interruptor global y la política sigan apagados.
 * ==============================================================================
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import { dataFile } from '../paths';
import { escribirJson } from './almacen';

export const ARCHIVO_ESTADO = 'abastecimiento-estado.json';
const MAX_HISTORIAL = 50;
const MAX_EJECUCIONES = 60;
const MAX_INTEGRIDAD = 100;
const MAX_ALERTAS = 300;

export interface MotivoParada {
  /** Código estable: error_motor, integridad, duplicados, atribucion, anomalia_precio, exceso_revision, presupuesto_api, manual… */
  codigo: string;
  detalle: string;
  en: string;
  lote?: string;
}

export interface ComprobacionIntegridad {
  id: string;
  ok: boolean;
  detalle: string;
  /** true ⇒ el lote corrompió o publicó algo indebido: se REVIERTE además de parar. */
  grave: boolean;
}

export interface RegistroIntegridad {
  lote: string;
  en: string;
  ok: boolean;
  creados: number;
  duplicadosCreados: number;
  atribucion: { verificadas: number; total: number };
  comprobaciones: ComprobacionIntegridad[];
  /** Resultado de la reversión automática (si la hubo). */
  revertido: boolean;
}

export type ResultadoEjecucion = 'aplicado' | 'sin_cambios' | 'bloqueado' | 'parada' | 'revertido' | 'error';

export interface EjecucionCircuito {
  dia: string;
  en: string;
  actor: string;
  resultado: ResultadoEjecucion;
  mensaje: string;
  lote?: string;
  creados?: number;
  motivos?: string[];
}

export type GravedadAlerta = 'aviso' | 'info';

export interface AlertaSupervision {
  productId: string;
  lote: string;
  tipo: string;
  gravedad: GravedadAlerta;
  detalle: string;
}

export interface EstadoAutomatizacion {
  version: 1;
  parada: { activa: boolean; motivos: MotivoParada[]; desde: string | null; reanudadaEn: string | null; reanudadaPor: string | null };
  historialParadas: Array<{ desde: string | null; hasta: string; motivos: MotivoParada[]; reanudadaPor: string; nota: string }>;
  escalon: { actual: number; desde: string | null; historial: Array<{ en: string; de: number; a: number; actor: string; motivo: string }> };
  consumoApi: { dia: string | null; llamadas: number; porRed: Record<string, number>; porOrigen: Record<OrigenConsumo, number>; porTarea: Record<string, number> };
  ejecuciones: EjecucionCircuito[];
  integridad: RegistroIntegridad[];
  supervision: { en: string | null; revisados: number; alertas: AlertaSupervision[] };
  actualizadoEn: string | null;
}

export function estadoInicial(): EstadoAutomatizacion {
  return {
    version: 1,
    parada: { activa: false, motivos: [], desde: null, reanudadaEn: null, reanudadaPor: null },
    historialParadas: [],
    escalon: { actual: 1, desde: null, historial: [] },
    consumoApi: { dia: null, llamadas: 0, porRed: {}, porOrigen: { programado: 0, manual: 0 }, porTarea: {} },
    ejecuciones: [],
    integridad: [],
    supervision: { en: null, revisados: 0, alertas: [] },
    actualizadoEn: null,
  };
}

const esObj = (v: unknown): v is Record<string, any> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Normaliza un estado leído (campos ausentes → iniciales). Devuelve null si la forma no es válida. */
function normalizar(raw: unknown): EstadoAutomatizacion | null {
  if (!esObj(raw) || raw.version !== 1 || !esObj(raw.parada) || typeof raw.parada.activa !== 'boolean') return null;
  const base = estadoInicial();
  const escalonActual = esObj(raw.escalon) && Number.isInteger(raw.escalon.actual) && raw.escalon.actual >= 1 ? raw.escalon.actual : 1;
  return {
    ...base,
    ...raw,
    parada: { ...base.parada, ...raw.parada, motivos: Array.isArray(raw.parada.motivos) ? raw.parada.motivos : [] },
    historialParadas: Array.isArray(raw.historialParadas) ? raw.historialParadas : [],
    escalon: { ...base.escalon, ...(esObj(raw.escalon) ? raw.escalon : {}), actual: escalonActual, historial: Array.isArray(raw.escalon?.historial) ? raw.escalon.historial : [] },
    consumoApi: esObj(raw.consumoApi) ? { ...base.consumoApi, ...raw.consumoApi, porRed: esObj(raw.consumoApi.porRed) ? raw.consumoApi.porRed : {}, porOrigen: { programado: Number(raw.consumoApi.porOrigen?.programado) || 0, manual: Number(raw.consumoApi.porOrigen?.manual) || 0 }, porTarea: esObj(raw.consumoApi.porTarea) ? raw.consumoApi.porTarea : {} } : base.consumoApi,
    ejecuciones: Array.isArray(raw.ejecuciones) ? raw.ejecuciones : [],
    integridad: Array.isArray(raw.integridad) ? raw.integridad : [],
    supervision: esObj(raw.supervision) ? { ...base.supervision, ...raw.supervision, alertas: Array.isArray(raw.supervision.alertas) ? raw.supervision.alertas : [] } : base.supervision,
  } as EstadoAutomatizacion;
}

export interface LecturaEstado {
  estado: EstadoAutomatizacion;
  existe: boolean;
  /** false ⇒ el archivo existe pero está dañado: se trata como PARADO. */
  legible: boolean;
}

/** Lee el estado (falla cerrada si está dañado). */
export function leerEstado(): LecturaEstado {
  const ruta = dataFile(ARCHIVO_ESTADO);
  if (!fs.existsSync(ruta)) return { estado: estadoInicial(), existe: false, legible: true };
  let normal: EstadoAutomatizacion | null = null;
  try { normal = normalizar(JSON.parse(fs.readFileSync(ruta, 'utf-8').replace(/^﻿/, ''))); } catch { normal = null; }
  if (normal) return { estado: normal, existe: true, legible: true };
  const ahora = new Date().toISOString();
  const estado = estadoInicial();
  estado.parada = { activa: true, motivos: [{ codigo: 'estado_ilegible', detalle: `${ARCHIVO_ESTADO} está dañado: se considera PARADO hasta reanudar.`, en: ahora }], desde: ahora, reanudadaEn: null, reanudadaPor: null };
  return { estado, existe: true, legible: false };
}

/** ¿Hay una parada activa (o el estado es ilegible)? */
export function paradaActiva(): { activa: boolean; motivos: MotivoParada[] } {
  const { estado } = leerEstado();
  return { activa: estado.parada.activa, motivos: estado.parada.motivos };
}

/**
 * Modifica el estado con una función y lo guarda (atómico). Si el archivo es ilegible, se parte del estado
 * PARADO que devuelve `leerEstado` (la mutación no puede «despararlo» salvo `reanudar`).
 */
export function actualizarEstado(mutar: (e: EstadoAutomatizacion) => void): EstadoAutomatizacion {
  const { estado } = leerEstado();
  mutar(estado);
  estado.historialParadas = estado.historialParadas.slice(-MAX_HISTORIAL);
  estado.ejecuciones = estado.ejecuciones.slice(-MAX_EJECUCIONES);
  estado.integridad = estado.integridad.slice(-MAX_INTEGRIDAD);
  estado.supervision.alertas = estado.supervision.alertas.slice(0, MAX_ALERTAS);
  estado.escalon.historial = estado.escalon.historial.slice(-MAX_HISTORIAL);
  estado.actualizadoEn = new Date().toISOString();
  escribirJson(ARCHIVO_ESTADO, estado);
  return estado;
}

/** Activa la parada automática (acumula motivos si ya estaba parada). */
export function detener(motivos: Array<Omit<MotivoParada, 'en'> & { en?: string }>): EstadoAutomatizacion {
  const ahora = new Date().toISOString();
  return actualizarEstado((e) => {
    if (!e.parada.activa) e.parada = { activa: true, motivos: [], desde: ahora, reanudadaEn: null, reanudadaPor: null };
    for (const m of motivos) e.parada.motivos.push({ ...m, en: m.en ?? ahora });
  });
}

/**
 * Reanuda tras una parada: SÓLO por una acción expresa de un administrador. Conserva la parada en el historial.
 * Reanudar no sube de escalón ni enciende nada: el circuito sigue exigiendo interruptor global + política.
 */
export function reanudar(actor: string, nota = ''): { ok: boolean; mensaje: string; estado: EstadoAutomatizacion } {
  const lectura = leerEstado();
  if (!lectura.estado.parada.activa) return { ok: false, mensaje: 'No hay ninguna parada activa.', estado: lectura.estado };
  const ahora = new Date().toISOString();
  const estado = actualizarEstado((e) => {
    e.historialParadas.push({ desde: e.parada.desde, hasta: ahora, motivos: e.parada.motivos, reanudadaPor: actor, nota: nota.slice(0, 500) });
    e.parada = { activa: false, motivos: [], desde: null, reanudadaEn: ahora, reanudadaPor: actor };
  });
  return { ok: true, mensaje: lectura.legible ? 'Automatización reanudada.' : 'Estado dañado sustituido por uno nuevo y automatización reanudada.', estado };
}

/* ───────────────────────── PRESUPUESTO DE API ───────────────────────── */

/** Consumo del día (se reinicia al cambiar de día UTC). */
export function consumoApiDelDia(e: EstadoAutomatizacion, dia: string): { llamadas: number; porRed: Record<string, number>; porOrigen: Record<OrigenConsumo, number>; porTarea: Record<string, number> } {
  return e.consumoApi.dia === dia
    ? { llamadas: e.consumoApi.llamadas, porRed: e.consumoApi.porRed, porOrigen: e.consumoApi.porOrigen, porTarea: e.consumoApi.porTarea }
    : { llamadas: 0, porRed: {}, porOrigen: { programado: 0, manual: 0 }, porTarea: {} };
}

/* ───────────── Reserva de llamadas para lo programado ─────────────
 * El presupuesto diario es UNO, pero una parte (`reservaProgramadaApi`) sólo puede gastarla el descubrimiento, el ciclo
 * comercial y el mantenimiento que lanza el programador. Una ejecución manual (panel, API, scripts) usa únicamente lo que
 * quede libre una vez descontada la parte de la reserva que lo programado aún no ha gastado. */
export type OrigenConsumo = 'programado' | 'manual';
const contexto = new AsyncLocalStorage<{ origen: OrigenConsumo; tarea: string }>();
/** Ejecuta `fn` marcando todo el consumo que haga (también el asíncrono) con este origen y tarea. */
export const conOrigen = <T,>(origen: OrigenConsumo, tarea: string, fn: () => T): T => contexto.run({ origen, tarea }, fn);
/** Sin marca, el consumo es MANUAL: lo programado tiene que declararse. */
export const origenActual = (): { origen: OrigenConsumo; tarea: string } => contexto.getStore() ?? { origen: 'manual', tarea: 'manual' };
export const RESERVA_PROGRAMADA_POR_DEFECTO = 70;

export interface LimitesApi { presupuestoApiDiario: number; reservaProgramadaApi?: number }
/** Llamadas que el origen actual todavía puede hacer hoy. */
export function restanteParaOrigen(limites: LimitesApi, ahora = new Date(), origen: OrigenConsumo = origenActual().origen): number {
  const c = consumoApiDelDia(leerEstado().estado, ahora.toISOString().slice(0, 10));
  const total = Math.max(0, limites.presupuestoApiDiario);
  const libre = Math.max(0, total - c.llamadas);
  if (origen === 'programado') return libre;
  const reserva = Math.min(total, Math.max(0, limites.reservaProgramadaApi ?? 0));
  return Math.max(0, libre - Math.max(0, reserva - c.porOrigen.programado));
}
export const hayPresupuestoPara = (limites: LimitesApi, llamadas = 1, ahora = new Date()): boolean => restanteParaOrigen(limites, ahora) >= llamadas;

/**
 * Registra llamadas EXTERNAS (descubrimiento futuro). Hoy el circuito sólo usa la caché y no llama a nada.
 * Si se supera el presupuesto diario (global o de la red), se activa la parada `presupuesto_api`.
 */
export function registrarConsumoApi(red: string, llamadas: number, limites: { global: number; porRed?: Record<string, number | undefined> }, ahora = new Date(), tarea?: string): { dentro: boolean } {
  const { origen, tarea: tareaDelContexto } = origenActual();
  const dia = ahora.toISOString().slice(0, 10);
  let dentro = true;
  const estado = actualizarEstado((e) => {
    if (e.consumoApi.dia !== dia) e.consumoApi = { dia, llamadas: 0, porRed: {}, porOrigen: { programado: 0, manual: 0 }, porTarea: {} };
    e.consumoApi.llamadas += llamadas;
    e.consumoApi.porOrigen[origen] = (e.consumoApi.porOrigen[origen] ?? 0) + llamadas;
    const clave = `${origen}:${tarea ?? tareaDelContexto}`;
    e.consumoApi.porTarea[clave] = (e.consumoApi.porTarea[clave] ?? 0) + llamadas;
    e.consumoApi.porRed[red] = (e.consumoApi.porRed[red] ?? 0) + llamadas;
    const limRed = limites.porRed?.[red];
    dentro = e.consumoApi.llamadas <= limites.global && (typeof limRed !== 'number' || e.consumoApi.porRed[red] <= limRed);
  });
  if (!dentro) detener([{ codigo: 'presupuesto_api', detalle: `Consumo de API del día superado (${estado.consumoApi.llamadas} llamadas; presupuesto ${limites.global}).` }]);
  return { dentro };
}
