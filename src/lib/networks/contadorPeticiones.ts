/**
 * Cuenta y limita las peticiones de red REALES de los conectores. Todo conector sale por `fetchWithTimeout`; dentro de `conContador()`
 * cada petición (incluidas las puertas alternativas de AliExpress y los tokens de eBay) pide permiso ANTES de salir. Fuera de un
 * contador (panel, rutas existentes) no cambia nada.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export class PresupuestoAgotado extends Error {
  constructor() {
    super('Presupuesto de peticiones agotado: la petición no se ha enviado.');
    this.name = 'PresupuestoAgotado';
  }
}

export interface Contador {
  /** Peticiones que han salido. */
  enviadas: number;
  /** Peticiones bloqueadas por falta de presupuesto. */
  bloqueadas: number;
  /** Máximo que puede salir con este contador. */
  readonly maximo: number;
}

const contexto = new AsyncLocalStorage<Contador>();

export const nuevoContador = (maximo: number): Contador => ({ enviadas: 0, bloqueadas: 0, maximo: Math.max(0, maximo) });

export function conContador<T>(contador: Contador, tarea: () => Promise<T>): Promise<T> {
  return contexto.run(contador, tarea);
}

/** Lo llama `fetchWithTimeout` justo antes de enviar. Lanza si no queda presupuesto. */
export function antesDePeticion(): void {
  const c = contexto.getStore();
  if (!c) return;
  if (c.enviadas >= c.maximo) {
    c.bloqueadas += 1;
    throw new PresupuestoAgotado();
  }
  c.enviadas += 1;
}
