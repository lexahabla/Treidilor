/**
 * TREIDILOR — Panel de abastecimiento · etiquetas legibles de los códigos de la automatización
 * (motivos del programador, de la parada y tipos de alerta). Un código desconocido se muestra tal cual.
 */
export const ETIQUETA_MOTIVO: Record<string, string> = {
  'interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED': 'Interruptor global apagado',
  politica_inexistente: 'No existe la política (todo apagado)',
  politica_con_errores: 'La política tiene errores (bloquea)',
  autoimportacion_desactivada_en_politica: 'Autoimportación desactivada en la política',
  autopublicacion_desactivada_en_politica: 'Autopublicación desactivada en la política',
  estado_ilegible: 'Estado de la automatización dañado (se trata como parada)',
  parada_automatica_activa: 'Parada automática activa',
  presupuesto_api_agotado: 'Presupuesto de API del día agotado',
  lote_del_dia_ya_existe: 'El lote de hoy ya existe (uno al día)',
  otro_proceso_de_catalogo_en_marcha: 'Otro proceso de catálogo en marcha',
  circuito_en_curso: 'Ya hay un circuito en curso',
  limite_diario_cero: 'Límite diario 0',
  error_motor: 'Error del motor de importación',
  integridad: 'Fallo de integridad',
  duplicados: 'Duplicados creados',
  atribucion: 'Atribución de afiliado no verificada',
  anomalia_precio: 'Anomalía de precio o moneda',
  exceso_revision: 'Demasiados registros en revisión',
  presupuesto_api: 'Presupuesto de API superado',
  manual: 'Parada manual',
  retirada_del_catalogo: 'Retirada del catálogo',
  ficha_incompleta: 'Ficha incompleta',
  atribucion_no_verificada: 'Sin seguimiento de afiliado',
  enlace_no_activo: 'Enlace no activo',
  precio_caducado: 'Precio caducado',
  oferta_no_disponible: 'Oferta sin stock',
  no_esta_en_cache: 'Ya no está en la caché de la red',
};

export const etiquetaMotivo = (codigo: string): string => ETIQUETA_MOTIVO[codigo] ?? codigo;
