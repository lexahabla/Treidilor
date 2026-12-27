/**
 * TREIDILOR — AMAZON CREATORS API · CUPO DE LO QUE SE PIDE A MANO
 *
 * No hay contabilidad nueva: usa el presupuesto diario común (`presupuestoApiDiario`) y su reserva para lo programado
 * (`abastecimiento/estado.ts`). Lo que pide una persona sólo gasta lo que queda libre; al agotarse, la petición no sale y no se activa
 * ninguna parada. Cuenta llamadas reales (token, reintentos y catálogo), y sólo guarda números.
 */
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
