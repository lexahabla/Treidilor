/**
 * ==============================================================================
 * TREIDILOR - CONECTOR AMAZON (Creators API)
 * ==============================================================================
 * Sustituye al conector de PA-API 5.0, que Amazon ha retirado (26/12/2026). Toda la comunicación está en `networks/amazon/cliente.ts`,
 * compartido con el ciclo comercial.
 *
 *  - validate(): comprueba la conexión por fases (autenticación, elegibilidad, catálogo) sin tocar el catálogo de TREIDILOR.
 *  - searchCanonical()/search(): CERRADOS por defecto (`amazon/puertas.ts`), con un permiso por uso (`params.uso`): buscar a mano sólo
 *    necesita el suyo, y conectar la cuenta no importa nada. Nunca devuelven filas de respaldo; `search()` sólo da muestras si la UI las pide (`muestrasUI`).
 *  - uso «manual» (panel): palabras, ASIN o URL de Amazon.es. Lo recibido queda EN MEMORIA hasta que caduca (`temporales()`). Gasta el cupo
 *    diario de lo manual (`amazon/cupo.ts`) y no repite una consulta idéntica hecha hace menos de 10 minutos o que siga en curso.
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
import { departamentoAmazon } from '../amazon/categorias';
import { MAX_ASIN, MAX_PAGINA, getItems, searchItems } from '../amazon/cliente';
import { comprobarConexion, type ComprobacionAmazon } from '../amazon/comprobacion';
import { resolverCredencialesAmazon } from '../amazon/credenciales';
import { AlmacenContenido, VIGENCIA_MS, type ItemVigente } from '../amazon/contenido';
import { conCupoAmazon, motivoSinCupo } from '../amazon/cupo';
import { AmazonCreatorsError } from '../amazon/errores';
import { RECURSOS, type ItemAmazon } from '../amazon/items';
import { puertaAmazon } from '../amazon/puertas';
import { PresupuestoAgotado } from '../contadorPeticiones';
import { leerEntradaAmazon } from '../../../utils/amazon';

const RECURSOS_CANONICOS = [...new Set([...RECURSOS.ficha, ...RECURSOS.oferta])];
/** La categoría y el puesto en los más vendidos sólo se piden cuando alguien consulta desde el panel (misma llamada, sin gasto extra). */
const RECURSOS_PANEL = [...RECURSOS_CANONICOS, ...RECURSOS.comercial];

/** ASIN que se admiten de una vez en el panel (se piden de 10 en 10). */
const MAX_ASIN_PANEL = 50;
const REPETIDA_MS = 10 * 60_000;

const PERMISO = { manual: 'consulta_manual', descubrimiento: 'descubrimiento' } as const;

const estadoDeRed = (c: ComprobacionAmazon): NetworkStatus => (c.ok ? 'connected' : c.codigo === 'no_elegible' ? 'limited' : 'error');

export class AmazonConnector implements NetworkConnector {
  readonly networkId = 'amazon';
  readonly porPagina = 10; // máximo de SearchItems
  readonly maxPaginas = MAX_PAGINA;
  private readonly consultado = new AlmacenContenido();
  /** Información completa de los productos añadidos o abiertos en el editor: aparte, porque una búsqueda posterior trae menos campos. */
  private readonly completos = new AlmacenContenido();
  private readonly completando = new Map<string, Promise<void>>();
  /** Consultas manuales recientes o en curso → ASIN que devolvieron. */
  private readonly recientes = new Map<string, { en: number; asins: Promise<string[]> }>();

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
    const manual = params.uso === 'manual';
    const puerta = puertaAmazon(params.uso ? PERMISO[params.uso] : 'sincronizacion_masiva');
    if (!puerta.abierta) {
      registrarEstado(this.networkId, 'desactivada', params.uso ? `Amazon no se consulta: ${puerta.motivos.join('; ')}. Se abre en el servidor con ${puerta.variables.map((v) => `${v}=true`).join(' y ')}.` : `Amazon no se sincroniza entero: se busca. Escribe palabras, un ASIN o una URL de Amazon.es en «Buscar», o elige una «Subcategoría destino», y pulsa «Sincronizar».${puertaAmazon('consulta_manual').abierta ? '' : ' Antes hay que activar la consulta manual en el servidor (AMAZON_CREATORS_CONSULTA_MANUAL=true).'}`, { mercado: pais });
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
      const entrada = leerEntradaAmazon(params.query || params.category || 'mejores valorados');
      if ('asins' in entrada && pagina > 1) return [];
      if ('asins' in entrada && entrada.asins.length > MAX_ASIN_PANEL) throw new Error(`Máximo ${MAX_ASIN_PANEL} productos por consulta.`);
      const indice = departamentoAmazon(params.subcategoria);
      const recursos = manual ? RECURSOS_PANEL : RECURSOS_CANONICOS;
      const pedir = async (): Promise<ItemAmazon[]> => {
        if (!('asins' in entrada)) return (await searchItems({ palabras: entrada.palabras, pagina, indice, cuantos: params.limit, precioMin: params.minPrice, precioMax: params.maxPrice, recursos }, { credenciales })).items;
        const items: ItemAmazon[] = [];
        for (let i = 0; i < entrada.asins.length; i += MAX_ASIN) items.push(...(await getItems(entrada.asins.slice(i, i + MAX_ASIN), { credenciales, recursos })).items);
        return items;
      };
      // Todo lo recibido queda sólo en memoria y con su caducidad, también la sincronización general.
      const productos = params.uso !== 'descubrimiento'
        ? await this.sinRepetir(JSON.stringify([entrada, pagina, indice, params.limit, params.minPrice, params.maxPrice]), pedir, credenciales.etiqueta)
        : this.canonicos(await pedir(), credenciales.etiqueta, Date.now());
      registrarEstado(this.networkId, productos.length ? 'ok' : 'sin_resultados', `${productos.length} productos de ${tienda.marketplace}.`, { mercado: pais, total: productos.length });
      return productos;
    } catch (error) {
      if (error instanceof PresupuestoAgotado) {
        registrarEstado(this.networkId, 'error', motivoSinCupo(), { mercado: pais });
        return [];
      }
      if (!(error instanceof AmazonCreatorsError)) throw error;
      const claves = ['credenciales_incorrectas', 'token_invalido', 'partner_tag', 'marketplace', 'acceso_denegado'].includes(error.codigo);
      registrarEstado(this.networkId, claves ? 'credenciales_rechazadas' : error.codigo === 'no_elegible' ? 'no_elegible' : 'error', error.message, { mercado: pais });
      // Lo que hay que corregir a mano se propaga; lo pasajero deja una lista vacía y su estado (nunca filas de respaldo).
      if (claves || error.codigo === 'peticion_invalida') throw error;
      return [];
    }
  }

  /** La misma pregunta, reciente o en curso, se responde con lo que ya está en memoria. */
  private async sinRepetir(clave: string, pedir: () => Promise<ItemAmazon[]>, etiqueta: string): Promise<CanonicalAffiliateProduct[]> {
    const ahora = Date.now();
    for (const [k, r] of this.recientes) if (ahora - r.en >= REPETIDA_MS) this.recientes.delete(k);
    const previa = this.recientes.get(clave);
    let asins = previa ? await previa.asins : undefined;
    if (!asins || !this.consultado.ofertaVigente(asins, ahora)) {
      const nueva = conCupoAmazon('panel', 8, pedir).then((items) => {
        const propios = items.filter((i) => this.canonicos([i], etiqueta, ahora).length);
        this.consultado.guardar(propios, Date.now());
        return propios.map((i) => i.asin);
      });
      this.recientes.set(clave, { en: ahora, asins: nueva });
      try { asins = await nueva; } catch (error) { this.recientes.delete(clave); throw error; }
    }
    const productos = new Map(this.temporales().map((p) => [p.externalId, p]));
    return asins.flatMap((a) => productos.get(a) ?? []);
  }

  private canonicos(items: ItemAmazon[], etiqueta: string, consultadoEn: number): CanonicalAffiliateProduct[] {
    const en = (ms: number) => new Date(consultadoEn + ms).toISOString();
    return new AmazonProductAdapter(etiqueta).adapt(items).map((p) => ({ ...p, mercado: MERCADO_POR_DEFECTO, marketplaceOrigen: mercadoAmazon(MERCADO_POR_DEFECTO)?.marketplace, envioAMercado: null, syncedAt: en(0), caducaEn: en(VIGENCIA_MS.ficha), ofertaCaducaEn: en(VIGENCIA_MS.oferta) }));
  }

  /** Cerrar la consulta también borra lo que hubiera en memoria. */
  temporales(): CanonicalAffiliateProduct[] {
    const etiqueta = puertaAmazon('consulta_manual').abierta || puertaAmazon('sincronizacion_masiva').abierta ? resolverCredencialesAmazon().credenciales?.etiqueta : undefined;
    if (!etiqueta) { this.olvidar(); return []; }
    return this.consultado.vigentes(Date.now()).flatMap(({ item, caducaEn }) => this.canonicos([item], etiqueta, Date.parse(caducaEn) - VIGENCIA_MS.ficha));
  }

  olvidar(ids?: string[]): number {
    if (!ids) this.recientes.clear();
    this.completos.olvidar(ids);
    return this.consultado.olvidar(ids);
  }

  /** Una llamada cada 10 ASIN, sólo por los que faltan o tienen la oferta caducada (1 h). La pide una persona: mismo permiso y cupo que buscar. */
  async completar(ids: string[]): Promise<void> {
    const puerta = puertaAmazon('consulta_manual'), { credenciales, motivo } = resolverCredencialesAmazon();
    if (!puerta.abierta) throw new ConnectorError(this.networkId, `Amazon no se consulta: ${puerta.motivos.join('; ')}.`);
    if (!credenciales) throw new ConnectorError(this.networkId, motivo);
    const pendientes = [...new Set(ids)].filter((a) => !this.completos.ofertaVigente([a], Date.now()));
    const nuevos = pendientes.filter((a) => !this.completando.has(a));
    for (let i = 0; i < nuevos.length; i += MAX_ASIN) {
      const lote = nuevos.slice(i, i + MAX_ASIN);
      const p = conCupoAmazon('panel', 4, () => getItems(lote, { credenciales, recursos: RECURSOS.completa })).then((r) => { this.completos.guardar(r.items, Date.now()); this.completos.olvidar(r.ausentes); }).finally(() => lote.forEach((a) => this.completando.delete(a)));
      lote.forEach((a) => this.completando.set(a, p));
      await p; // de una en una: si una falla o se acaba el cupo, no se gastan las siguientes
    }
    await Promise.all(pendientes.map((a) => this.completando.get(a)));
  }

  oficial(id: string): ItemVigente | undefined {
    if (!puertaAmazon('consulta_manual').abierta && !puertaAmazon('sincronizacion_masiva').abierta) { this.olvidar(); return undefined; }
    return this.completos.vigente(id, Date.now()) ?? this.consultado.vigente(id, Date.now());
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
