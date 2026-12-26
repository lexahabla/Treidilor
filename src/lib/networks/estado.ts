/**
 * ==============================================================================
 * TREIDILOR - ESTADO EXPLÍCITO DE CADA CONECTOR
 * ==============================================================================
 * Garantía del Grupo 2: un conector sin configurar, caído o bloqueado devuelve
 * SIEMPRE una lista vacía en la ruta de catálogo (`searchCanonical`) y deja
 * aquí el motivo. Nunca se rellenan productos de muestra.
 *
 *  - `registrarEstado()`  lo llaman los conectores tras cada búsqueda.
 *  - `obtenerEstado()` / `listarEstados()` lo leen el panel y el importador.
 *  - `buscarConEstado()` envuelve cualquier conector: devuelve `{ productos, estado }`
 *    sin lanzar nunca, filtrando cualquier `estimated` que se colase.
 *  - `sinSecretos()` limpia claves/tokens de los textos antes de guardarlos o
 *    mostrarlos (URLs de feed con apikey, cabeceras Bearer…).
 *
 * El estado vive en memoria del proceso (no se escribe en disco): es
 * diagnóstico, no configuración.
 * ==============================================================================
 */

import type { CanonicalAffiliateProduct, UnifiedSearchParams } from './types';

export type EstadoRed =
  | 'ok'
  | 'sin_resultados'
  | 'sin_configurar'
  | 'credenciales_rechazadas'
  | 'error'
  | 'bloqueado'
  | 'no_elegible'
  | 'desactivada'
  | 'mercado_no_soportado'
  | 'sin_conector';

export interface EstadoConector {
  red: string;
  estado: EstadoRed;
  /** Texto legible y SIN secretos. */
  motivo: string;
  mercado?: string;
  total?: number;
  en: string;
}

const estados = new Map<string, EstadoConector>();

/** Quita valores sensibles de un texto (URLs con claves, tokens, cabeceras). */
export function sinSecretos(texto: unknown): string {
  return String(texto ?? '')
    // Parámetros de consulta con claves
    .replace(/([?&](?:apikey|api_key|apiKey|accessToken|access_token|token|awin_product_feed_api_key|client_secret|secret|key|sign|app_key|code|user|hash)=)[^&\s"']+/gi, '$1***')
    // Segmentos de ruta tipo /apikey/<valor>/ (feeds de Awin)
    .replace(/(\/apikey\/)[^/\s"']+/gi, '$1***')
    // Cabeceras Bearer/Basic
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/g, '$1 ***')
    .slice(0, 400);
}

export function registrarEstado(
  red: string,
  estado: EstadoRed,
  motivo: string,
  extra: { mercado?: string; total?: number } = {},
): EstadoConector {
  const registro: EstadoConector = {
    red,
    estado,
    motivo: sinSecretos(motivo),
    ...(extra.mercado ? { mercado: extra.mercado } : {}),
    ...(extra.total != null ? { total: extra.total } : {}),
    en: new Date().toISOString(),
  };
  estados.set(red, registro);
  return registro;
}

export function obtenerEstado(red: string): EstadoConector | null {
  return estados.get(red) ?? null;
}

export function listarEstados(): EstadoConector[] {
  return [...estados.values()];
}

/** Sólo para pruebas. */
export function reiniciarEstados(): void {
  estados.clear();
}

/** Contrato mínimo para no importar `connectors/base` (evita ciclos). */
interface ConectorCanonico {
  readonly networkId: string;
  searchCanonical?(params: UnifiedSearchParams): Promise<CanonicalAffiliateProduct[]>;
}

/**
 * Búsqueda segura para el importador/automatización: NUNCA lanza ni devuelve
 * muestras. Si el conector no tiene ruta canónica, falla o no está configurado,
 * devuelve `productos: []` y un estado explícito.
 */
export async function buscarConEstado(
  conector: ConectorCanonico | null | undefined,
  params: UnifiedSearchParams,
): Promise<{ productos: CanonicalAffiliateProduct[]; estado: EstadoConector }> {
  const mercado = params.mercado;
  if (!conector) {
    return { productos: [], estado: registrarEstado('desconocida', 'sin_conector', 'Red no registrada.', { mercado }) };
  }
  if (typeof conector.searchCanonical !== 'function') {
    return {
      productos: [],
      estado: registrarEstado(conector.networkId, 'sin_conector', 'La red no tiene conector oficial de catálogo.', { mercado }),
    };
  }
  try {
    const lote = await conector.searchCanonical(params);
    const productos = lote.filter((p) => !p.estimated);
    const previo = obtenerEstado(conector.networkId);
    // Si el conector ya dejó un estado de esta misma búsqueda (p. ej. bloqueado), se respeta.
    const reciente = previo && Date.now() - Date.parse(previo.en) < 2000 && previo.estado !== 'ok' && previo.estado !== 'sin_resultados';
    if (reciente && productos.length === 0) return { productos, estado: previo };
    const estado = productos.length
      ? registrarEstado(conector.networkId, 'ok', `${productos.length} productos reales.`, { mercado, total: productos.length })
      : registrarEstado(conector.networkId, 'sin_resultados', 'La red respondió sin productos para esta búsqueda.', { mercado, total: 0 });
    return { productos, estado };
  } catch (error) {
    const motivo = error instanceof Error ? error.message : 'Error desconocido en el conector.';
    const sinConfigurar = /no est[aá] conectad|faltan? |sin credenciales|añade sus credenciales/i.test(motivo);
    return {
      productos: [],
      estado: registrarEstado(conector.networkId, sinConfigurar ? 'sin_configurar' : 'error', motivo, { mercado }),
    };
  }
}
