/**
 * TREIDILOR — AMAZON CREATORS API · CUPOS
 *
 * Lo que se pide A MANO desde el panel no tiene contabilidad nueva: usa el presupuesto diario común (`presupuestoApiDiario`) y su reserva para lo programado
 * (`abastecimiento/estado.ts`). Lo que pide una persona sólo gasta lo que queda libre; al agotarse, la petición no sale y no se activa
 * ninguna parada. Cuenta llamadas reales (token, reintentos y catálogo), y sólo guarda números.
 *
 * Lo que pide LA TIENDA (fotos, ofertas y vigilante) tiene tope propio en 24 horas móviles, `AMAZON_CREATORS_PRESUPUESTO_DIARIO`, para que
 * las visitas no dejen sin cupo ni al panel ni al ciclo nocturno. Es un tope NUESTRO: la cuota que concede Amazon a la cuenta depende de sus
 * ventas y no se puede consultar; si la supera, contesta 429 y se espera.
 */
import { escribirJson, leerJson } from '../../abastecimiento/almacen';
import { registrarConsumoApi, restanteParaOrigen } from '../../abastecimiento/estado';
import { cargarPolitica } from '../../abastecimiento/politica';
import { conContador, nuevoContador } from '../contadorPeticiones';

/** Llamadas concedidas a peticiones que siguen en curso: dos a la vez no pueden gastar lo mismo. */
let concedidas = 0;

export const cupoAmazon = (): number => Math.max(0, restanteParaOrigen(cargarPolitica().politica, new Date(), 'manual') - concedidas);

/** Por qué no ha salido una petición, en claro. */
export const motivoSinCupo = (): string => (cargarPolitica().politica.presupuestoApiDiario > 0
  ? 'Amazon no se ha consultado: se ha agotado el cupo de hoy para búsquedas a mano. Se renueva a las 00:00 UTC.'
  : 'Amazon no se ha consultado: el presupuesto diario de llamadas está a 0 en la política de abastecimiento.');

/** Ejecuta `fn` con un máximo de llamadas a Amazon. Sin cupo, la primera llamada lanza `PresupuestoAgotado`. */
export async function conCupoAmazon<T>(tarea: string, maximo: number, fn: () => Promise<T>): Promise<T> {
  const contador = nuevoContador(Math.min(maximo, cupoAmazon()));
  concedidas += contador.maximo;
  try { return await conContador(contador, fn); } finally {
    concedidas -= contador.maximo;
    if (contador.enviadas) registrarConsumoApi('amazon', contador.enviadas, { global: cargarPolitica().politica.presupuestoApiDiario }, new Date(), tarea);
  }
}

/* ───────────── Lo que pide la tienda ───────────── */

export const ARCHIVO_CONSUMO = 'amazon-consumo.json';
/** `consumo`: llamadas por hora UTC («2026-12-27T17»). */
interface Consumo { version: 1; consumo: Record<string, number>; porTarea: Record<string, number> }
const leerConsumo = (): Consumo => ({ version: 1, consumo: {}, porTarea: {}, ...leerJson<Partial<Consumo>>(ARCHIVO_CONSUMO, {}) });
const horaDe = (ms: number): string => new Date(ms).toISOString().slice(0, 13);
let concedidasTienda = 0;

/** 100 por defecto: suficiente para vigilar 35 fichas y enseñar lo que se visita. 0 = la tienda no llama nunca a Amazon. */
export function presupuestoTienda(env: NodeJS.ProcessEnv = process.env): number {
  if (!(cargarPolitica().politica.presupuestoApiDiario > 0)) return 0; // presupuesto común a 0 = parada general de llamadas
  const n = Number(String(env.AMAZON_CREATORS_PRESUPUESTO_DIARIO ?? '').trim() || NaN);
  return Number.isFinite(n) ? Math.min(8_000, Math.max(0, Math.floor(n))) : 100;
}
export function consumoTienda(ahora = new Date()): { ultimas24h: number; porTarea: Record<string, number> } {
  const c = leerConsumo(), desde = horaDe(ahora.getTime() - 24 * 3_600_000);
  return { ultimas24h: Object.entries(c.consumo).reduce((s, [h, n]) => s + (h >= desde ? n : 0), 0), porTarea: c.porTarea };
}
export const cupoTienda = (ahora = new Date()): number => Math.max(0, presupuestoTienda() - consumoTienda(ahora).ultimas24h - concedidasTienda);

/** Ejecuta `fn` con un máximo de llamadas del cupo de la tienda. Sin cupo, la primera llamada lanza `PresupuestoAgotado`. */
export async function conCupoTienda<T>(tarea: string, maximo: number, fn: () => Promise<T>): Promise<T> {
  const contador = nuevoContador(Math.min(maximo, cupoTienda()));
  concedidasTienda += contador.maximo;
  try { return await conContador(contador, fn); } finally {
    concedidasTienda -= contador.maximo;
    if (contador.enviadas) {
      const c = leerConsumo(), ahora = Date.now(), h = horaDe(ahora), desde = horaDe(ahora - 24 * 3_600_000);
      c.consumo[h] = (c.consumo[h] ?? 0) + contador.enviadas; c.porTarea[tarea] = (c.porTarea[tarea] ?? 0) + contador.enviadas;
      for (const k of Object.keys(c.consumo)) if (k < desde) delete c.consumo[k];
      escribirJson(ARCHIVO_CONSUMO, c);
    }
  }
}
