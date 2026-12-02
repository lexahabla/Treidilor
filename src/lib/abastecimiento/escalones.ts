/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · ESCALONES (crecimiento gradual del volumen)
 * ==============================================================================
 * Piloto 5 → escalón 2 hasta 10 → escalón 3 hasta 25 → escalón 4 hasta 50
 * productos nuevos al día (`politica.escalones`). El escalón actual vive en
 * `abastecimiento-estado.json`; el límite efectivo de un lote es
 * min(limiteDiario de la política, límite del escalón).
 *
 * PROMOCIÓN al escalón siguiente sólo si se cumplen TODOS los criterios
 * verificables sobre la ventana de los últimos N lotes del escalón actual
 * (`politica.criteriosPromocion`):
 *   - lotes suficientes en la ventana;
 *   - tasa de lotes fallidos ≤ umbral;
 *   - duplicados creados ≤ umbral (0);
 *   - verificación de integridad correcta en todos los lotes;
 *   - atribución de afiliado verificada ≥ umbral (100 %);
 *   - lotes revertidos ≤ umbral (0);
 *   - días de estabilidad sin paradas;
 *   - sin parada activa;
 *   - el escalón siguiente está PERMITIDO por el propietario (`escalonMaximo`;
 *     por defecto 1 = sólo piloto, así que cualquier subida queda como
 *     PROPUESTA de configuración).
 * Un lote sin registro de verificación (p. ej. el lote V4 manual) no cuenta
 * como verificado: nunca se presume la integridad.
 * ==============================================================================
 */
import { actualizarEstado, leerEstado, type EstadoAutomatizacion } from './estado';
import { cargarPolitica, limiteDeEscalon } from './politica';
import { leerLotes } from './registroLotes';
import type { Lote, Politica } from './tipos';

export interface CriterioEvaluado {
  id: string;
  etiqueta: string;
  requerido: string;
  actual: string;
  ok: boolean;
}

export interface EvaluacionPromocion {
  escalonActual: { numero: number; id: string; limiteDiario: number };
  siguiente: { numero: number; id: string; limiteDiario: number } | null;
  /** El propietario permite subir a `siguiente` (escalonMaximo). */
  permitidoPorConfiguracion: boolean;
  /** Se cumplen todos los criterios verificables (independiente del permiso). */
  criteriosCumplidos: boolean;
  /** Promoción posible ahora mismo (criterios + permiso). */
  promocionPosible: boolean;
  criterios: CriterioEvaluado[];
  lotesEnVentana: string[];
}

const DIA_MS = 86_400_000;
const pct = (n: number) => `${Math.round(n * 1000) / 10} %`;

export function escalonEfectivo(politica: Politica, estado: EstadoAutomatizacion): number {
  return Math.max(1, Math.min(estado.escalon.actual, politica.escalonMaximo, politica.escalones.length));
}

/** Evaluación PURA de los criterios de promoción. */
export function evaluarPromocion(politica: Politica, estado: EstadoAutomatizacion, lotes: Lote[], ahora = new Date()): EvaluacionPromocion {
  const numero = escalonEfectivo(politica, estado);
  const actual = { numero, id: politica.escalones[numero - 1]?.id ?? 'piloto', limiteDiario: limiteDeEscalon(politica, numero) };
  const sig = politica.escalones[numero] ? { numero: numero + 1, id: politica.escalones[numero].id, limiteDiario: politica.escalones[numero].limiteDiario } : null;
  const c = politica.criteriosPromocion;
  const desde = estado.escalon.desde ? Date.parse(estado.escalon.desde) : Number.NEGATIVE_INFINITY;
  const delEscalon = lotes
    .filter((l) => l.origen === 'abastecimiento' && Date.parse(l.creadoEn) >= desde)
    .sort((a, b) => a.creadoEn.localeCompare(b.creadoEn));
  const ventana = delEscalon.slice(-c.ventanaLotes);
  const registros = new Map(estado.integridad.map((r) => [r.lote, r]));

  const criterios: CriterioEvaluado[] = [];
  const add = (id: string, etiqueta: string, requerido: string, actualTxt: string, ok: boolean) => criterios.push({ id, etiqueta, requerido, actual: actualTxt, ok });

  add('lotes', 'Lotes evaluados en el escalón', `≥ ${c.ventanaLotes}`, String(ventana.length), ventana.length >= c.ventanaLotes);
  const fallidos = ventana.filter((l) => l.estado === 'fallido').length;
  const tasa = ventana.length ? fallidos / ventana.length : 0;
  add('errores', 'Tasa de lotes con error', `≤ ${pct(c.tasaErrorMaxima)}`, ventana.length ? pct(tasa) : 'sin lotes', ventana.length > 0 && tasa <= c.tasaErrorMaxima);
  const duplicados = ventana.reduce((n, l) => n + (registros.get(l.clave)?.duplicadosCreados ?? 0), 0);
  add('duplicados', 'Duplicados creados', `≤ ${c.duplicadosMaximos}`, String(duplicados), duplicados <= c.duplicadosMaximos);
  const sinVerificar = ventana.filter((l) => !registros.get(l.clave)?.ok).length;
  add('integridad', 'Lotes con integridad verificada', c.integridadObligatoria ? 'todos' : 'no obligatoria',
    `${ventana.length - sinVerificar} de ${ventana.length}`, !c.integridadObligatoria || (ventana.length > 0 && sinVerificar === 0));
  const atrib = ventana.reduce((a, l) => { const r = registros.get(l.clave); return { v: a.v + (r?.atribucion.verificadas ?? 0), t: a.t + (r?.atribucion.total ?? 0) }; }, { v: 0, t: 0 });
  add('atribucion', 'Atribución de afiliado verificada', `≥ ${pct(c.atribucionMinima)}`, atrib.t ? `${pct(atrib.v / atrib.t)} (${atrib.v}/${atrib.t})` : 'sin fichas verificadas', atrib.t > 0 && atrib.v / atrib.t >= c.atribucionMinima);
  const revertidos = ventana.filter((l) => l.estado === 'revertido' || l.estado === 'revertido_parcial').length;
  add('revertidos', 'Lotes revertidos', `≤ ${c.lotesRevertidosMaximos}`, String(revertidos), revertidos <= c.lotesRevertidosMaximos);
  // Estabilidad: desde lo MÁS reciente entre el inicio del escalón, el primer lote evaluado y la última parada.
  const ultimaParada = estado.historialParadas.length ? Date.parse(estado.historialParadas[estado.historialParadas.length - 1].hasta) : Number.NEGATIVE_INFINITY;
  const inicio = Math.max(Number.isFinite(desde) ? desde : Number.NEGATIVE_INFINITY, ventana.length ? Date.parse(ventana[0].creadoEn) : ahora.getTime(), ultimaParada);
  const dias = Number.isFinite(inicio) ? Math.floor((ahora.getTime() - inicio) / DIA_MS) : 0;
  add('estabilidad', 'Días estables sin paradas', `≥ ${c.diasEstabilidad}`, String(Math.max(0, dias)), dias >= c.diasEstabilidad);
  add('parada', 'Sin parada automática activa', 'sin parada', estado.parada.activa ? 'PARADA' : 'sin parada', !estado.parada.activa);

  const criteriosCumplidos = Boolean(sig) && criterios.every((x) => x.ok);
  const permitidoPorConfiguracion = Boolean(sig) && sig!.numero <= politica.escalonMaximo;
  return {
    escalonActual: actual, siguiente: sig, permitidoPorConfiguracion, criteriosCumplidos,
    promocionPosible: criteriosCumplidos && permitidoPorConfiguracion,
    criterios, lotesEnVentana: ventana.map((l) => l.clave),
  };
}

/** Evaluación con los datos reales (política, estado y lotes del disco). */
export function evaluarPromocionActual(ahora = new Date(), politica?: Politica): EvaluacionPromocion {
  return evaluarPromocion(politica ?? cargarPolitica().politica, leerEstado().estado, leerLotes(), ahora);
}

/**
 * Sube UN escalón si (y sólo si) los criterios se cumplen y el propietario lo permite. Nunca se fuerza.
 * Con la política con errores no promueve (falla cerrada).
 */
export function promoverEscalon(actor: string, ahora = new Date(), politicaCtx?: Politica): { ok: boolean; mensaje: string; evaluacion: EvaluacionPromocion } {
  const cargada = politicaCtx ? { politica: politicaCtx, errores: [] as string[] } : cargarPolitica();
  const evaluacion = evaluarPromocion(cargada.politica, leerEstado().estado, leerLotes(), ahora);
  if (cargada.errores.length) return { ok: false, mensaje: 'La política tiene errores: no se promueve.', evaluacion };
  if (!evaluacion.siguiente) return { ok: false, mensaje: 'Ya está en el último escalón.', evaluacion };
  if (!evaluacion.criteriosCumplidos) return { ok: false, mensaje: 'No se cumplen todos los criterios de promoción.', evaluacion };
  if (!evaluacion.permitidoPorConfiguracion) {
    return { ok: false, mensaje: `Criterios cumplidos: PROPUESTA de subir a «${evaluacion.siguiente.id}» (${evaluacion.siguiente.limiteDiario}/día). Requiere que la política permita escalonMaximo ≥ ${evaluacion.siguiente.numero}.`, evaluacion };
  }
  const en = ahora.toISOString();
  const de = evaluacion.escalonActual.numero;
  actualizarEstado((e) => {
    e.escalon.historial.push({ en, de, a: de + 1, actor, motivo: 'criterios_cumplidos' });
    e.escalon.actual = de + 1;
    e.escalon.desde = en;
  });
  return { ok: true, mensaje: `Escalón ${de} → ${de + 1} (${evaluacion.siguiente.limiteDiario}/día).`, evaluacion };
}
