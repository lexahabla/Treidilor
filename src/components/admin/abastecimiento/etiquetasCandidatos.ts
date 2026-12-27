/**
 * TREIDILOR — Panel de abastecimiento · por qué un candidato no se puede publicar, en palabras normales.
 * Un código desconocido se muestra legible, sin inventar un significado.
 */
export const ETIQUETA_CANDIDATO: Record<string, string> = {
  sin_verificacion_comercial: 'falta abrir el anuncio y verificarlo', verificacion_caducada_o_sin_fuente: 'la verificación ha caducado',
  precio_no_corresponde_a_la_variante: 'el precio ha cambiado desde la verificación', disponibilidad_no_confirmada: 'existencias sin confirmar',
  informacion_comercial_insuficiente: 'descripción insuficiente', descripcion_no_esta_en_espanol: 'descripción que no está en español', variante_no_identificada: 'variante sin identificar',
  revision_variantes_ambiguas: 'el título anuncia varias opciones', anuncio_con_variantes: 'el anuncio tiene varias variantes', precio_no_fiable: 'precio poco fiable',
  'precio_no_fiable:descuento': 'descuento poco creíble', 'precio_no_fiable:variacion': 'salto de precio', precio_bajo_minimo: 'por debajo del precio mínimo',
  atribucion_afiliada_no_verificada: 'afiliación sin verificar', enlace_sin_seguimiento_afiliado: 'enlace sin seguimiento de afiliado',
  clasificacion_dudosa: 'categoría dudosa', clasificacion_probable: 'categoría probable, por confirmar', clasificacion_sin_clasificar: 'sin categoría', sin_categoria_destino: 'sin categoría de destino',
  envio_al_mercado_no_verificado: 'envío a España sin verificar', disponibilidad_en_mercado_no_verificada: 'disponibilidad en España sin verificar',
  sincronizacion_antigua: 'información antigua', revision_marca_premium: 'marca de riesgo de falsificación', revision_afirma_original: 'dice ser «original»',
  condicion_no_verificable: 'estado del artículo sin comprobar', segunda_mano_o_abierto: 'usado o abierto', posible_duplicado_de_una_ficha: 'se parece a una ficha publicada',
  duplicado_en_cache: 'repetido en la descarga', rechazado_por_el_administrador: 'rechazado por una persona', eliminado_por_el_administrador: 'eliminado del catálogo por una persona',
  agotado_comprobado: 'agotado al comprobarlo', condicion_no_nueva: 'no es nuevo según la API', sin_stock: 'sin existencias', fuera_de_taxonomia: 'tema que la tienda no vende', mercado_no_admitido: 'de un país no admitido',
  mercado_no_determinado: 'país de venta desconocido', anunciante_excluido: 'vendedor excluido', ambito_no_permitido: 'red o categoría no permitida', moneda_no_corresponde_al_mercado: 'moneda de otro país',
};
export const etiquetaCandidato = (codigo: string): string => ETIQUETA_CANDIDATO[codigo] ?? ETIQUETA_CANDIDATO[codigo.split(':')[0]] ?? codigo.split(':')[0].replace(/_/g, ' ');
