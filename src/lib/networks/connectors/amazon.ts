/**
 * ==============================================================================
 * TREIDILOR - CONECTOR AMAZON (Creators API)
 * ==============================================================================
 * Sustituye al conector de PA-API 5.0, que Amazon ha retirado (26/12/2026). Toda la comunicación está en `networks/amazon/cliente.ts`,
 * compartido con el ciclo comercial.
 *
 *  - validate(): comprueba la conexión por fases (autenticación, elegibilidad, catálogo) sin tocar el catálogo de TREIDILOR.
 *  - searchCanonical()/search(): CERRADOS por defecto (`amazon/puertas.ts`): conectar la cuenta no importa nada. Nunca devuelven filas de
 *    respaldo; `search()` sólo da muestras si la UI las pide (`muestrasUI`).
 *
 * MERCADO: TREIDILOR opera EXCLUSIVAMENTE Amazon.es; cualquier otro `params.mercado` devuelve `[]` con estado `mercado_no_soportado`.
 * ==============================================================================
 */
import { ConnectorError, canonicalToUnified, sampleProducts, type NetworkConnector } from './base';
import { setNetworkStatus } from '../credentials';
import { MERCADO_POR_DEFECTO, mercadoAmazon, normalizarMercado } from '../mercados';
import { registrarEstado } from '../estado';
import type { CanonicalAffiliateProduct, NetworkStatus, UnifiedProduct, UnifiedSearchParams } from '../types';
import { AmazonProductAdapter } from './adapters/amazonProductAdapter';
import { MAX_PAGINA, searchItems } from '../amazon/cliente';
import { comprobarConexion, type ComprobacionAmazon } from '../amazon/comprobacion';
import { resolverCredencialesAmazon } from '../amazon/credenciales';
import { AmazonCreatorsError } from '../amazon/errores';
import { RECURSOS } from '../amazon/items';
import { puertaCatalogo } from '../amazon/puertas';

const RECURSOS_CANONICOS = [...new Set([...RECURSOS.ficha, ...RECURSOS.oferta])];

const estadoDeRed = (c: ComprobacionAmazon): NetworkStatus => (c.ok ? 'connected' : c.codigo === 'no_elegible' ? 'limited' : 'error');

export class AmazonConnector implements NetworkConnector {
  readonly networkId = 'amazon';

  async validate(): Promise<{ ok: boolean; message: string; detalle: ComprobacionAmazon }> {
    const detalle = await comprobarConexion();
    setNetworkStatus(this.networkId, estadoDeRed(detalle), detalle.mensaje);
    return { ok: detalle.ok, message: detalle.mensaje, detalle };
  }

  /** Búsqueda/sincronización al contrato canónico (pipeline). */
  async searchCanonical(params: UnifiedSearchParams): Promise<CanonicalAffiliateProduct[]> {
    const pais = normalizarMercado(params.mercado ?? MERCADO_POR_DEFECTO);
    const tienda = mercadoAmazon(pais);
    if (!tienda?.habilitado) {
      registrarEstado(this.networkId, 'mercado_no_soportado', `Amazon sólo está habilitado para Amazon.es. ${tienda ? tienda.marketplace : `El país ${pais}`} requiere cuenta de Afiliados propia y revisión de condiciones antes de activarse.`, { mercado: pais });
      return [];
    }
    const puerta = puertaCatalogo();
    if (!puerta.abierta) {
      registrarEstado(this.networkId, 'desactivada', `Amazon no se consulta: ${puerta.motivos.join('; ')}.`, { mercado: pais });
      return [];
    }
    const { credenciales, motivo } = resolverCredencialesAmazon();
    if (!credenciales) {
      registrarEstado(this.networkId, 'sin_configurar', motivo, { mercado: pais });
      throw new ConnectorError(this.networkId, 'Amazon no está conectado. Añade sus credenciales primero.');
    }
    const pagina = params.page ?? 1;
    if (pagina > MAX_PAGINA) return [];
    try {
      const { items } = await searchItems({ palabras: params.query || params.category || 'mejores valorados', pagina, cuantos: params.limit, precioMin: params.minPrice, precioMax: params.maxPrice, recursos: RECURSOS_CANONICOS }, { credenciales });
      const productos = new AmazonProductAdapter(credenciales.etiqueta).adapt(items).map((p) => ({ ...p, mercado: pais, marketplaceOrigen: tienda.marketplace, envioAMercado: null }));
      registrarEstado(this.networkId, productos.length ? 'ok' : 'sin_resultados', `${productos.length} productos de ${tienda.marketplace}.`, { mercado: pais, total: productos.length });
      return productos;
    } catch (error) {
      if (!(error instanceof AmazonCreatorsError)) throw error;
      const claves = ['credenciales_incorrectas', 'token_invalido', 'partner_tag', 'marketplace', 'acceso_denegado'].includes(error.codigo);
      registrarEstado(this.networkId, claves ? 'credenciales_rechazadas' : error.codigo === 'no_elegible' ? 'no_elegible' : 'error', error.message, { mercado: pais });
      // Lo que hay que corregir a mano se propaga; lo pasajero deja una lista vacía y su estado (nunca filas de respaldo).
      if (claves || error.codigo === 'peticion_invalida') throw error;
      return [];
    }
  }

  async search(params: UnifiedSearchParams): Promise<UnifiedProduct[]> {
    // Muestras SOLO si la UI las pide explícitamente (muestrasUI); si no, vacío.
    const muestra = (): UnifiedProduct[] => (params.muestrasUI ? sampleProducts(this.networkId, params, 11) : []);
    try {
      const canonical = await this.searchCanonical(params);
      return canonical.length ? canonical.map(canonicalToUnified) : muestra();
    } catch (error) {
      if (error instanceof ConnectorError) return muestra(); // el motivo queda en el estado de la red
      throw error;
    }
  }
}
