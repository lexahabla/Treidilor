/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · PROGRAMADOR DIARIO (APAGADO por defecto)
 * ==============================================================================
 * Mismo patrón que `startOfferRefreshScheduler` (offerRefresh.ts): se arranca
 * desde `src/middleware.ts`, una sola vez, con temporizadores `unref`.
 *
 * Sin `CATALOG_AUTOIMPORT_ENABLED=true` ni `CATALOG_DISCOVERY_ENABLED=true` NO
 * crea ningún temporizador. Cada tick (30 min) ejecuta primero la etapa de
 * DESCUBRIMIENTO (descubrimiento.ts, con sus propias condiciones; nunca
 * importa) y después el circuito, que sólo corre si:
 *   - la política existe, es válida y tiene `autoimportacion` y
 *     `autopublicacion` en true;
 *   - no hay parada automática (ni estado ilegible);
 *   - es la hora configurada o posterior (`horaEjecucionUTC`, 6 UTC);
 *   - el lote del día aún no existe (como mucho UNO al día: clave
 *     `abast-AAAAMMDD`), hay presupuesto de API y cupo en el escalón;
 *   - no hay otro circuito ni «Construir catálogo»/pipeline en marcha.
 * Todo lo comprueba `condicionesCircuito`; el programador no decide nada más.
 * ==============================================================================
 */
import { autoimportacionGlobalActiva, cargarPolitica, limiteDeEscalon } from './politica';
import { condicionesCircuito, ejecutarCircuito, type Condiciones, type ResultadoCircuito } from './circuito';
import { conOrigen, leerEstado } from './estado';
import { escalonEfectivo } from './escalones';
import { importadosEnDia } from './lotes';
import { descubrimientoGlobalActivo, tickDescubrimiento } from './descubrimiento';
import { tickMotor } from '../comercio/motor';
import { tickMantenimiento } from '../comercio/mantenimiento';

const TICK_MS = 30 * 60_000;
const RETRASO_INICIAL_MS = 5 * 60_000;
let iniciado = false;

export interface EstadoProgramador {
  /** Temporizadores creados en este proceso. */
  iniciado: boolean;
  /** El programador ejecutaría el circuito hoy si llegara su hora. */
  activo: boolean;
  motivos: string[];
  horaEjecucionUTC: number;
  escalon: { numero: number; limiteDiario: number };
  limiteEfectivo: number;
  importadosHoy: number;
  condiciones: Condiciones;
}

/** Estado del programador (para el panel y la API; no escribe). */
export function estadoProgramador(ahora = new Date()): EstadoProgramador {
  const { politica } = cargarPolitica();
  const condiciones = condicionesCircuito(ahora);
  const numero = escalonEfectivo(politica, leerEstado().estado);
  const limiteEscalon = limiteDeEscalon(politica, numero);
  const motivos = [...condiciones.motivos];
  const limiteEfectivo = Math.min(politica.limiteDiario, limiteEscalon);
  if (limiteEfectivo <= 0) motivos.push('limite_diario_cero');
  return {
    iniciado,
    activo: motivos.length === 0,
    motivos,
    horaEjecucionUTC: politica.horaEjecucionUTC,
    escalon: { numero, limiteDiario: limiteEscalon },
    limiteEfectivo,
    importadosHoy: importadosEnDia(condiciones.dia),
    condiciones,
  };
}

/** Un tick: ejecuta el circuito sólo si todas las condiciones y la hora lo permiten. */
export async function tickProgramador(ahora = new Date()): Promise<ResultadoCircuito | { ejecutado: false; resultado: 'esperando'; mensaje: string }> {
  const { politica } = cargarPolitica();
  const cond = condicionesCircuito(ahora);
  if (!cond.puede) return { ejecutado: false, resultado: 'esperando', mensaje: `Sin ejecutar: ${cond.motivos.join(', ')}.` };
  if (ahora.getUTCHours() < politica.horaEjecucionUTC) return { ejecutado: false, resultado: 'esperando', mensaje: `Antes de las ${politica.horaEjecucionUTC}:00 UTC.` };
  return ejecutarCircuito({ ahora, actor: 'programador' });
}

/** Arranque desde el middleware: NO hace nada sin `CATALOG_AUTOIMPORT_ENABLED=true`. */
export function startAbastecimientoScheduler(): void {
  if (iniciado) return;
  if (!autoimportacionGlobalActiva() && !descubrimientoGlobalActivo()) return;
  iniciado = true;
  const tick = async () => {
    try {
      if (descubrimientoGlobalActivo()) {
        const d = await conOrigen('programado', 'descubrimiento', () => tickDescubrimiento());
        if (d.ejecutada) console.log(`[Descubrimiento] ${d.mensaje}`);
      }
    } catch (error) {
      console.error('[Descubrimiento] Tick falló:', error);
    }
    try {
      if (descubrimientoGlobalActivo()) {
        const m = await tickMotor();
        if (m.ejecutado) console.log(`[Motor comercial] ${m.mensaje}`);
      }
    } catch (error) {
      console.error('[Motor comercial] Tick falló:', error);
    }
    try {
      if (descubrimientoGlobalActivo()) {
        const m = await tickMantenimiento();
        if (m.ejecutado) console.log(`[Mantenimiento] ${m.mensaje}`);
      }
    } catch (error) {
      console.error('[Mantenimiento] Tick falló:', error);
    }
    try {
      const r = await conOrigen('programado', 'circuito', () => tickProgramador());
      if (r.ejecutado) console.log(`[Abastecimiento] ${r.mensaje}`);
    } catch (error) {
      console.error('[Abastecimiento] Tick del programador falló:', error);
    }
  };
  setTimeout(() => void tick(), RETRASO_INICIAL_MS).unref?.();
  setInterval(() => void tick(), TICK_MS).unref?.();
}

/** Sólo pruebas: ¿se crearon temporizadores? */
export const programadorIniciado = () => iniciado;
