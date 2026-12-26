/**
 * TREIDILOR — eBay Refresh 01 · configuración. TODO apagado por defecto y leído en cada uso (sin reiniciar para simular).
 *
 *  EBAY_REFRESH_ENABLED=true              activa el programador y la ejecución real (y, con ellos, la caducidad)
 *  EBAY_CADUCIDAD_ENABLED=true            sólo la caducidad: oculta los datos de eBay no renovados aunque el actualizador esté apagado
 *  EBAY_REFRESH_HORAS=4                   cada cuánto se comprueba cada anuncio (1 a 5)
 *  EBAY_REFRESH_PRESUPUESTO_DIARIO=1000   tope propio de consultas en 24 horas móviles (máximo 4.500 de las 5.000 de eBay)
 *
 * Licencia de la API de eBay, «Age of Displayed eBay Content»: la información de un anuncio no puede llevar más de 6 horas de retraso; el
 * resto del contenido, 24. Son CONSTANTES: no se amplían por configuración.
 */
const encendido = (v: string | undefined): boolean => /^(?:true|1|on|si|sí)$/i.test(String(v ?? '').trim());
const numero = (v: string | undefined, defecto: number, min: number, max: number): number => {
  const n = Number(String(v ?? '').trim() || NaN);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : defecto;
};

export const HORA_MS = 3_600_000;
export const CADUCA_ANUNCIO_MS = 6 * HORA_MS;
export const CADUCA_CONTENIDO_MS = 24 * HORA_MS;
/** Cuota diaria publicada por eBay para Browse API y margen que siempre se deja libre para el resto de la web. */
export const CUOTA_OFICIAL = 5_000;
export const RESERVA_CUOTA = 500;

export const refreshActivo = (): boolean => encendido(process.env.EBAY_REFRESH_ENABLED);
export const caducidadActiva = (): boolean => refreshActivo() || encendido(process.env.EBAY_CADUCIDAD_ENABLED);
export const intervaloMs = (): number => numero(process.env.EBAY_REFRESH_HORAS, 4, 1, 5) * HORA_MS;
export const presupuestoDiario = (): number => Math.floor(numero(process.env.EBAY_REFRESH_PRESUPUESTO_DIARIO, 1_000, 0, CUOTA_OFICIAL - RESERVA_CUOTA));

/** Plan de consultas para `n` anuncios: si el presupuesto no alcanza, se espacian; nunca por encima de 5 h 30 min, que ya no cabría en 6 h. */
export function planDeConsultas(n: number, presupuesto = presupuestoDiario(), intervalo = intervaloMs()) {
  const util = Math.floor(presupuesto * 0.95); // 5 % para repeticiones
  const minimo = util > 0 ? (n * 24 * HORA_MS) / util : Infinity;
  const efectivo = Math.min(Math.max(intervalo, minimo), 5.5 * HORA_MS);
  return { anuncios: n, consultasDia: Math.ceil((n * 24 * HORA_MS) / efectivo), intervaloHoras: Math.round((efectivo / HORA_MS) * 100) / 100, presupuesto, suficiente: minimo <= 5.5 * HORA_MS, capacidadMaxima: Math.floor((util * 5.5) / 24) };
}
