/**
 * ==============================================================================
 * TREIDILOR — VENTAS Y COMISIONES DE AFILIACIÓN VERIFICADAS: MODELO (PURO)
 * ==============================================================================
 * Operaciones comerciales que proceden de una FUENTE VERIFICABLE de la
 * plataforma (informe descargado del panel de afiliados o API oficial).
 * Se guardan SEPARADAS de:
 *   - los eventos de tráfico (visitas, clics de salida: analytics.ts), y
 *   - las compras DECLARADAS por usuarios en Mi Radar (salesLedger.ts), que son
 *     una estimación y nunca se suman aquí.
 *
 * Reglas del modelo:
 *   - Nunca se calcula una venta a partir del precio del catálogo × clics.
 *   - Clave estable por plataforma + transacción (+ línea + tipo): reimportar
 *     el mismo informe no duplica y un cambio de estado ACTUALIZA la misma
 *     operación (con historial), nunca crea otra venta.
 *   - Importes con signo: devoluciones, reversiones y ajustes negativos.
 *   - Cada operación conserva su moneda; los totales se agrupan por moneda
 *     (no se suman monedas distintas como si fueran euros).
 *   - Sin datos personales del comprador: sólo los campos de la tabla.
 *
 * Sin dependencias de Node: lo usan el servidor, el cliente y las pruebas.
 * ==============================================================================
 */

export const PLATAFORMAS = ['amazon', 'aliexpress', 'ebay', 'temu', 'otra'] as const;
export type Plataforma = (typeof PLATAFORMAS)[number];

export const ETIQUETA_PLATAFORMA: Record<Plataforma, string> = {
  amazon: 'Amazon',
  aliexpress: 'AliExpress',
  ebay: 'eBay',
  temu: 'Temu',
  otra: 'Otra red',
};

/** Estado de la COMISIÓN de la operación (no del envío del pedido). */
export const ESTADOS = ['pendiente', 'aprobada', 'pagada', 'rechazada', 'cancelada', 'devuelta', 'desconocido'] as const;
export type EstadoComision = (typeof ESTADOS)[number];

export const ETIQUETA_ESTADO: Record<EstadoComision, string> = {
  pendiente: 'Pendiente',
  aprobada: 'Aprobada (confirmada)',
  pagada: 'Pagada',
  rechazada: 'Rechazada',
  cancelada: 'Cancelada',
  devuelta: 'Devuelta / revertida',
  desconocido: 'Sin estado en el informe',
};

/** Estados cuya comisión NO se cobrará (anulada). */
export const ESTADOS_ANULADOS: ReadonlySet<EstadoComision> = new Set(['rechazada', 'cancelada', 'devuelta']);

export const TIPOS = ['venta', 'devolucion', 'cancelacion', 'ajuste', 'bonificacion', 'pago'] as const;
export type TipoOperacion = (typeof TIPOS)[number];

export const ETIQUETA_TIPO: Record<TipoOperacion, string> = {
  venta: 'Venta',
  devolucion: 'Devolución',
  cancelacion: 'Cancelación',
  ajuste: 'Ajuste',
  bonificacion: 'Bonificación',
  pago: 'Pago recibido',
};

export type Atribucion = 'ficha' | 'sin_atribucion' | 'ambigua';

export interface CambioOperacion {
  fecha: string;
  importacionId: string;
  estadoAnterior: EstadoComision;
  comisionAnterior?: number;
  importeAnterior?: number;
}

/** Una operación comercial verificada (una línea del informe de la plataforma). */
export interface OperacionVenta {
  /** Clave estable de deduplicación (plataforma + transacción + línea + tipo). */
  clave: string;
  plataforma: Plataforma;
  /** Cómo llegó: importación de informe o API oficial. */
  fuente: 'informe' | 'api';
  /** Formato/informe de origen (p. ej. `amazon-ganancias`, `ebay-tdr`, `generico`). */
  origenInforme: string;
  /** Última importación que creó o modificó la operación. */
  importacionId: string;
  transaccionId?: string;
  lineaId?: string;
  /** Id del producto en la plataforma (ASIN, item id de eBay, product id de AliExpress, goodsId de Temu). */
  productoIdPlataforma?: string;
  /** Id interno de Treidilor que viene EN el informe (sub-id / custom id de nuestros enlaces). */
  idInterno?: string;
  /** Título tal como lo da el informe. */
  tituloInforme?: string;
  categoriaInforme?: string;
  /** Id de atribución del informe (tracking id, campaña…). */
  atribucionId?: string;
  /** Ficha del catálogo vinculada SÓLO si la correspondencia es inequívoca. */
  productoId?: string;
  atribucion: Atribucion;
  tipo: TipoOperacion;
  estado: EstadoComision;
  /** Fechas YYYY-MM-DD tal como las da la plataforma (sin convertir zona horaria). */
  fechaPedido?: string;
  fechaConfirmacion?: string;
  fechaPago?: string;
  fechaActualizacion?: string;
  /** ISO 4217. */
  moneda: string;
  /** Valor de la venta del COMERCIO atribuida (no es facturación de Treidilor). Con signo. */
  importeVenta?: number;
  unidades?: number;
  unidadesDevueltas?: number;
  /** Comisión de afiliación con signo. */
  comision?: number;
  creadaEn: string;
  actualizadaEn: string;
  historial?: CambioOperacion[];
}

export interface Importacion {
  id: string;
  plataforma: Plataforma;
  origenInforme: string;
  nombreArchivo: string;
  /** Huella del contenido (detecta el mismo informe importado otra vez). */
  huella: string;
  fecha: string;
  usuario: string;
  periodoDesde?: string;
  periodoHasta?: string;
  filas: number;
  nuevas: number;
  actualizadas: number;
  sinCambios: number;
  obsoletas: number;
  rechazadas: number;
  duplicadasEnArchivo: number;
  /** Operaciones sin id de transacción (informes agregados). */
  sinIdTransaccion: number;
}

export interface AlmacenVentas {
  version: 1;
  operaciones: OperacionVenta[];
  importaciones: Importacion[];
}

export const almacenVacio = (): AlmacenVentas => ({ version: 1, operaciones: [], importaciones: [] });

export const MAX_HISTORIAL = 20;
export const MAX_IMPORTACIONES = 500;

/** Hash no criptográfico estable (cyrb53) en base 36: claves sin depender de node:crypto. */
export function hashTexto(texto: string, semilla = 0): string {
  let h1 = 0xdeadbeef ^ semilla;
  let h2 = 0x41c6ce57 ^ semilla;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const normId = (v?: string) => (v ?? '').trim().toLowerCase();

/**
 * Clave estable de una operación.
 * - Con id de transacción: plataforma + transacción + línea (o producto) + tipo.
 *   Un cambio de estado o de importe del MISMO pedido conserva la clave.
 * - Sin id (informes agregados, p. ej. ganancias de Amazon): huella del
 *   contenido de la fila + nº de aparición dentro del informe; reimportar el
 *   mismo informe produce las mismas claves.
 */
export function claveOperacion(
  op: Pick<OperacionVenta, 'plataforma' | 'transaccionId' | 'lineaId' | 'productoIdPlataforma' | 'tipo'> & Partial<OperacionVenta>,
  aparicion = 0,
): string {
  const tx = normId(op.transaccionId);
  if (tx) {
    const linea = normId(op.lineaId) || normId(op.productoIdPlataforma);
    return `${op.plataforma}|tx:${tx}|${linea}|${op.tipo}`;
  }
  const huella = [
    op.origenInforme ?? '',
    normId(op.productoIdPlataforma),
    (op.tituloInforme ?? '').trim().toLowerCase(),
    op.fechaPedido ?? '',
    op.fechaConfirmacion ?? '',
    op.fechaPago ?? '',
    normId(op.atribucionId),
    op.moneda ?? '',
    String(op.importeVenta ?? ''),
    String(op.unidades ?? ''),
    String(op.comision ?? ''),
    op.tipo,
    op.estado ?? '',
  ].join('\u0001');
  return `${op.plataforma}|sin-id:${hashTexto(huella)}|${aparicion}|${op.tipo}`;
}

/** Campos que, si cambian, cuentan como actualización de la operación. */
const CAMPOS_SIGNIFICATIVOS: (keyof OperacionVenta)[] = [
  'estado', 'tipo', 'fechaPedido', 'fechaConfirmacion', 'fechaPago', 'fechaActualizacion', 'moneda',
  'importeVenta', 'unidades', 'unidadesDevueltas', 'comision', 'tituloInforme', 'categoriaInforme',
  'atribucionId', 'idInterno', 'productoIdPlataforma',
];

export function mismasCifras(a: OperacionVenta, b: OperacionVenta): boolean {
  return CAMPOS_SIGNIFICATIVOS.every((k) => (a[k] ?? null) === (b[k] ?? null));
}

export interface ResultadoFusion {
  operaciones: OperacionVenta[];
  nuevas: number;
  actualizadas: number;
  sinCambios: number;
  /** Filas más antiguas que la versión guardada (no la sustituyen). */
  obsoletas: number;
}

/**
 * Fusiona operaciones entrantes con las guardadas por clave.
 * Nunca duplica: misma clave = misma operación. Una fila con fecha de
 * actualización ANTERIOR a la guardada no sobrescribe la versión más nueva.
 */
export function fusionarOperaciones(
  existentes: OperacionVenta[],
  entrantes: OperacionVenta[],
  importacionId: string,
  ahoraISO: string,
): ResultadoFusion {
  const porClave = new Map<string, OperacionVenta>();
  for (const op of existentes) porClave.set(op.clave, op);
  let nuevas = 0;
  let actualizadas = 0;
  let sinCambios = 0;
  let obsoletas = 0;
  for (const entrante of entrantes) {
    const previa = porClave.get(entrante.clave);
    if (!previa) {
      porClave.set(entrante.clave, { ...entrante, importacionId, creadaEn: ahoraISO, actualizadaEn: ahoraISO });
      nuevas++;
      continue;
    }
    if (mismasCifras(previa, entrante)) {
      sinCambios++;
      continue;
    }
    if (previa.fechaActualizacion && entrante.fechaActualizacion && entrante.fechaActualizacion < previa.fechaActualizacion) {
      obsoletas++;
      continue;
    }
    const cambio: CambioOperacion = {
      fecha: ahoraISO,
      importacionId,
      estadoAnterior: previa.estado,
      ...(previa.comision !== undefined ? { comisionAnterior: previa.comision } : {}),
      ...(previa.importeVenta !== undefined ? { importeAnterior: previa.importeVenta } : {}),
    };
    porClave.set(entrante.clave, {
      ...entrante,
      // La vinculación a ficha se recalcula al consultar; se conserva la creación.
      creadaEn: previa.creadaEn,
      actualizadaEn: ahoraISO,
      importacionId,
      historial: [...(previa.historial ?? []), cambio].slice(-MAX_HISTORIAL),
    });
    actualizadas++;
  }
  return { operaciones: [...porClave.values()], nuevas, actualizadas, sinCambios, obsoletas };
}

/* ─────────────────────────── Atribución a fichas ─────────────────────────── */

export interface FichaCatalogo {
  id: string;
  titulo: string;
  categoria: string;
}

export interface IndiceCatalogo {
  /** `plataforma:idEnPlataforma` (minúsculas) → ids de fichas que lo contienen. */
  porIdPlataforma: Map<string, Set<string>>;
  fichas: Map<string, FichaCatalogo>;
}

export const claveIdPlataforma = (plataforma: string, id: string) => `${plataforma}:${normId(id)}`;

/** Normaliza el nombre de red de una ficha/oferta a una plataforma conocida. */
export function plataformaDeRed(red: string | undefined): Plataforma {
  const r = (red ?? '').toLowerCase().replace(/[\s_-]/g, '');
  if (r.includes('amazon')) return 'amazon';
  if (r.includes('aliexpress')) return 'aliexpress';
  if (r.includes('ebay')) return 'ebay';
  if (r.includes('temu')) return 'temu';
  return 'otra';
}

/**
 * Vincula una operación a una ficha SÓLO con una correspondencia inequívoca:
 *   1. id interno de Treidilor presente en el informe que coincide con una ficha, o
 *   2. id del producto en esa plataforma presente en UNA sola ficha.
 * Un clic hacia un producto nunca basta para atribuirle una venta.
 */
export function atribuirOperacion(op: OperacionVenta, indice: IndiceCatalogo): OperacionVenta {
  if (op.idInterno && indice.fichas.has(op.idInterno)) {
    return { ...op, productoId: op.idInterno, atribucion: 'ficha' };
  }
  if (op.productoIdPlataforma) {
    const candidatas = indice.porIdPlataforma.get(claveIdPlataforma(op.plataforma, op.productoIdPlataforma));
    if (candidatas && candidatas.size === 1) {
      return { ...op, productoId: [...candidatas][0], atribucion: 'ficha' };
    }
    if (candidatas && candidatas.size > 1) {
      const { productoId: _p, ...resto } = op;
      return { ...resto, atribucion: 'ambigua' };
    }
  }
  const { productoId: _p, ...resto } = op;
  return { ...resto, atribucion: 'sin_atribucion' };
}

/** Redondeo monetario a céntimos sin errores de coma flotante acumulados. */
export const r2 = (n: number) => Math.round(n * 100) / 100;
