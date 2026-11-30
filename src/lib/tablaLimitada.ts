/**
 * ==============================================================================
 * TREIDILOR — LÍMITE INICIAL DE FILAS Y PLEGABLES DEL PANEL (PURO)
 * ==============================================================================
 * Reglas comunes de «Tráfico y ventas»:
 *   - Toda tabla o lista muestra como máximo 10 filas al principio; a partir de
 *     11 ofrece «Mostrar 10 más», «Mostrar todas» y «Mostrar menos».
 *   - Los bloques plegables recuerdan su estado en la sesión del navegador.
 * Sin DOM ni Node: lo usan los scripts de cliente (src/utils/) y las pruebas.
 * ==============================================================================
 */

export const LIMITE_INICIAL = 10;
export const PASO_LIMITE = 10;

export type AccionLimite = 'mas' | 'todas' | 'menos';

export interface ControlesLimite {
  /** Hay controles sólo si hay más filas que el límite inicial. */
  mostrar: boolean;
  visibles: number;
  total: number;
  mas: boolean;
  todas: boolean;
  menos: boolean;
  texto: string;
}

export function controlesLimite(total: number, limite: number): ControlesLimite {
  const t = Math.max(0, Math.floor(total));
  const l = Math.max(LIMITE_INICIAL, Math.floor(limite) || LIMITE_INICIAL);
  const visibles = Math.min(t, l);
  const mostrar = t > LIMITE_INICIAL;
  return {
    mostrar,
    visibles,
    total: t,
    mas: mostrar && visibles < t,
    todas: mostrar && visibles < t,
    menos: mostrar && visibles > LIMITE_INICIAL,
    texto: mostrar ? `Mostrando ${visibles} de ${t}` : '',
  };
}

export function siguienteLimite(accion: AccionLimite, limite: number, total: number): number {
  if (accion === 'todas') return Math.max(LIMITE_INICIAL, total);
  if (accion === 'menos') return LIMITE_INICIAL;
  return Math.min(Math.max(LIMITE_INICIAL, total), Math.max(LIMITE_INICIAL, limite) + PASO_LIMITE);
}

/* ───────────────────────────── Plegables ───────────────────────────── */

export const prefijoPlegable = 'treidilor:plegable:';
export const clavePlegable = (id: string) => `${prefijoPlegable}${id}`;

/** Estado al cargar: lo guardado en la sesión manda sobre el valor por defecto. */
export function estadoInicialPlegable(guardado: string | null, abiertoPorDefecto: boolean): boolean {
  if (guardado === '1') return true;
  if (guardado === '0') return false;
  return abiertoPorDefecto;
}

export const textoBotonPlegable = (abierto: boolean) => (abierto ? 'Ocultar' : 'Mostrar');

/** Teclas que conmutan un control con rol de botón que no es <button> nativo. */
export const esTeclaConmutar = (key: string) => key === 'Enter' || key === ' ' || key === 'Spacebar';
