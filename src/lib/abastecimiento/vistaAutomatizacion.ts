/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · VISTA DE LA AUTOMATIZACIÓN (panel y API, sólo lectura)
 * ==============================================================================
 * Reúne, sin escribir nada, lo que el panel y la API de automatización deben
 * mostrar: programador (encendido/apagado y POR QUÉ), escalón y progreso de los
 * criterios del siguiente, parada (motivos), últimos lotes con su verificación
 * de integridad, alertas de la supervisión, límites diarios, presupuesto de API
 * y autopublicación (DESACTIVADA salvo `true` explícito en la política).
 * Datos reales únicamente: lo que no existe se devuelve vacío o null.
 * ==============================================================================
 */
import { cargarPolitica, autoimportacionGlobalActiva } from './politica';
import { consumoApiDelDia, leerEstado, type AlertaSupervision, type EjecucionCircuito, type MotivoParada, type RegistroIntegridad } from './estado';
import { evaluarPromocion, type EvaluacionPromocion } from './escalones';
import { estadoProgramador, programadorIniciado } from './programador';
import { leerLotes } from './registroLotes';
import { pesosComerciales, type PesosComerciales } from './retroalimentacion';

export interface FilaLoteIntegridad {
  clave: string;
  dia: string;
  estado: string;
  creados: number;
  revision: number;
  integridad: 'correcta' | 'fallida' | 'sin_verificar';
  detalle: string;
  revertidoAutomaticamente: boolean;
}

export interface VistaAutomatizacion {
  generadoEn: string;
  programador: { iniciado: boolean; activo: boolean; motivos: string[]; horaEjecucionUTC: number };
  interruptorGlobal: boolean;
  politica: { existe: boolean; errores: string[]; autoimportacion: boolean; autopublicacion: boolean; limiteDiario: number; escalonMaximo: number; promocionAutomatica: boolean };
  autopublicacion: 'ACTIVADA' | 'DESACTIVADA';
  estadoLegible: boolean;
  parada: { activa: boolean; motivos: MotivoParada[]; desde: string | null; reanudadaEn: string | null; reanudadaPor: string | null };
  historialParadas: number;
  escalones: Array<{ numero: number; id: string; limiteDiario: number; actual: boolean; permitido: boolean }>;
  promocion: EvaluacionPromocion;
  limites: { limiteEfectivo: number; importadosHoy: number; dia: string };
  presupuestoApi: { presupuesto: number; usadas: number; porRed: Record<string, number>; nota: string };
  ejecuciones: EjecucionCircuito[];
  lotes: FilaLoteIntegridad[];
  supervision: { en: string | null; revisados: number; alertas: AlertaSupervision[]; avisos: number };
  retroalimentacion: PesosComerciales;
}

export function vistaAutomatizacion(ahora = new Date()): VistaAutomatizacion {
  const { politica, errores, existe } = cargarPolitica();
  const lectura = leerEstado();
  const estado = lectura.estado;
  const prog = estadoProgramador(ahora);
  const lotes = leerLotes();
  const integridadPorLote = new Map<string, RegistroIntegridad>(estado.integridad.map((r) => [r.lote, r]));
  const consumo = consumoApiDelDia(estado, prog.condiciones.dia);
  const autopub = politica.autopublicacion === true && existe && errores.length === 0;
  return {
    generadoEn: ahora.toISOString(),
    programador: { iniciado: programadorIniciado(), activo: prog.activo, motivos: prog.motivos, horaEjecucionUTC: prog.horaEjecucionUTC },
    interruptorGlobal: autoimportacionGlobalActiva(),
    politica: {
      existe, errores, autoimportacion: politica.autoimportacion, autopublicacion: politica.autopublicacion,
      limiteDiario: politica.limiteDiario, escalonMaximo: politica.escalonMaximo, promocionAutomatica: politica.promocionAutomatica,
    },
    autopublicacion: autopub ? 'ACTIVADA' : 'DESACTIVADA',
    estadoLegible: lectura.legible,
    parada: estado.parada,
    historialParadas: estado.historialParadas.length,
    escalones: politica.escalones.map((e, i) => ({ numero: i + 1, id: e.id, limiteDiario: e.limiteDiario, actual: i + 1 === prog.escalon.numero, permitido: i + 1 <= politica.escalonMaximo })),
    promocion: evaluarPromocion(politica, estado, lotes, ahora),
    limites: { limiteEfectivo: prog.limiteEfectivo, importadosHoy: prog.importadosHoy, dia: prog.condiciones.dia },
    presupuestoApi: {
      presupuesto: politica.presupuestoApiDiario, usadas: consumo.llamadas, porRed: consumo.porRed,
      nota: 'El circuito actual sólo usa la caché sincronizada (0 llamadas externas). Un descubrimiento futuro deberá registrar sus llamadas.',
    },
    ejecuciones: estado.ejecuciones.slice(-30).reverse(),
    lotes: lotes.filter((l) => l.origen === 'abastecimiento').slice(-30).reverse().map((l) => {
      const r = integridadPorLote.get(l.clave);
      const fallidas = r?.comprobaciones.filter((c) => !c.ok) ?? [];
      return {
        clave: l.clave, dia: l.dia, estado: l.estado,
        creados: l.cambios.filter((c) => c.antes === null).length,
        revision: l.resultados.filter((x) => x.resultado === 'review').length,
        integridad: r ? (r.ok ? 'correcta' : 'fallida') : 'sin_verificar',
        detalle: r ? (r.ok ? `${r.comprobaciones.length} comprobaciones correctas` : fallidas.map((c) => `${c.id}: ${c.detalle}`).join(' · ')) : 'Lote anterior al circuito automático: sin verificación registrada.',
        revertidoAutomaticamente: Boolean(r?.revertido),
      };
    }),
    supervision: { ...estado.supervision, avisos: estado.supervision.alertas.filter((a) => a.gravedad === 'aviso').length },
    retroalimentacion: pesosComerciales(),
  };
}
