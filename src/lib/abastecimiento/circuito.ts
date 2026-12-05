/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · CIRCUITO DIARIO (seleccionar → importar → verificar)
 * ==============================================================================
 * Orquesta, SIN crear otro motor, el circuito completo de un día:
 *
 *   1. Condiciones (TODAS): interruptor global `CATALOG_AUTOIMPORT_ENABLED=true`,
 *      política EXISTENTE y sin errores con `autoimportacion` y `autopublicacion`
 *      en true, estado legible y sin PARADA, presupuesto de API disponible,
 *      lote del día aún no creado (clave idempotente `abast-AAAAMMDD`) y ningún
 *      otro proceso de catálogo en marcha. Si falta una, no se escribe nada.
 *   2. Cerrojo: nunca dos circuitos a la vez (memoria + archivo
 *      `abastecimiento-circuito.lock` con `wx`; caduca a las 2 h).
 *   3. Lote real con `ejecutarLote` (motor JSON, cupo del ESCALÓN, prioridad
 *      por ventas VERIFICADAS).
 *   4. Verificación de integridad posterior (`integridad.ts`). Si falla:
 *      PARADA automática con motivos y, si es grave, REVERSIÓN inmediata del
 *      lote con `revertirLote` + comprobación de que las fichas anteriores
 *      siguen intactas.
 *   5. Error del motor (lote «fallido», ya compensado) → PARADA.
 *   6. Supervisión de los productos incorporados (sólo lectura → alertas) y,
 *      si la política lo permite (`promocionAutomatica`), subida de escalón
 *      cuando se cumplen todos los criterios.
 * Con la parada activa, nada se ejecuta hasta `reanudar` (acción de admin).
 * ==============================================================================
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataFile } from '../paths';
import { iniciarTrabajo, LATIDO_CADUCA_MS, LATIDO_MS } from './actividad';
import { hayRelevo } from './relevo';
import { readProductsFromFile } from '../productStore';
import { isBuildCatalogJobRunning } from '../buildCatalog/job';
import { isPipelineJobRunning } from '../pipeline/job';
import { claveLoteDia, ejecutarLote, type Contexto, type PlanLote } from './lotes';
import { autoimportacionGlobalActiva, cargarPolitica, interruptorComercialActivo } from './politica';
import { leerLote, revertirLote } from './registroLotes';
import { actualizarEstado, consumoApiDelDia, detener, leerEstado, type EjecucionCircuito, type RegistroIntegridad } from './estado';
import { verificarIntegridad, originalesIntactos, type ComprobacionExtra, type ResultadoIntegridad } from './integridad';
import { supervisarIncorporados } from './supervision';
import { promoverEscalon } from './escalones';
import { pesosComerciales, prioridadPorVentas } from './retroalimentacion';
import type { Politica } from './tipos';

export const ARCHIVO_CERROJO = 'abastecimiento-circuito.lock';
/** El dueño renueva la fecha del cerrojo cada latido; sin latido durante este tiempo, el proceso está muerto. */
const CERROJO_CADUCA_MS = LATIDO_CADUCA_MS;
/** Llamadas externas que hace el circuito actual: NINGUNA (usa la caché sincronizada). */
export const LLAMADAS_API_POR_CIRCUITO = 0;

export interface ContextoCircuito extends Contexto {
  actor?: string;
  /** Sólo pruebas y demostración (Puerta D): comprobaciones adicionales («fallo inyectado»). */
  comprobacionesExtra?: ComprobacionExtra[];
}

export interface Condiciones {
  puede: boolean;
  motivos: string[];
  dia: string;
  clave: string;
  politicaExiste: boolean;
}

export interface ResultadoCircuito {
  ejecutado: boolean;
  resultado: EjecucionCircuito['resultado'] | 'en_curso';
  mensaje: string;
  condiciones: Condiciones;
  plan?: PlanLote;
  integridad?: ResultadoIntegridad;
  reversion?: { revertidos: string[]; conservados: Array<{ productId: string; motivo: string }>; originalesIntactos: boolean };
}

function politicaDe(ctx: { politica?: Politica }): { politica: Politica; errores: string[]; existe: boolean } {
  return ctx.politica ? { politica: ctx.politica, errores: [], existe: true } : cargarPolitica();
}

/** Condiciones para ejecutar el circuito HOY (sin escribir nada). */
export function condicionesCircuito(ahora = new Date(), ctx: { politica?: Politica; comercial?: boolean } = {}): Condiciones {
  const dia = ahora.toISOString().slice(0, 10);
  const clave = claveLoteDia(ahora);
  const motivos: string[] = [];
  const { politica, errores, existe } = politicaDe(ctx);
  if (!(ctx.comercial ? interruptorComercialActivo() : autoimportacionGlobalActiva())) motivos.push('interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED');
  if (!existe) motivos.push('politica_inexistente');
  if (errores.length) motivos.push('politica_con_errores');
  if (!politica.autoimportacion) motivos.push('autoimportacion_desactivada_en_politica');
  if (!politica.autopublicacion) motivos.push('autopublicacion_desactivada_en_politica');
  const lectura = leerEstado();
  if (!lectura.legible) motivos.push('estado_ilegible');
  else if (lectura.estado.parada.activa) motivos.push('parada_automatica_activa');
  const consumo = consumoApiDelDia(lectura.estado, dia);
  if (consumo.llamadas + LLAMADAS_API_POR_CIRCUITO > politica.presupuestoApiDiario) motivos.push('presupuesto_api_agotado');
  if (leerLote(clave)) motivos.push('lote_del_dia_ya_existe');
  if (isBuildCatalogJobRunning() || isPipelineJobRunning()) motivos.push('otro_proceso_de_catalogo_en_marcha');
  if (enCurso) motivos.push('circuito_en_curso');
  if (hayRelevo(ahora)) motivos.push('despliegue_en_curso');
  return { puede: motivos.length === 0, motivos, dia, clave, politicaExiste: existe };
}

/* ───────────────────────── Cerrojo ───────────────────────── */

let enCurso = false;
let propio: { id: string; reloj: ReturnType<typeof setInterval> } | null = null;

/** Cerrojo compartido por el circuito y el descubrimiento: nunca dos trabajos de abastecimiento a la vez. */
export function tomarCerrojo(): boolean {
  if (enCurso) return false;
  const ruta = dataFile(ARCHIVO_CERROJO);
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  for (let intento = 0; intento < 2; intento++) {
    try {
      const id = randomUUID();
      fs.writeFileSync(ruta, JSON.stringify({ id, pid: process.pid, en: new Date().toISOString() }), { flag: 'wx' });
      const reloj = setInterval(() => { try { const ahora = new Date(); fs.utimesSync(ruta, ahora, ahora); } catch { /* retirado */ } }, LATIDO_MS);
      reloj.unref?.();
      propio = { id, reloj };
      enCurso = true;
      return true;
    } catch {
      try {
        const st = fs.statSync(ruta);
        if (Date.now() - st.mtimeMs > CERROJO_CADUCA_MS) { fs.rmSync(ruta, { force: true }); continue; } // cerrojo caducado (proceso muerto)
      } catch { continue; }
      return false;
    }
  }
  return false;
}

export function soltarCerrojo(): void {
  enCurso = false;
  const mio = propio; propio = null;
  if (!mio) return;
  clearInterval(mio.reloj);
  try { if (JSON.parse(fs.readFileSync(dataFile(ARCHIVO_CERROJO), 'utf-8')).id === mio.id) fs.rmSync(dataFile(ARCHIVO_CERROJO), { force: true }); } catch { /* sin cerrojo */ }
}

export const circuitoEnCurso = () => enCurso;

/* ───────────────────────── Circuito ───────────────────────── */

function registrar(ej: EjecucionCircuito): void {
  actualizarEstado((e) => {
    const ultima = e.ejecuciones[e.ejecuciones.length - 1];
    // Los bloqueos repetidos del mismo día con los mismos motivos no se apilan.
    if (ej.resultado === 'bloqueado' && ultima && ultima.resultado === 'bloqueado' && ultima.dia === ej.dia && JSON.stringify(ultima.motivos) === JSON.stringify(ej.motivos)) {
      ultima.en = ej.en;
      return;
    }
    e.ejecuciones.push(ej);
  });
}

export async function ejecutarCircuito(ctx: ContextoCircuito = {}): Promise<ResultadoCircuito> {
  const ahora = ctx.ahora ?? new Date();
  const actor = ctx.actor ?? 'programador';
  const condiciones = condicionesCircuito(ahora, ctx);
  const base = { dia: condiciones.dia, en: new Date().toISOString(), actor };
  if (!condiciones.puede) {
    const mensaje = `No se ejecuta: ${condiciones.motivos.join(', ')}.`;
    registrar({ ...base, resultado: 'bloqueado', mensaje, motivos: condiciones.motivos });
    return { ejecutado: false, resultado: 'bloqueado', mensaje, condiciones };
  }
  if (!tomarCerrojo()) return { ejecutado: false, resultado: 'en_curso', mensaje: 'Ya hay un circuito en curso.', condiciones };
  const trabajo = iniciarTrabajo('circuito', condiciones.clave);
  if (!trabajo) { soltarCerrojo(); return { ejecutado: false, resultado: 'en_curso', mensaje: 'Hay un despliegue en curso: el circuito no empieza.', condiciones }; }
  try {
    const cargada = politicaDe(ctx);
    const antes = readProductsFromFile();
    const prioridad = ctx.prioridad ?? prioridadPorVentas(pesosComerciales(), ctx.categorias);
    const plan = await ejecutarLote('real', { ...ctx, politica: cargada.politica, prioridad }, actor);
    const lote = plan.lote;

    if (lote?.estado === 'fallido') {
      detener([{ codigo: 'error_motor', detalle: plan.mensaje, lote: lote.clave }]);
      registrar({ ...base, resultado: 'parada', mensaje: plan.mensaje, lote: lote.clave, motivos: ['error_motor'] });
      return { ejecutado: false, resultado: 'parada', mensaje: `Error del motor: ${plan.mensaje} Automatización PARADA.`, condiciones, plan };
    }
    if (!plan.ejecutado || !lote) {
      registrar({ ...base, resultado: 'bloqueado', mensaje: plan.mensaje, motivos: plan.bloqueos });
      return { ejecutado: false, resultado: 'bloqueado', mensaje: plan.mensaje, condiciones, plan };
    }

    // ── Verificación de integridad posterior ──
    const despues = readProductsFromFile();
    const integridad = verificarIntegridad({ antes, despues, lote, politica: cargada.politica, seleccion: plan.seleccion }, ctx.comprobacionesExtra ?? []);
    const registro: RegistroIntegridad = {
      lote: lote.clave, en: new Date().toISOString(), ok: integridad.ok, creados: integridad.creados.length,
      duplicadosCreados: integridad.duplicadosCreados, atribucion: integridad.atribucion, comprobaciones: integridad.comprobaciones, revertido: false,
    };
    let reversion: ResultadoCircuito['reversion'];
    if (!integridad.ok) {
      if (integridad.requiereReversion) {
        const rev = revertirLote(lote.clave, 'parada-automatica');
        const intactos = originalesIntactos(antes, readProductsFromFile());
        reversion = { revertidos: rev.revertidos, conservados: rev.conservados, originalesIntactos: intactos.ok };
        registro.revertido = true;
        if (!intactos.ok) integridad.motivosParada.push({ codigo: 'integridad', detalle: `tras revertir faltan ${intactos.faltan.length} y difieren ${intactos.alteradas.length} fichas anteriores: revisar con la copia de import-backups`, lote: lote.clave });
      }
      actualizarEstado((e) => { e.integridad.push(registro); });
      detener(integridad.motivosParada);
      const mensaje = `Verificación fallida (${integridad.motivosParada.map((m) => m.codigo).join(', ')}): automatización PARADA${reversion ? `; lote revertido (${reversion.revertidos.length} ficha(s))` : ''}.`;
      registrar({ ...base, resultado: reversion ? 'revertido' : 'parada', mensaje, lote: lote.clave, creados: integridad.creados.length, motivos: integridad.motivosParada.map((m) => m.codigo) });
      return { ejecutado: true, resultado: reversion ? 'revertido' : 'parada', mensaje, condiciones, plan, integridad, reversion };
    }
    actualizarEstado((e) => { e.integridad.push(registro); });
    const creados = integridad.creados.length;
    registrar({ ...base, resultado: creados ? 'aplicado' : 'sin_cambios', mensaje: plan.mensaje, lote: lote.clave, creados });

    // ── Supervisión (sólo lectura) y promoción automática (sólo si la política lo permite) ──
    try { supervisarIncorporados(ahora); } catch (error) { console.error('[Abastecimiento] Supervisión falló:', error); }
    if (cargada.politica.promocionAutomatica) promoverEscalon('programador', ahora, cargada.politica);
    return { ejecutado: true, resultado: creados ? 'aplicado' : 'sin_cambios', mensaje: plan.mensaje, condiciones, plan, integridad };
  } catch (error) {
    const detalle = String((error as Error)?.message ?? error);
    detener([{ codigo: 'error_motor', detalle }]);
    registrar({ ...base, resultado: 'error', mensaje: detalle, motivos: ['error_motor'] });
    return { ejecutado: false, resultado: 'error', mensaje: `Error inesperado: ${detalle}. Automatización PARADA.`, condiciones };
  } finally {
    soltarCerrojo();
    trabajo.terminar();
  }
}
