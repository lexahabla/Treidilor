/**
 * ==============================================================================
 * TREIDILOR — IMPORTACIÓN SEGURA DE INFORMES DE AFILIACIÓN (CSV/TSV) (PURO)
 * ==============================================================================
 * Convierte el informe que el propietario DESCARGA del panel de cada red
 * (Associates Central, eBay Partner Network, portal de AliExpress…) en
 * operaciones del modelo. Nunca accede a paneles privados ni hace scraping.
 *
 * Formatos: los nombres EXACTOS de las columnas exportadas no están todos
 * publicados por las plataformas. Por eso cada «preset» trae nombres
 * candidatos (español e inglés) y el mapeo es CONFIGURABLE y se valida: si una
 * columna obligatoria no aparece, la importación se detiene y el panel pide
 * elegirla. `verificado` indica si los nombres salen de documentación oficial.
 *
 * Validaciones: cabecera, fechas (formato ambiguo = error salvo que se elija),
 * monedas ISO 4217 (y coherencia símbolo/columna), estados, importes
 * (separador decimal ambiguo = error salvo que se elija), duplicados dentro
 * del archivo, coherencia del origen (un informe de eBay no entra como Amazon).
 * No guarda columnas no mapeadas (ni datos personales del comprador).
 * ==============================================================================
 */

import {
  ESTADOS,
  TIPOS,
  claveOperacion,
  r2,
  type EstadoComision,
  type OperacionVenta,
  type Plataforma,
  type TipoOperacion,
} from './modelo';

export const CAMPOS = [
  'transaccionId', 'lineaId', 'productoIdPlataforma', 'idInterno', 'titulo', 'categoria', 'atribucionId',
  'tipo', 'estado', 'fechaPedido', 'fechaConfirmacion', 'fechaPago', 'fechaActualizacion', 'moneda',
  'importeVenta', 'precioUnitario', 'unidades', 'unidadesDevueltas', 'comision',
] as const;
export type CampoMapeo = (typeof CAMPOS)[number];

export const ETIQUETA_CAMPO: Record<CampoMapeo, string> = {
  transaccionId: 'Id de pedido / transacción',
  lineaId: 'Id de línea / subpedido',
  productoIdPlataforma: 'Id del producto en la plataforma (ASIN, item id…)',
  idInterno: 'Id interno de Treidilor (sub-id del enlace)',
  titulo: 'Título del producto',
  categoria: 'Categoría',
  atribucionId: 'Id de seguimiento / campaña',
  tipo: 'Tipo de operación',
  estado: 'Estado de la comisión',
  fechaPedido: 'Fecha del pedido',
  fechaConfirmacion: 'Fecha de confirmación / envío',
  fechaPago: 'Fecha de pago',
  fechaActualizacion: 'Fecha de actualización',
  moneda: 'Moneda',
  importeVenta: 'Valor de la venta',
  precioUnitario: 'Precio unitario',
  unidades: 'Unidades',
  unidadesDevueltas: 'Unidades devueltas',
  comision: 'Comisión',
};

export type FormatoFecha = 'auto' | 'ymd' | 'dmy' | 'mdy';
export type SeparadorDecimal = 'auto' | ',' | '.';

export interface PresetInforme {
  id: string;
  plataforma: Plataforma;
  nombre: string;
  /** true sólo si los nombres de columna proceden de documentación oficial de la plataforma. */
  verificado: boolean;
  nota: string;
  columnas: Partial<Record<CampoMapeo, string[]>>;
  monedaPorDefecto?: string;
  estadoPorDefecto?: EstadoComision;
}

/** Sinónimos comunes para el formato genérico (también sirven de respaldo a los presets). */
const GENERICO: Partial<Record<CampoMapeo, string[]>> = {
  transaccionId: ['id_transaccion', 'transaccion', 'id_pedido', 'pedido', 'order id', 'order_id', 'transaction id', 'transaction_id'],
  lineaId: ['id_linea', 'linea', 'sub order id', 'sub_order_id', 'line id'],
  productoIdPlataforma: ['id_producto_plataforma', 'id_producto', 'product id', 'product_id', 'item id', 'asin', 'goods id', 'goods_id'],
  idInterno: ['id_interno', 'sub_id', 'subid', 'custom id', 'custom_id'],
  titulo: ['titulo', 'producto', 'product title', 'product name', 'item name', 'nombre'],
  categoria: ['categoria', 'category'],
  atribucionId: ['id_seguimiento', 'tracking id', 'tracking_id', 'campana', 'campaign'],
  tipo: ['tipo', 'type', 'event type'],
  estado: ['estado', 'status', 'order status'],
  fechaPedido: ['fecha_pedido', 'fecha', 'order date', 'order time', 'date'],
  fechaConfirmacion: ['fecha_confirmacion', 'confirmation date'],
  fechaPago: ['fecha_pago', 'payment date', 'paid date'],
  fechaActualizacion: ['fecha_actualizacion', 'update date', 'updated'],
  moneda: ['moneda', 'currency'],
  importeVenta: ['importe_venta', 'importe', 'ventas', 'sales', 'amount', 'revenue'],
  precioUnitario: ['precio', 'price', 'precio_unitario'],
  unidades: ['unidades', 'cantidad', 'quantity', 'units'],
  unidadesDevueltas: ['unidades_devueltas', 'devoluciones', 'returns'],
  comision: ['comision', 'commission', 'earnings', 'ganancias'],
};

export const PRESETS: PresetInforme[] = [
  {
    id: 'amazon-ganancias',
    plataforma: 'amazon',
    nombre: 'Amazon Afiliados — Informe de ganancias (descarga CSV/TXT)',
    verificado: false,
    nota: 'Associates Central → Informes → Descargar (Excel, CSV como .txt o XML). La ayuda oficial define las columnas (artículo, precio, artículos enviados, ingresos, ganancias…) pero no publica la cabecera exacta del archivo: revisa el mapeo en la vista previa. Es un informe AGREGADO por artículo y fecha de envío: no trae id de pedido, así que no puede contar pedidos ni seguir cambios de estado. Las ganancias corresponden a artículos enviados (devengadas, no cobradas).',
    columnas: {
      productoIdPlataforma: ['ASIN'],
      titulo: ['Nombre', 'Name', 'Item Name', 'Product Title', 'Título del producto', 'Nombre del artículo', 'Artículo'],
      categoria: ['Categoría', 'Category'],
      atribucionId: ['ID de seguimiento', 'Tracking ID', 'Tracking Id', 'Id. de seguimiento'],
      fechaConfirmacion: ['Fecha de envío', 'Date Shipped', 'Fecha de expedición', 'Shipped Date'],
      precioUnitario: ['Precio', 'Price'],
      unidades: ['Artículos enviados', 'Items Shipped', 'Items Dispatched', 'Artículos expedidos'],
      unidadesDevueltas: ['Devoluciones', 'Returns', 'Artículos devueltos'],
      importeVenta: ['Ingresos', 'Revenue'],
      comision: ['Tarifas de publicidad', 'Ad Fees', 'Earnings', 'Commission Income', 'Ganancias', 'Comisiones'],
    },
    monedaPorDefecto: 'EUR',
    estadoPorDefecto: 'aprobada',
  },
  {
    id: 'ebay-tdr',
    plataforma: 'ebay',
    nombre: 'eBay Partner Network — Transaction Detail Report',
    verificado: true,
    nota: 'Portal de eBay Partner Network → Reports → Transaction Detail → descargar. Columnas tomadas de la guía oficial del TDR (Event Date, Update Date, Sales, Quantity, Earnings, eBay Checkout Transaction ID…); estados Approved / Pending / Reversed. Una devolución aparece como reversión con ganancias negativas.',
    columnas: {
      fechaPedido: ['Event Date'],
      fechaActualizacion: ['Update Date'],
      transaccionId: ['eBay Checkout Transaction ID', 'Checkout Transaction ID', 'Partner Network Transaction ID', 'Transaction ID'],
      lineaId: ['Item ID', 'Item Id'],
      productoIdPlataforma: ['Item ID', 'Item Id'],
      titulo: ['Item Name', 'Item Title'],
      categoria: ['Meta Category Name', 'Leaf Category Name', 'Meta Category ID'],
      atribucionId: ['Campaign Name', 'Campaign ID', 'Tool ID'],
      idInterno: ['Custom ID', 'Custom Id'],
      tipo: ['Event Type'],
      estado: ['Status', 'Transaction Status'],
      unidades: ['Quantity'],
      importeVenta: ['Sales'],
      comision: ['Earnings'],
      moneda: ['Currency'],
    },
    monedaPorDefecto: 'EUR',
  },
  {
    id: 'aliexpress-pedidos',
    plataforma: 'aliexpress',
    nombre: 'AliExpress Portals — Informe de pedidos (exportación del portal)',
    verificado: false,
    nota: 'Exportación de pedidos del portal de afiliados de AliExpress. La documentación oficial del método aliexpress.affiliate.order.list no se pudo leer (página dinámica), así que los nombres de columna NO están verificados: revisa el mapeo. Cada subpedido es una línea.',
    columnas: {
      transaccionId: ['Order ID', 'Order Number', 'Parent Order Number', 'order_id', 'parent_order_number', 'ID del pedido'],
      lineaId: ['Sub Order ID', 'Sub Order Number', 'sub_order_id', 'order_number'],
      productoIdPlataforma: ['Product ID', 'product_id', 'Item ID', 'ID del producto'],
      titulo: ['Product Title', 'Product Name', 'product_title', 'Producto'],
      categoria: ['Category', 'category_name', 'Categoría'],
      atribucionId: ['Tracking ID', 'tracking_id'],
      estado: ['Order Status', 'order_status', 'Status', 'Estado'],
      fechaPedido: ['Order Time', 'Created Time', 'created_time', 'Payment Time', 'paid_time', 'Fecha del pedido'],
      fechaConfirmacion: ['Finished Time', 'finished_time', 'Completed Settlement Time', 'completed_settlement_time'],
      fechaPago: ['Settlement Time', 'Payout Time'],
      moneda: ['Currency', 'settled_currency', 'Moneda'],
      importeVenta: ['Paid Amount', 'paid_amount', 'Estimated Paid Amount', 'Order Amount', 'Importe'],
      unidades: ['Quantity', 'product_count', 'Cantidad'],
      comision: ['Estimated Commission', 'estimated_paid_commission', 'estimated_finished_commission', 'Commission', 'Comisión'],
    },
    monedaPorDefecto: 'EUR',
  },
  {
    id: 'generico',
    plataforma: 'otra',
    nombre: 'Formato genérico de Treidilor (cualquier red, también Temu)',
    verificado: true,
    nota: 'Plantilla propia: columnas id_transaccion, id_linea, id_producto_plataforma, id_interno, titulo, categoria, tipo, estado, fecha_pedido, fecha_confirmacion, fecha_pago, fecha_actualizacion, moneda, importe_venta, unidades, comision. Úsala para Temu u otras redes copiando las cifras de su panel; elige la plataforma correcta.',
    columnas: {},
  },
];

export const presetPorId = (id: string) => PRESETS.find((p) => p.id === id);

/* ─────────────────────────────── Parser CSV ─────────────────────────────── */

export const MAX_BYTES_INFORME = 5 * 1024 * 1024;
export const MAX_FILAS_INFORME = 50_000;

export function detectarSeparador(linea: string): string {
  const candidatos = ['\t', ';', ','];
  let mejor = ',';
  let max = 0;
  for (const c of candidatos) {
    let n = 0;
    let comillas = false;
    for (const ch of linea) {
      if (ch === '"') comillas = !comillas;
      else if (ch === c && !comillas) n++;
    }
    if (n > max) { max = n; mejor = c; }
  }
  return mejor;
}

/** Parser RFC 4180 tolerante: comillas, comillas dobles escapadas, CRLF, BOM. */
export function parsearCsv(texto: string, separador?: string): string[][] {
  const t = texto.replace(/^﻿/, '');
  // Algunos informes traen una línea de título antes de la cabecera: se usa la
  // línea más «separada» de las 10 primeras para elegir el separador.
  const muestra = t.split(/\r?\n/, 10).reduce((mejor, l) => (l.length > mejor.length && /[\t;,]/.test(l) ? l : mejor), '');
  const sep = separador ?? detectarSeparador(muestra);
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = '';
  let comillas = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (comillas) {
      if (ch === '"') {
        if (t[i + 1] === '"') { campo += '"'; i++; } else comillas = false;
      } else campo += ch;
      continue;
    }
    if (ch === '"' && campo === '') { comillas = true; continue; }
    if (ch === sep) { fila.push(campo); campo = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some((c) => c.trim() !== '')) filas.push(fila);
      fila = [];
      continue;
    }
    campo += ch;
  }
  fila.push(campo);
  if (fila.some((c) => c.trim() !== '')) filas.push(fila);
  return filas;
}

/** Normaliza un nombre de columna: minúsculas, sin acentos, sin «($)», «(€)», puntuación. */
export function normalizarCabecera(c: string): string {
  return c
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Mapeo automático: para cada campo, la primera columna del archivo que coincida con un candidato. */
export function mapeoAutomatico(cabeceras: string[], preset: PresetInforme): Record<CampoMapeo, string | null> {
  const norm = cabeceras.map(normalizarCabecera);
  const resultado = {} as Record<CampoMapeo, string | null>;
  for (const campo of CAMPOS) {
    const candidatos = [...(preset.columnas[campo] ?? []), ...(preset.id === 'generico' ? GENERICO[campo] ?? [] : [])];
    let encontrada: string | null = null;
    for (const cand of candidatos) {
      const i = norm.indexOf(normalizarCabecera(cand));
      if (i >= 0) { encontrada = cabeceras[i]; break; }
    }
    resultado[campo] = encontrada;
  }
  return resultado;
}

/** Busca la fila de cabecera en las primeras líneas (algunos informes traen un título antes). */
export function localizarCabecera(filas: string[][], preset: PresetInforme): number {
  let mejor = 0;
  let maxCoinc = -1;
  for (let i = 0; i < Math.min(filas.length, 10); i++) {
    const m = mapeoAutomatico(filas[i], preset);
    const n = Object.values(m).filter(Boolean).length;
    if (n > maxCoinc) { maxCoinc = n; mejor = i; }
  }
  return mejor;
}

/** Huella de cabecera que delata otra plataforma (coherencia del origen del informe). */
export function detectarPlataforma(cabeceras: string[]): Plataforma | null {
  const n = new Set(cabeceras.map(normalizarCabecera));
  if (n.has('ebay checkout transaction id') || n.has('partner network transaction id') || n.has('checkout site')) return 'ebay';
  if (n.has('asin')) return 'amazon';
  if (n.has('sub order id') || n.has('sub order id') || n.has('sub order number') || n.has('parent order number') || (n.has('tracking id') && n.has('order id') && n.has('product id'))) return 'aliexpress';
  if (n.has('goods id')) return 'temu';
  return null;
}

/* ─────────────────────────── Fechas, importes, estados ─────────────────────────── */

export type Resultado<T> = { ok: true; valor: T } | { ok: false; error: string };

function fechaValida(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Fecha → YYYY-MM-DD (la hora y la zona horaria del informe se descartan, sin convertir). */
export function parsearFecha(texto: string, formato: FormatoFecha = 'auto'): Resultado<string> {
  const t = texto.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(t);
  if (m && (formato === 'auto' || formato === 'ymd')) {
    const f = fechaValida(+m[1], +m[2], +m[3]);
    return f ? { ok: true, valor: f } : { ok: false, error: `fecha imposible «${t}»` };
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s,].*)?$/.exec(t);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = +m[3];
    let fmt = formato;
    if (fmt === 'auto') {
      if (a > 12 && b <= 12) fmt = 'dmy';
      else if (b > 12 && a <= 12) fmt = 'mdy';
      else if (a === b) fmt = 'dmy';
      else return { ok: false, error: `fecha ambigua «${t}» (¿día/mes o mes/día?): elige el formato de fecha` };
    }
    const f = fmt === 'mdy' ? fechaValida(y, a, b) : fmt === 'dmy' ? fechaValida(y, b, a) : null;
    return f ? { ok: true, valor: f } : { ok: false, error: `fecha no válida «${t}» para el formato elegido` };
  }
  return { ok: false, error: `formato de fecha no reconocido «${t}»` };
}

const SIMBOLOS: Record<string, string> = { '€': 'EUR', $: 'USD', '£': 'GBP', 'zł': 'PLN', '¥': 'JPY' };
export const MONEDAS_ADMITIDAS = new Set(['EUR', 'USD', 'GBP', 'PLN', 'SEK', 'CHF', 'CNY', 'JPY', 'CAD', 'AUD', 'MXN', 'BRL', 'TRY', 'CZK', 'DKK', 'NOK', 'HUF', 'RON']);

/** Importe con signo; detecta moneda por símbolo/código. Separador ambiguo = error salvo elección. */
export function parsearImporte(texto: string, separador: SeparadorDecimal = 'auto'): Resultado<{ valor: number; moneda?: string }> {
  let t = texto.replace(/[  \s]/g, '');
  if (!t) return { ok: false, error: 'importe vacío' };
  let moneda: string | undefined;
  const codigo = /([A-Za-z]{3})/.exec(t);
  if (codigo && MONEDAS_ADMITIDAS.has(codigo[1].toUpperCase())) { moneda = codigo[1].toUpperCase(); t = t.replace(codigo[1], ''); }
  for (const [s, c] of Object.entries(SIMBOLOS)) {
    if (t.includes(s)) {
      if (moneda && moneda !== c && !(s === '$' && moneda !== 'EUR')) return { ok: false, error: `moneda contradictoria en «${texto.trim()}»` };
      moneda = moneda ?? c;
      t = t.split(s).join('');
    }
  }
  let negativo = false;
  if (/^\(.*\)$/.test(t)) { negativo = true; t = t.slice(1, -1); }
  if (t.endsWith('-')) { negativo = true; t = t.slice(0, -1); }
  if (t.startsWith('-')) { negativo = !negativo; t = t.slice(1); }
  if (t.startsWith('+')) t = t.slice(1);
  if (!/^[\d.,']+$/.test(t)) return { ok: false, error: `importe no numérico «${texto.trim()}»` };
  t = t.replace(/'/g, '');
  let dec: string | null = null;
  const tieneComa = t.includes(',');
  const tienePunto = t.includes('.');
  if (separador !== 'auto') dec = separador;
  else if (tieneComa && tienePunto) dec = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
  else if (tieneComa || tienePunto) {
    const s = tieneComa ? ',' : '.';
    const partes = t.split(s);
    if (partes.length > 2) dec = s === ',' ? '.' : ','; // 1.234.567 → miles
    else if (partes[1].length === 3) return { ok: false, error: `separador decimal ambiguo en «${texto.trim()}»: elige «,» o «.»` };
    else dec = s;
  }
  let limpio = t;
  if (dec === ',') limpio = t.replace(/\./g, '').replace(',', '.');
  else if (dec === '.') limpio = t.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(limpio)) return { ok: false, error: `importe no válido «${texto.trim()}»` };
  const valor = Number(limpio) * (negativo ? -1 : 1);
  if (!Number.isFinite(valor) || Math.abs(valor) > 1e9) return { ok: false, error: `importe fuera de rango «${texto.trim()}»` };
  return { ok: true, valor: { valor: r2(valor), moneda } };
}

const plegar = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Estado de la red → estado normalizado. `null` = valor desconocido (aviso, no se inventa). */
export function normalizarEstado(texto: string): EstadoComision | null {
  const t = plegar(texto);
  if (!t) return null;
  if ((ESTADOS as readonly string[]).includes(t)) return t as EstadoComision;
  if (/^(pending|pendiente|en espera|on hold|payment completed|pago completado|unconfirmed|sin confirmar|en revision|processing)$/.test(t)) return 'pendiente';
  if (/^(approved|aprobad[ao]|confirmed|confirmad[ao]|valid|valido|buyer confirmed receipt|completed|completado|finished|locked|earned|devengad[ao]|shipped|enviado)$/.test(t)) return 'aprobada';
  if (/^(paid|pagad[ao]|paid out|completed settlement|settled|liquidad[ao]|abonad[ao]|cobrad[ao])$/.test(t)) return 'pagada';
  if (/^(rejected|rechazad[ao]|invalid|invalido|declined|denegad[ao]|not eligible|no apto)$/.test(t)) return 'rechazada';
  if (/^(cancelled|canceled|cancelad[ao]|order closed|closed|anulad[ao])$/.test(t)) return 'cancelada';
  if (/^(reversed|revertid[ao]|returned|devuelt[ao]|refunded|reembolsad[ao]|chargeback)$/.test(t)) return 'devuelta';
  return null;
}

export function normalizarTipo(texto: string): TipoOperacion | null {
  const t = plegar(texto);
  if (!t) return null;
  if ((TIPOS as readonly string[]).includes(t)) return t as TipoOperacion;
  if (/(return|devoluc|refund|reembols|reversal|reversed|revers)/.test(t)) return 'devolucion';
  if (/cancel/.test(t)) return 'cancelacion';
  if (/(adjust|ajuste|correct)/.test(t)) return 'ajuste';
  if (/(bonus|bonific|incentive|incentivo|bounty)/.test(t)) return 'bonificacion';
  if (/^(payment|pago|payout|abono)$/.test(t)) return 'pago';
  if (/(sale|venta|purchase|compra|order|pedido|winning bid|bid|buy it now|revenue)/.test(t)) return 'venta';
  return null;
}

/* ───────────────────────────── Conversión a operaciones ───────────────────────────── */

export interface OpcionesImportacion {
  plataforma: Plataforma;
  presetId: string;
  /** Mapeo elegido por el usuario (nombre exacto de columna; '' = sin columna). Sustituye al automático. */
  mapeo?: Partial<Record<CampoMapeo, string>>;
  formatoFecha?: FormatoFecha;
  separadorDecimal?: SeparadorDecimal;
  monedaPorDefecto?: string;
  estadoPorDefecto?: EstadoComision;
}

export interface ErrorFila {
  fila: number;
  error: string;
}

export interface ResultadoAnalisis {
  ok: boolean;
  /** Error que impide importar todo el archivo. */
  errorGeneral?: string;
  codigoError?: 'archivo_vacio' | 'demasiado_grande' | 'demasiadas_filas' | 'origen_incoherente' | 'faltan_columnas' | 'preset_desconocido' | 'moneda_no_valida';
  cabeceras: string[];
  filaCabecera: number;
  mapeo: Record<CampoMapeo, string | null>;
  plataformaDetectada: Plataforma | null;
  operaciones: OperacionVenta[];
  filasDatos: number;
  rechazadas: ErrorFila[];
  avisos: string[];
  duplicadasEnArchivo: number;
  sinIdTransaccion: number;
  periodoDesde?: string;
  periodoHasta?: string;
  monedas: string[];
}

const vacio = (cabeceras: string[] = []): Omit<ResultadoAnalisis, 'ok'> => ({
  cabeceras, filaCabecera: 0, mapeo: Object.fromEntries(CAMPOS.map((c) => [c, null])) as Record<CampoMapeo, string | null>,
  plataformaDetectada: null, operaciones: [], filasDatos: 0, rechazadas: [], avisos: [], duplicadasEnArchivo: 0, sinIdTransaccion: 0, monedas: [],
});

const MAX_TEXTO = 300;

/** Analiza el informe completo. No escribe nada: la escritura la decide quien llama. */
export function analizarInforme(texto: string, opciones: OpcionesImportacion, ahoraISO: string): ResultadoAnalisis {
  const preset = presetPorId(opciones.presetId);
  if (!preset) return { ok: false, codigoError: 'preset_desconocido', errorGeneral: 'Formato de informe desconocido.', ...vacio() };
  if (!texto || !texto.trim()) return { ok: false, codigoError: 'archivo_vacio', errorGeneral: 'El archivo está vacío.', ...vacio() };
  if (texto.length > MAX_BYTES_INFORME) return { ok: false, codigoError: 'demasiado_grande', errorGeneral: 'El informe supera 5 MB: divídelo por periodos.', ...vacio() };
  const monedaDefecto = (opciones.monedaPorDefecto ?? preset.monedaPorDefecto ?? '').toUpperCase();
  if (monedaDefecto && !MONEDAS_ADMITIDAS.has(monedaDefecto)) return { ok: false, codigoError: 'moneda_no_valida', errorGeneral: `Moneda por defecto no válida: ${monedaDefecto}.`, ...vacio() };

  const filas = parsearCsv(texto);
  const filaCabecera = localizarCabecera(filas, preset);
  const cabeceras = (filas[filaCabecera] ?? []).map((c) => c.trim());
  const datos = filas.slice(filaCabecera + 1);
  if (datos.length > MAX_FILAS_INFORME) return { ok: false, codigoError: 'demasiadas_filas', errorGeneral: `El informe tiene más de ${MAX_FILAS_INFORME} filas: divídelo por periodos.`, ...vacio(cabeceras) };

  const auto = mapeoAutomatico(cabeceras, preset);
  const mapeo = { ...auto };
  if (opciones.mapeo) {
    for (const campo of CAMPOS) {
      if (!(campo in opciones.mapeo)) continue;
      const elegido = opciones.mapeo[campo] ?? '';
      mapeo[campo] = elegido && cabeceras.includes(elegido) ? elegido : null;
    }
  }
  const plataformaDetectada = detectarPlataforma(cabeceras);
  const base = { cabeceras, filaCabecera, mapeo, plataformaDetectada };

  if (plataformaDetectada && opciones.plataforma !== 'otra' && plataformaDetectada !== opciones.plataforma) {
    return { ...vacio(cabeceras), ...base, ok: false, codigoError: 'origen_incoherente', errorGeneral: `El archivo parece un informe de ${plataformaDetectada} y lo estás importando como ${opciones.plataforma}.` };
  }
  if (preset.plataforma !== 'otra' && preset.plataforma !== opciones.plataforma) {
    return { ...vacio(cabeceras), ...base, ok: false, codigoError: 'origen_incoherente', errorGeneral: `El formato «${preset.nombre}» es de ${preset.plataforma}, no de ${opciones.plataforma}.` };
  }

  const faltan: string[] = [];
  const hayFecha = mapeo.fechaPedido || mapeo.fechaConfirmacion || mapeo.fechaActualizacion || mapeo.fechaPago;
  if (!hayFecha) faltan.push('una columna de fecha');
  if (!mapeo.importeVenta && !mapeo.comision && !(mapeo.precioUnitario && mapeo.unidades)) faltan.push('una columna de importe o de comisión');
  if (!mapeo.moneda && !monedaDefecto) faltan.push('la moneda (columna o moneda por defecto)');
  if (faltan.length) {
    return { ...vacio(cabeceras), ...base, ok: false, codigoError: 'faltan_columnas', errorGeneral: `Faltan columnas obligatorias: ${faltan.join(', ')}. Elige las columnas en el mapeo.` };
  }

  const idx = Object.fromEntries(CAMPOS.map((c) => [c, mapeo[c] ? cabeceras.indexOf(mapeo[c]!) : -1])) as Record<CampoMapeo, number>;
  const formatoFecha = opciones.formatoFecha ?? 'auto';
  const separador = opciones.separadorDecimal ?? 'auto';
  const estadoDefecto = opciones.estadoPorDefecto ?? preset.estadoPorDefecto ?? 'desconocido';

  const rechazadas: ErrorFila[] = [];
  const avisos = new Set<string>();
  const porClave = new Map<string, OperacionVenta>();
  const apariciones = new Map<string, number>();
  let duplicadas = 0;
  let sinId = 0;
  let desde: string | undefined;
  let hasta: string | undefined;
  const monedas = new Set<string>();
  const estadosDesconocidos = new Set<string>();

  datos.forEach((celdas, i) => {
    const nFila = filaCabecera + i + 2; // nº de línea humano (1 = primera línea del archivo)
    const val = (c: CampoMapeo) => (idx[c] >= 0 ? (celdas[idx[c]] ?? '').trim() : '');
    // Filas de totales/resumen al final de algunos informes: sin fecha ni ids → se ignoran con aviso.
    const err: string[] = [];

    const fechas: Partial<Record<'fechaPedido' | 'fechaConfirmacion' | 'fechaPago' | 'fechaActualizacion', string>> = {};
    for (const c of ['fechaPedido', 'fechaConfirmacion', 'fechaPago', 'fechaActualizacion'] as const) {
      const v = val(c);
      if (!v) continue;
      const r = parsearFecha(v, formatoFecha);
      if (r.ok) fechas[c] = r.valor; else err.push(`${ETIQUETA_CAMPO[c]}: ${r.error}`);
    }
    if (!Object.keys(fechas).length && !err.length) {
      const resto = celdas.join('').trim();
      if (/^(total|totales|summary|resumen)/i.test(celdas[0]?.trim() ?? '') || !resto) {
        avisos.add('Se ignoraron filas de totales o sin fecha al final del informe.');
        return;
      }
      err.push('falta la fecha');
    }

    let monedaFila = val('moneda').toUpperCase();
    if (monedaFila && !MONEDAS_ADMITIDAS.has(monedaFila)) err.push(`moneda no admitida «${monedaFila}»`);
    const importes: Partial<Record<'importeVenta' | 'precioUnitario' | 'comision', number>> = {};
    for (const c of ['importeVenta', 'precioUnitario', 'comision'] as const) {
      const v = val(c);
      if (!v) continue;
      const r = parsearImporte(v, separador);
      if (!r.ok) { err.push(`${ETIQUETA_CAMPO[c]}: ${r.error}`); continue; }
      if (r.valor.moneda) {
        if (monedaFila && r.valor.moneda !== monedaFila) err.push(`${ETIQUETA_CAMPO[c]}: moneda ${r.valor.moneda} distinta de la columna (${monedaFila})`);
        monedaFila = monedaFila || r.valor.moneda;
      }
      importes[c] = r.valor.valor;
    }
    const moneda = monedaFila || monedaDefecto;
    if (!moneda) err.push('falta la moneda');

    const enteros: Partial<Record<'unidades' | 'unidadesDevueltas', number>> = {};
    for (const c of ['unidades', 'unidadesDevueltas'] as const) {
      const v = val(c);
      if (!v) continue;
      // Separador de miles sólo si el patrón es inequívoco (1.234 / 12.345.678); «1.5» no es entero.
      const sinMiles = /^-?\d{1,3}([.\s ]\d{3})+$/.test(v) ? v.replace(/[.\s ]/g, '') : v;
      const n = Number(sinMiles.replace(',', '.'));
      if (!Number.isInteger(n) || Math.abs(n) > 1e6) err.push(`${ETIQUETA_CAMPO[c]}: «${v}» no es un número entero`);
      else enteros[c] = n;
    }

    let importeVenta = importes.importeVenta;
    if (importeVenta === undefined && importes.precioUnitario !== undefined && enteros.unidades !== undefined) {
      // El total sale de las cifras del PROPIO informe (precio × unidades enviadas), nunca del catálogo.
      importeVenta = r2(importes.precioUnitario * enteros.unidades);
    }
    if (importeVenta === undefined && importes.comision === undefined && !err.length) err.push('no hay importe ni comisión');

    let estado: EstadoComision = estadoDefecto;
    const estadoTexto = val('estado');
    if (estadoTexto) {
      const e = normalizarEstado(estadoTexto);
      if (e) estado = e; else { estado = 'desconocido'; estadosDesconocidos.add(estadoTexto.slice(0, 40)); }
    }

    let tipo: TipoOperacion | null = null;
    const tipoTexto = val('tipo');
    if (tipoTexto) {
      tipo = normalizarTipo(tipoTexto);
      if (!tipo) avisos.add(`Tipo de operación desconocido «${tipoTexto.slice(0, 40)}»: se trata como venta o devolución según el signo.`);
    }
    if (!tipo) {
      const negativo = (importes.comision ?? 0) < 0 || (importeVenta ?? 0) < 0;
      tipo = negativo ? 'devolucion' : 'venta';
    }

    if (err.length) {
      rechazadas.push({ fila: nFila, error: err.join('; ') });
      return;
    }

    const corto = (v: string) => (v ? v.slice(0, MAX_TEXTO) : undefined);
    const op: OperacionVenta = {
      clave: '',
      plataforma: opciones.plataforma,
      fuente: 'informe',
      origenInforme: preset.id,
      importacionId: '',
      transaccionId: corto(val('transaccionId')),
      lineaId: corto(val('lineaId')),
      productoIdPlataforma: corto(val('productoIdPlataforma')),
      idInterno: corto(val('idInterno')),
      tituloInforme: corto(val('titulo')),
      categoriaInforme: corto(val('categoria')),
      atribucionId: corto(val('atribucionId')),
      atribucion: 'sin_atribucion',
      tipo,
      estado,
      ...fechas,
      moneda,
      ...(importeVenta !== undefined ? { importeVenta } : {}),
      ...(enteros.unidades !== undefined ? { unidades: enteros.unidades } : {}),
      ...(enteros.unidadesDevueltas !== undefined ? { unidadesDevueltas: enteros.unidadesDevueltas } : {}),
      ...(importes.comision !== undefined ? { comision: importes.comision } : {}),
      creadaEn: ahoraISO,
      actualizadaEn: ahoraISO,
    };
    for (const k of Object.keys(op) as (keyof OperacionVenta)[]) if (op[k] === undefined) delete op[k];

    if (op.transaccionId) {
      op.clave = claveOperacion(op);
      const previa = porClave.get(op.clave);
      if (previa) {
        duplicadas++;
        // Dentro del mismo informe gana la línea con la actualización más reciente (o la última).
        if ((op.fechaActualizacion ?? '') < (previa.fechaActualizacion ?? '')) return;
      }
    } else {
      sinId++;
      const k0 = claveOperacion(op, 0);
      const n = apariciones.get(k0) ?? 0;
      apariciones.set(k0, n + 1);
      op.clave = n === 0 ? k0 : claveOperacion(op, n);
    }
    porClave.set(op.clave, op);
    monedas.add(op.moneda);
    for (const f of Object.values(fechas)) {
      if (!desde || f < desde) desde = f;
      if (!hasta || f > hasta) hasta = f;
    }
  });

  if (estadosDesconocidos.size) avisos.add(`Estados no reconocidos (quedan «Sin estado»): ${[...estadosDesconocidos].slice(0, 5).join(', ')}.`);
  if (duplicadas) avisos.add(`${duplicadas} línea(s) repetida(s) dentro del archivo: se conserva una por transacción.`);
  if (sinId) avisos.add(`${sinId} operación(es) sin id de pedido: el informe es agregado; no se pueden contar pedidos ni seguir cambios de estado de esas líneas.`);
  if (monedas.size > 1) avisos.add(`El informe trae varias monedas (${[...monedas].join(', ')}): los totales se muestran por moneda, sin convertir.`);
  if (!preset.verificado) avisos.add('Formato de columnas no verificado con documentación oficial: comprueba el mapeo antes de importar.');

  return {
    ok: true,
    ...base,
    operaciones: [...porClave.values()],
    filasDatos: datos.length,
    rechazadas,
    avisos: [...avisos],
    duplicadasEnArchivo: duplicadas,
    sinIdTransaccion: sinId,
    periodoDesde: desde,
    periodoHasta: hasta,
    monedas: [...monedas],
  };
}
