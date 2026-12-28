/**
 * ==============================================================================
 * TREIDILOR — VENTAS Y COMISIONES VERIFICADAS: CONSULTA (PURO)
 * ==============================================================================
 * Filtros, agregados por moneda / plataforma / producto, serie temporal,
 * comparación con el periodo anterior, ordenación, paginación y exportación
 * CSV. Todo se calcula SÓLO a partir de las operaciones importadas de las
 * plataformas: nunca con precios del catálogo ni con clics.
 *
 * Definiciones (por moneda; nunca se mezclan monedas):
 *   ventasBrutas        Σ importe de las ventas (valor de la venta del COMERCIO).
 *   ventasAnuladas      Σ importe de ventas rechazadas/canceladas/devueltas.
 *   devolucionesVentas  Σ |importe| de las líneas negativas (devoluciones…).
 *   ventasNetas         ventasBrutas − ventasAnuladas − devolucionesVentas.
 *   comisionBruta       Σ comisión positiva de las ventas (cualquier estado).
 *   comisionAnulada     Σ comisión de ventas rechazadas/canceladas/devueltas.
 *   reversiones         Σ comisiones negativas de ventas/devoluciones/cancelaciones, SIN la parte
 *                       ya contada como comisión anulada de la misma transacción (eBay «Reversed»
 *                       + línea negativa no resta dos veces; ver marcarReversionesAbsorbidas).
 *   ajustes, bonificaciones  Σ de esos tipos de línea (con signo).
 *   comisionNeta        comisionBruta − comisionAnulada + reversiones + ajustes + bonificaciones
 *                       (ingreso de afiliación tras ajustes; NO es beneficio fiscal ni contable).
 *   pendiente/aprobada/pagada  Σ comisión de las líneas (no anuladas, sin «pago») en ese estado.
 *   cobrado             Σ de las líneas «pago» (liquidaciones) o, si el informe no
 *                       las trae, Σ comisión en estado «pagada».
 * ==============================================================================
 */

import {
  ESTADOS_ANULADOS,
  ETIQUETA_PLATAFORMA,
  PLATAFORMAS,
  type AlmacenVentas,
  type EstadoComision,
  type Importacion,
  type IndiceCatalogo,
  type OperacionVenta,
  type Plataforma,
  atribuirOperacion,
  claveIdPlataforma,
} from './modelo';

export type BaseFecha = 'operacion' | 'pedido' | 'confirmacion' | 'pago' | 'actualizacion';
export const BASES_FECHA: BaseFecha[] = ['operacion', 'pedido', 'confirmacion', 'pago', 'actualizacion'];
export const ETIQUETA_BASE: Record<BaseFecha, string> = {
  operacion: 'Fecha de la operación',
  pedido: 'Fecha del pedido',
  confirmacion: 'Fecha de confirmación',
  pago: 'Fecha de pago',
  actualizacion: 'Última actualización',
};

export type Agrupacion = 'dia' | 'semana' | 'mes' | 'anio';
export const AGRUPACIONES: Agrupacion[] = ['dia', 'semana', 'mes', 'anio'];

export interface FiltrosVentas {
  desde?: string;
  hasta?: string;
  base: BaseFecha;
  plataforma?: Plataforma | '';
  estado?: EstadoComision | '';
  /** Texto libre: título, id interno o id en la plataforma. */
  producto?: string;
  categoria?: string;
  atribucion?: 'ficha' | 'sin_atribucion' | '';
}

export interface OpcionesTabla {
  pagina: number;
  tam: number;
  orden: string;
  dir: 'asc' | 'desc';
}

export const TAM_INICIAL = 10;
export const TAMANOS_PAGINA = [10, 25, 50, 100];

const ISO_DIA = /^\d{4}-\d{2}-\d{2}$/;
export const esFechaISO = (v: unknown): v is string => typeof v === 'string' && ISO_DIA.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export function fechaSegunBase(op: OperacionVenta, base: BaseFecha): string | undefined {
  switch (base) {
    case 'pedido': return op.fechaPedido;
    case 'confirmacion': return op.fechaConfirmacion;
    case 'pago': return op.fechaPago;
    case 'actualizacion': return op.fechaActualizacion ?? op.fechaPedido ?? op.fechaConfirmacion;
    default: return op.fechaPedido ?? op.fechaConfirmacion ?? op.fechaActualizacion ?? op.fechaPago;
  }
}

const plegar = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

export interface ContextoCatalogo {
  fichas: IndiceCatalogo['fichas'];
}

export function categoriaDe(op: OperacionVenta, ctx?: ContextoCatalogo): string {
  const ficha = op.productoId ? ctx?.fichas.get(op.productoId) : undefined;
  return ficha?.categoria || op.categoriaInforme || '';
}

export function tituloDe(op: OperacionVenta, ctx?: ContextoCatalogo): string {
  const ficha = op.productoId ? ctx?.fichas.get(op.productoId) : undefined;
  return ficha?.titulo || op.tituloInforme || op.productoIdPlataforma || '';
}

/** Filtra por todo menos las fechas (base común del periodo actual y el anterior). */
export function filtrarSinFechas(ops: OperacionVenta[], f: FiltrosVentas, ctx?: ContextoCatalogo): OperacionVenta[] {
  const q = f.producto ? plegar(f.producto) : '';
  const cat = f.categoria ? plegar(f.categoria) : '';
  return ops.filter((op) => {
    if (f.plataforma && op.plataforma !== f.plataforma) return false;
    if (f.estado && op.estado !== f.estado) return false;
    if (f.atribucion === 'ficha' && op.atribucion !== 'ficha') return false;
    if (f.atribucion === 'sin_atribucion' && op.atribucion === 'ficha') return false;
    if (cat && plegar(categoriaDe(op, ctx)) !== cat) return false;
    if (q) {
      const texto = plegar(`${tituloDe(op, ctx)} ${op.productoId ?? ''} ${op.productoIdPlataforma ?? ''} ${op.transaccionId ?? ''}`);
      if (!texto.includes(q)) return false;
    }
    return true;
  });
}

export function filtrarPorFechas(ops: OperacionVenta[], f: Pick<FiltrosVentas, 'desde' | 'hasta' | 'base'>): { incluidas: OperacionVenta[]; sinFecha: number } {
  if (!f.desde && !f.hasta) {
    // Sin rango: todas, pero las que no tienen la fecha elegida se cuentan aparte.
    let sinFecha = 0;
    const incluidas = ops.filter((op) => {
      const fecha = fechaSegunBase(op, f.base);
      if (!fecha) { sinFecha++; return false; }
      return true;
    });
    return { incluidas, sinFecha };
  }
  let sinFecha = 0;
  const incluidas = ops.filter((op) => {
    const fecha = fechaSegunBase(op, f.base);
    if (!fecha) { sinFecha++; return false; }
    if (f.desde && fecha < f.desde) return false;
    if (f.hasta && fecha > f.hasta) return false;
    return true;
  });
  return { incluidas, sinFecha };
}

/* ───────────────────────────── Resumen por moneda ───────────────────────────── */

export interface ResumenMoneda {
  moneda: string;
  operaciones: number;
  /** Pedidos distintos; null si el informe no identifica pedidos. */
  pedidos: number | null;
  /** true si alguna venta del grupo no trae id de pedido (el recuento es parcial). */
  pedidosParciales: boolean;
  unidades: number | null;
  ventasBrutas: number;
  ventasAnuladas: number;
  devolucionesVentas: number;
  ventasNetas: number;
  comisionBruta: number;
  comisionAnulada: number;
  reversiones: number;
  ajustes: number;
  bonificaciones: number;
  comisionNeta: number;
  pendiente: number;
  aprobada: number;
  pagada: number;
  sinEstado: number;
  cobrado: number;
  /** cobrado procede de líneas «pago» del informe (true) o de comisiones en estado pagada (false). */
  cobradoDesdeLiquidaciones: boolean;
  /** Aprobada y aún no pagada. */
  pendienteLiquidar: number;
  cancelaciones: number;
  devoluciones: number;
  /** comisionNeta / ventasNetas en %, null sin ventas netas. */
  tasaEfectiva: number | null;
}

const cts = (n: number | undefined) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : 0);
const eur = (c: number) => c / 100;

/** Acumulador en céntimos (sin deriva de coma flotante con miles de líneas). */
function nuevoAcumulador() {
  return {
    operaciones: 0, pedidos: new Set<string>(), ventasSinPedido: 0, ventas: 0, unidades: 0, conUnidades: 0,
    ventasBrutas: 0, ventasAnuladas: 0, devolucionesVentas: 0,
    comisionBruta: 0, comisionAnulada: 0, reversiones: 0, ajustes: 0, bonificaciones: 0,
    pendiente: 0, aprobada: 0, pagada: 0, sinEstado: 0, pagos: 0, hayPagos: false,
    cancelaciones: 0, devoluciones: 0,
  };
}
type Acumulador = ReturnType<typeof nuevoAcumulador>;

/* ─────────────── Una anulación sólo resta UNA vez por transacción ───────────────
 * El Transaction Detail Report de eBay (guía oficial «Understanding the TDR») trata la
 * devolución como una ACTUALIZACIÓN de la transacción original: su estado pasa a «Reversed»
 * y cambia su «Update Date». Si además llega una línea propia con ganancias/ventas negativas
 * de la misma transacción (otro informe, una línea de ajuste o un formato distinto), restar las
 * dos cosas descontaría la comisión dos veces (comisión anulada + reversión).
 * Regla: por transacción (plataforma + id de transacción + línea/artículo + moneda), lo ya
 * anulado en la propia venta (estado rechazada/cancelada/devuelta) ABSORBE las líneas negativas
 * hasta ese importe; sólo el exceso cuenta como reversión adicional. Sin id de transacción no
 * se puede casar nada y no se absorbe (informes agregados).
 * Se calcula sobre TODAS las operaciones antes de filtrar por fechas, para que una venta y su
 * reversión en periodos distintos se casen igual. No modifica las operaciones guardadas. */
interface Absorcion { comision: number; importe: number }
const ABSORBIDO = new WeakMap<OperacionVenta, Absorcion>();
const SIN_ABSORCION: Absorcion = { comision: 0, importe: 0 };

const esLineaNegativa = (op: OperacionVenta) =>
  op.tipo === 'devolucion' || op.tipo === 'cancelacion' || (op.tipo === 'venta' && ((op.comision ?? 0) < 0 || (op.importeVenta ?? 0) < 0));

function claveTransaccion(op: OperacionVenta): string | null {
  const tx = (op.transaccionId ?? '').trim().toLowerCase();
  if (!tx) return null;
  const linea = (op.lineaId ?? '').trim().toLowerCase() || (op.productoIdPlataforma ?? '').trim().toLowerCase();
  return `${op.plataforma}|${tx}|${linea}|${op.moneda}`;
}

/** Marca cuánto de cada línea negativa ya está contado como anulación de su venta (céntimos). */
export function marcarReversionesAbsorbidas(ops: readonly OperacionVenta[]): void {
  const grupos = new Map<string, { anuladoCom: number; anuladoImp: number; negativas: OperacionVenta[] }>();
  for (const op of ops) {
    ABSORBIDO.set(op, SIN_ABSORCION);
    if (op.tipo === 'pago') continue;
    const k = claveTransaccion(op);
    if (!k) continue;
    let g = grupos.get(k);
    if (!g) grupos.set(k, (g = { anuladoCom: 0, anuladoImp: 0, negativas: [] }));
    if (esLineaNegativa(op)) g.negativas.push(op);
    else if (op.tipo === 'venta' && ESTADOS_ANULADOS.has(op.estado)) {
      g.anuladoCom += Math.max(0, cts(op.comision));
      g.anuladoImp += Math.max(0, cts(op.importeVenta));
    }
  }
  for (const g of grupos.values()) {
    if (!g.negativas.length || (g.anuladoCom === 0 && g.anuladoImp === 0)) continue;
    let restoCom = g.anuladoCom;
    let restoImp = g.anuladoImp;
    // Orden estable: la línea negativa más antigua se absorbe primero.
    const negativas = [...g.negativas].sort((a, b) => (a.fechaActualizacion ?? a.fechaPedido ?? '').localeCompare(b.fechaActualizacion ?? b.fechaPedido ?? ''));
    for (const op of negativas) {
      const com = Math.abs(cts(op.comision));
      const imp = Math.abs(cts(op.importeVenta));
      const absCom = Math.min(restoCom, com);
      const absImp = Math.min(restoImp, imp);
      restoCom -= absCom;
      restoImp -= absImp;
      if (absCom || absImp) ABSORBIDO.set(op, { comision: absCom, importe: absImp });
    }
  }
}

/** Céntimos de la línea ya contados como anulación de su venta (0 si no aplica). */
export function absorcionDe(op: OperacionVenta): Absorcion {
  return ABSORBIDO.get(op) ?? SIN_ABSORCION;
}

function acumular(a: Acumulador, op: OperacionVenta): void {
  a.operaciones++;
  const anulada = ESTADOS_ANULADOS.has(op.estado);
  const abs = absorcionDe(op);
  // En una línea negativa, lo absorbido se descuenta de su valor absoluto (conserva el signo); en el resto no hay absorción.
  const neto = (v: number, x: number) => Math.sign(v) * (Math.abs(v) - x);
  const negativa = esLineaNegativa(op);
  const comision = negativa ? neto(cts(op.comision), abs.comision) : cts(op.comision);
  const importe = negativa ? neto(cts(op.importeVenta), abs.importe) : cts(op.importeVenta);
  if (op.tipo === 'pago') {
    a.pagos += comision !== 0 ? comision : importe;
    a.hayPagos = true;
    return;
  }
  if (typeof op.unidades === 'number') { a.unidades += op.unidades; a.conUnidades++; }
  if (op.tipo === 'venta') {
    a.ventas++;
    if (op.transaccionId) a.pedidos.add(op.transaccionId.toLowerCase());
    else a.ventasSinPedido++;
    if (importe > 0) {
      a.ventasBrutas += importe;
      if (anulada) a.ventasAnuladas += importe;
    } else if (importe < 0) {
      a.devolucionesVentas += -importe;
    }
    if (comision > 0) {
      a.comisionBruta += comision;
      if (anulada) a.comisionAnulada += comision;
    } else if (comision < 0) {
      a.reversiones += comision;
    }
    if (op.estado === 'cancelada' || op.estado === 'rechazada') a.cancelaciones++;
    if (op.estado === 'devuelta') a.devoluciones++;
  } else if (op.tipo === 'devolucion' || op.tipo === 'cancelacion') {
    if (importe < 0) a.devolucionesVentas += -importe;
    else if (importe > 0) a.devolucionesVentas += importe; // algunas redes dan la devolución en positivo
    a.reversiones += comision > 0 ? -comision : comision;
    if (op.tipo === 'cancelacion') a.cancelaciones++; else a.devoluciones++;
  } else if (op.tipo === 'ajuste') {
    a.ajustes += comision;
  } else if (op.tipo === 'bonificacion') {
    a.bonificaciones += comision;
  }
  if (!anulada) {
    // Importe con signo que cuenta para el estado (devoluciones restan).
    const efecto = op.tipo === 'devolucion' || op.tipo === 'cancelacion' ? (comision > 0 ? -comision : comision) : comision;
    if (op.estado === 'pendiente') a.pendiente += efecto;
    else if (op.estado === 'aprobada') a.aprobada += efecto;
    else if (op.estado === 'pagada') a.pagada += efecto;
    else if (op.estado === 'desconocido') a.sinEstado += efecto;
  }
}

function cerrar(moneda: string, a: Acumulador): ResumenMoneda {
  const ventasNetas = a.ventasBrutas - a.ventasAnuladas - a.devolucionesVentas;
  const comisionNeta = a.comisionBruta - a.comisionAnulada + a.reversiones + a.ajustes + a.bonificaciones;
  const cobrado = a.hayPagos ? a.pagos : a.pagada;
  return {
    moneda,
    operaciones: a.operaciones,
    pedidos: a.pedidos.size > 0 ? a.pedidos.size : a.ventas > 0 ? null : 0,
    pedidosParciales: a.pedidos.size > 0 && a.ventasSinPedido > 0,
    unidades: a.conUnidades > 0 ? a.unidades : a.operaciones > 0 ? null : 0,
    ventasBrutas: eur(a.ventasBrutas),
    ventasAnuladas: eur(a.ventasAnuladas),
    devolucionesVentas: eur(a.devolucionesVentas),
    ventasNetas: eur(ventasNetas),
    comisionBruta: eur(a.comisionBruta),
    comisionAnulada: eur(a.comisionAnulada),
    reversiones: eur(a.reversiones),
    ajustes: eur(a.ajustes),
    bonificaciones: eur(a.bonificaciones),
    comisionNeta: eur(comisionNeta),
    pendiente: eur(a.pendiente),
    aprobada: eur(a.aprobada),
    pagada: eur(a.pagada),
    sinEstado: eur(a.sinEstado),
    cobrado: eur(cobrado),
    cobradoDesdeLiquidaciones: a.hayPagos,
    pendienteLiquidar: eur(a.aprobada),
    cancelaciones: a.cancelaciones,
    devoluciones: a.devoluciones,
    tasaEfectiva: ventasNetas > 0 ? Math.round((comisionNeta / ventasNetas) * 10000) / 100 : null,
  };
}

/** Orden de monedas: EUR primero, luego por nº de operaciones. */
function ordenarMonedas<T extends { moneda: string; operaciones: number }>(filas: T[]): T[] {
  return filas.sort((a, b) => (a.moneda === 'EUR' ? -1 : b.moneda === 'EUR' ? 1 : b.operaciones - a.operaciones || a.moneda.localeCompare(b.moneda)));
}

export function resumirPorMoneda(ops: OperacionVenta[]): ResumenMoneda[] {
  // Llamada directa con operaciones sin marcar: se casan dentro del propio conjunto.
  if (ops.some((op) => !ABSORBIDO.has(op))) marcarReversionesAbsorbidas(ops);
  const porMoneda = new Map<string, Acumulador>();
  for (const op of ops) {
    let a = porMoneda.get(op.moneda);
    if (!a) { a = nuevoAcumulador(); porMoneda.set(op.moneda, a); }
    acumular(a, op);
  }
  return ordenarMonedas([...porMoneda.entries()].map(([m, a]) => cerrar(m, a)));
}

/* ─────────────────────────── Estado de los datos ─────────────────────────── */

/**
 * sin_datos        nunca se importó nada de la plataforma
 * sin_cobertura    hay importaciones, pero ninguna cubre el periodo filtrado
 * cero_confirmado  un informe cubre el periodo y no tiene operaciones en él
 * con_datos        hay operaciones en el periodo
 */
export type EstadoDatos = 'sin_datos' | 'sin_cobertura' | 'cero_confirmado' | 'con_datos';
export const ETIQUETA_ESTADO_DATOS: Record<EstadoDatos, string> = {
  sin_datos: 'Sin datos: no se ha importado ningún informe',
  sin_cobertura: 'Sin datos para este periodo (ningún informe lo cubre)',
  cero_confirmado: 'Cero confirmado: el informe cubre el periodo y no tiene operaciones',
  con_datos: 'Con datos',
};

/** Días tras los que la última importación se considera desactualizada. */
export const DIAS_DESACTUALIZADO = 7;

export interface FilaPlataforma {
  plataforma: Plataforma;
  etiqueta: string;
  estadoDatos: EstadoDatos;
  ultimaImportacion: string | null;
  desactualizado: boolean;
  fuente: string;
  porMoneda: ResumenMoneda[];
}

function cubrePeriodo(imp: Importacion, desde?: string, hasta?: string): boolean {
  if (!imp.periodoDesde || !imp.periodoHasta) return false;
  if (!desde && !hasta) return true;
  return (!desde || imp.periodoDesde <= desde) && (!hasta || imp.periodoHasta >= hasta);
}

export const FUENTE_PLATAFORMA: Record<Plataforma, string> = {
  amazon: 'Informe de ganancias descargado de Associates Central (importación CSV/TXT)',
  aliexpress: 'Informe de pedidos exportado del portal de afiliados (importación CSV)',
  ebay: 'Transaction Detail Report de eBay Partner Network (importación CSV)',
  temu: 'Sin fuente oficial verificada: sólo importación CSV genérica',
  otra: 'Importación CSV genérica',
};

export function resumirPorPlataforma(
  opsPeriodo: OperacionVenta[],
  importaciones: Importacion[],
  f: Pick<FiltrosVentas, 'desde' | 'hasta' | 'plataforma'>,
  ahora: Date,
): FilaPlataforma[] {
  const plataformas = (f.plataforma ? [f.plataforma] : PLATAFORMAS.filter((p) => p !== 'otra' || importaciones.some((i) => i.plataforma === 'otra'))) as Plataforma[];
  return plataformas.map((p) => {
    const ops = opsPeriodo.filter((o) => o.plataforma === p);
    const imps = importaciones.filter((i) => i.plataforma === p);
    const ultima = imps.reduce<string | null>((m, i) => (!m || i.fecha > m ? i.fecha : m), null);
    let estadoDatos: EstadoDatos;
    if (!imps.length) estadoDatos = 'sin_datos';
    else if (ops.length) estadoDatos = 'con_datos';
    else estadoDatos = imps.some((i) => cubrePeriodo(i, f.desde, f.hasta)) ? 'cero_confirmado' : 'sin_cobertura';
    const desactualizado = !!ultima && ahora.getTime() - Date.parse(ultima) > DIAS_DESACTUALIZADO * 86_400_000;
    return {
      plataforma: p,
      etiqueta: ETIQUETA_PLATAFORMA[p],
      estadoDatos,
      ultimaImportacion: ultima,
      desactualizado,
      fuente: FUENTE_PLATAFORMA[p],
      porMoneda: resumirPorMoneda(ops),
    };
  });
}

/* ───────────────────────────── Tabla por producto ───────────────────────────── */

export interface FilaProducto {
  clave: string;
  titulo: string;
  productoId: string | null;
  atribucion: OperacionVenta['atribucion'];
  plataforma: Plataforma;
  productoIdPlataforma: string;
  categoria: string;
  moneda: string;
  unidades: number | null;
  pedidos: number | null;
  ventas: number;
  comision: number;
  /** Estado dominante (el de más operaciones); «mixto» si hay varios. */
  estado: EstadoComision | 'mixto';
  ultimaFecha: string;
  operaciones: number;
}

export function agruparPorProducto(ops: OperacionVenta[], base: BaseFecha, ctx?: ContextoCatalogo): FilaProducto[] {
  const grupos = new Map<string, { ops: OperacionVenta[] }>();
  for (const op of ops) {
    if (op.tipo === 'pago') continue;
    const id = op.atribucion === 'ficha' && op.productoId
      ? `ficha:${op.productoId}`
      : `sin:${op.plataforma}:${(op.productoIdPlataforma || op.tituloInforme || '—').toLowerCase()}`;
    const clave = `${id}|${op.moneda}`;
    let g = grupos.get(clave);
    if (!g) { g = { ops: [] }; grupos.set(clave, g); }
    g.ops.push(op);
  }
  const filas: FilaProducto[] = [];
  for (const [clave, g] of grupos) {
    const r = resumirPorMoneda(g.ops)[0];
    const primera = g.ops[0];
    const estados = new Map<string, number>();
    let ultimaFecha = '';
    for (const op of g.ops) {
      estados.set(op.estado, (estados.get(op.estado) ?? 0) + 1);
      const fecha = fechaSegunBase(op, base) ?? '';
      if (fecha > ultimaFecha) ultimaFecha = fecha;
    }
    const estado = estados.size === 1 ? (primera.estado) : 'mixto';
    filas.push({
      clave,
      titulo: tituloDe(primera, ctx) || '(sin título en el informe)',
      productoId: primera.atribucion === 'ficha' ? primera.productoId ?? null : null,
      atribucion: primera.atribucion,
      plataforma: primera.plataforma,
      productoIdPlataforma: primera.productoIdPlataforma ?? '',
      categoria: categoriaDe(primera, ctx),
      moneda: primera.moneda,
      unidades: r.unidades,
      pedidos: r.pedidos,
      ventas: r.ventasNetas,
      comision: r.comisionNeta,
      estado,
      ultimaFecha,
      operaciones: r.operaciones,
    });
  }
  return filas;
}

/* ───────────── Ventas propias por producto de la plataforma (catálogo del panel) ───────────── */

/** Lo que dicen los informes de UN producto en UNA moneda. `null` = el informe no trae unidades. */
export interface VentasPropias { moneda: string; unidades: number | null; comision: number }
export interface VentasPorProducto {
  desde: string;
  hasta: string;
  /**
   * Por plataforma: `ceroFiable` = un producto que no aparece en `productos` vendió 0 en los últimos 30 días (hay un informe que cubre el
   * periodo entero y todas sus líneas identifican el producto). Si es false, no aparecer no significa nada.
   */
  plataformas: Record<string, { estado: EstadoDatos; ceroFiable: boolean; ultimaImportacion: string | null }>;
  /** `plataforma:id` (`claveIdPlataforma`) → últimos 30 días e histórico importado. */
  productos: Record<string, { dias30: VentasPropias[]; historico: VentasPropias[] }>;
}

export function ventasPorProducto(almacen: AlmacenVentas, ahora: Date = new Date()): VentasPorProducto {
  const dia = (n: number) => new Date(ahora.getTime() - n * 86_400_000).toISOString().slice(0, 10);
  // 30 días completos hasta ayer: los informes no traen el día en curso.
  const f = { desde: dia(30), hasta: dia(1), base: 'operacion' as const };
  const ops = almacen.operaciones.filter((op) => op.tipo !== 'pago');
  marcarReversionesAbsorbidas(ops);
  const recientes = filtrarPorFechas(ops, f).incluidas;
  const resumir = (lista: OperacionVenta[]): VentasPropias[] => resumirPorMoneda(lista).map((r) => ({ moneda: r.moneda, unidades: r.unidades, comision: r.comisionNeta }));

  const grupos = new Map<string, OperacionVenta[]>();
  for (const op of ops) {
    if (!op.productoIdPlataforma) continue;
    const clave = claveIdPlataforma(op.plataforma, op.productoIdPlataforma);
    const g = grupos.get(clave);
    if (g) g.push(op); else grupos.set(clave, [op]);
  }
  const enPeriodo = new Set(recientes);
  return {
    desde: f.desde,
    hasta: f.hasta,
    plataformas: Object.fromEntries(resumirPorPlataforma(recientes, almacen.importaciones, f, ahora).map((p) => [p.plataforma, {
      estado: p.estadoDatos,
      ceroFiable: almacen.importaciones.some((i) => i.plataforma === p.plataforma && cubrePeriodo(i, f.desde, f.hasta))
        && ops.every((op) => op.plataforma !== p.plataforma || op.tipo === 'ajuste' || op.tipo === 'bonificacion' || (Boolean(op.productoIdPlataforma) && Boolean(fechaSegunBase(op, f.base)))),
      ultimaImportacion: p.ultimaImportacion,
    }])),
    productos: Object.fromEntries([...grupos].map(([clave, g]) => [clave, { dias30: resumir(g.filter((op) => enPeriodo.has(op))), historico: resumir(g) }])),
  };
}

/* ───────────────────────────── Serie temporal ───────────────────────────── */

export interface PuntoSerie {
  clave: string;
  etiqueta: string;
  ventasNetas: number;
  comisionNeta: number;
  operaciones: number;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Semana ISO (YYYY-Www) de una fecha YYYY-MM-DD. */
export function semanaISO(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dia = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dia + 3);
  const anio = d.getUTCFullYear();
  const primerJueves = new Date(Date.UTC(anio, 0, 4));
  const semana = 1 + Math.round(((d.getTime() - primerJueves.getTime()) / 86_400_000 - 3 + ((primerJueves.getUTCDay() + 6) % 7)) / 7);
  return `${anio}-W${String(semana).padStart(2, '0')}`;
}

export function claveGrupo(fecha: string, agrupacion: Agrupacion): string {
  if (agrupacion === 'anio') return fecha.slice(0, 4);
  if (agrupacion === 'mes') return fecha.slice(0, 7);
  if (agrupacion === 'semana') return semanaISO(fecha);
  return fecha;
}

export function etiquetaGrupo(clave: string, agrupacion: Agrupacion): string {
  if (agrupacion === 'anio') return clave;
  if (agrupacion === 'mes') return `${MESES[Number(clave.slice(5, 7)) - 1]} ${clave.slice(2, 4)}`;
  if (agrupacion === 'semana') return `S${clave.slice(6)} ${clave.slice(2, 4)}`;
  return `${clave.slice(8, 10)}/${clave.slice(5, 7)}`;
}

export const MAX_PUNTOS_SERIE = 120;

export function serieTemporal(ops: OperacionVenta[], base: BaseFecha, agrupacion: Agrupacion, moneda: string): { puntos: PuntoSerie[]; recortada: boolean } {
  const grupos = new Map<string, OperacionVenta[]>();
  for (const op of ops) {
    if (op.moneda !== moneda) continue;
    const fecha = fechaSegunBase(op, base);
    if (!fecha) continue;
    const k = claveGrupo(fecha, agrupacion);
    const lista = grupos.get(k);
    if (lista) lista.push(op); else grupos.set(k, [op]);
  }
  const claves = [...grupos.keys()].sort();
  const recortada = claves.length > MAX_PUNTOS_SERIE;
  const visibles = recortada ? claves.slice(-MAX_PUNTOS_SERIE) : claves;
  return {
    recortada,
    puntos: visibles.map((k) => {
      const r = resumirPorMoneda(grupos.get(k)!)[0];
      return { clave: k, etiqueta: etiquetaGrupo(k, agrupacion), ventasNetas: r.ventasNetas, comisionNeta: r.comisionNeta, operaciones: r.operaciones };
    }),
  };
}

/** Periodo inmediatamente anterior de la misma duración. */
export function periodoAnterior(desde: string, hasta: string): { desde: string; hasta: string } {
  const d = Date.parse(`${desde}T00:00:00Z`);
  const h = Date.parse(`${hasta}T00:00:00Z`);
  const dias = Math.round((h - d) / 86_400_000) + 1;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { desde: iso(d - dias * 86_400_000), hasta: iso(d - 86_400_000) };
}

export function variacionPct(actual: number, anterior: number): number | null {
  if (anterior === 0) return actual === 0 ? 0 : null;
  return Math.round(((actual - anterior) / Math.abs(anterior)) * 1000) / 10;
}

/* ─────────────────────────── Ordenación y paginación ─────────────────────────── */

export function ordenarPor<T>(filas: T[], campo: keyof T | string, dir: 'asc' | 'desc'): T[] {
  const signo = dir === 'asc' ? 1 : -1;
  return [...filas].sort((a, b) => {
    const va = (a as Record<string, unknown>)[campo as string];
    const vb = (b as Record<string, unknown>)[campo as string];
    if (va == null && vb == null) return 0;
    if (va == null) return 1; // los vacíos siempre al final
    if (vb == null) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * signo;
    return String(va).localeCompare(String(vb), 'es', { numeric: true, sensitivity: 'base' }) * signo;
  });
}

export interface Pagina<T> {
  filas: T[];
  pagina: number;
  tam: number;
  total: number;
  paginas: number;
  orden: string;
  dir: 'asc' | 'desc';
}

export function paginar<T>(filas: T[], pagina: number, tam: number, orden = '', dir: 'asc' | 'desc' = 'desc'): Pagina<T> {
  const t = TAMANOS_PAGINA.includes(tam) ? tam : TAM_INICIAL;
  const paginas = Math.max(1, Math.ceil(filas.length / t));
  const p = Math.min(Math.max(1, Math.floor(pagina) || 1), paginas);
  return { filas: filas.slice((p - 1) * t, p * t), pagina: p, tam: t, total: filas.length, paginas, orden, dir };
}

/* ─────────────────────────── Filas de operaciones ─────────────────────────── */

export interface FilaOperacion {
  clave: string;
  plataforma: Plataforma;
  tipo: OperacionVenta['tipo'];
  estado: EstadoComision;
  transaccionId: string;
  lineaId: string;
  titulo: string;
  productoId: string | null;
  atribucion: OperacionVenta['atribucion'];
  productoIdPlataforma: string;
  fechaPedido: string;
  fechaConfirmacion: string;
  fechaPago: string;
  fechaActualizacion: string;
  fecha: string;
  moneda: string;
  importeVenta: number | null;
  unidades: number | null;
  comision: number | null;
  origenInforme: string;
  importadaEn: string;
  cambios: number;
}

export function filaOperacion(op: OperacionVenta, base: BaseFecha, ctx?: ContextoCatalogo): FilaOperacion {
  return {
    clave: op.clave,
    plataforma: op.plataforma,
    tipo: op.tipo,
    estado: op.estado,
    transaccionId: op.transaccionId ?? '',
    lineaId: op.lineaId ?? '',
    titulo: tituloDe(op, ctx),
    productoId: op.atribucion === 'ficha' ? op.productoId ?? null : null,
    atribucion: op.atribucion,
    productoIdPlataforma: op.productoIdPlataforma ?? '',
    fechaPedido: op.fechaPedido ?? '',
    fechaConfirmacion: op.fechaConfirmacion ?? '',
    fechaPago: op.fechaPago ?? '',
    fechaActualizacion: op.fechaActualizacion ?? '',
    fecha: fechaSegunBase(op, base) ?? '',
    moneda: op.moneda,
    importeVenta: op.importeVenta ?? null,
    unidades: op.unidades ?? null,
    comision: op.comision ?? null,
    origenInforme: op.origenInforme,
    importadaEn: op.actualizadaEn,
    cambios: op.historial?.length ?? 0,
  };
}

/* ───────────────────────────── Consulta completa ───────────────────────────── */

export const ORDENES_PRODUCTO = ['titulo', 'plataforma', 'unidades', 'pedidos', 'ventas', 'comision', 'estado', 'ultimaFecha'] as const;
export const ORDENES_OPERACION = ['fecha', 'plataforma', 'tipo', 'estado', 'importeVenta', 'comision', 'titulo', 'transaccionId'] as const;

export interface PeticionPanel {
  filtros: FiltrosVentas;
  agrupacion: Agrupacion;
  moneda?: string;
  productos: OpcionesTabla;
  operaciones: OpcionesTabla;
}

export interface VistaPanel {
  generadoEn: string;
  filtros: FiltrosVentas;
  agrupacion: Agrupacion;
  totalOperacionesGuardadas: number;
  operacionesFiltradas: number;
  sinFechaBase: number;
  resumen: ResumenMoneda[];
  anterior: { desde: string; hasta: string; resumen: ResumenMoneda[] } | null;
  plataformas: FilaPlataforma[];
  monedas: string[];
  monedaSerie: string | null;
  serie: { puntos: PuntoSerie[]; recortada: boolean };
  productos: Pagina<FilaProducto>;
  operaciones: Pagina<FilaOperacion>;
  categorias: string[];
  importaciones: Importacion[];
  ultimaImportacion: string | null;
}

function validarOrden(orden: string, permitidos: readonly string[], porDefecto: string): string {
  return permitidos.includes(orden) ? orden : porDefecto;
}

/** Calcula todo el panel de una vez (servidor). Rendimiento: lineal en nº de operaciones. */
export function consultarPanel(
  almacen: AlmacenVentas,
  peticion: PeticionPanel,
  indice: IndiceCatalogo | null,
  ahora: Date = new Date(),
): VistaPanel {
  const ctx = indice ? { fichas: indice.fichas } : undefined;
  const todas = indice ? almacen.operaciones.map((op) => atribuirOperacion(op, indice)) : almacen.operaciones;
  marcarReversionesAbsorbidas(todas);
  const f = peticion.filtros;
  const base = filtrarSinFechas(todas, f, ctx);
  const { incluidas, sinFecha } = filtrarPorFechas(base, f);

  const resumen = resumirPorMoneda(incluidas);
  let anterior: VistaPanel['anterior'] = null;
  if (f.desde && f.hasta) {
    const prev = periodoAnterior(f.desde, f.hasta);
    anterior = { ...prev, resumen: resumirPorMoneda(filtrarPorFechas(base, { ...prev, base: f.base }).incluidas) };
  }

  const monedas = resumen.map((r) => r.moneda);
  const monedaSerie = peticion.moneda && monedas.includes(peticion.moneda) ? peticion.moneda : monedas[0] ?? null;
  const serie = monedaSerie ? serieTemporal(incluidas, f.base, peticion.agrupacion, monedaSerie) : { puntos: [], recortada: false };

  const po = peticion.productos;
  const ordenProd = validarOrden(po.orden, ORDENES_PRODUCTO, 'comision');
  const productos = paginar(ordenarPor(agruparPorProducto(incluidas, f.base, ctx), ordenProd, po.dir), po.pagina, po.tam, ordenProd, po.dir);

  const oo = peticion.operaciones;
  const ordenOps = validarOrden(oo.orden, ORDENES_OPERACION, 'fecha');
  // Se ordena sobre filas ligeras y sólo se construye el detalle de la página.
  const ordenadas = ordenarPor(incluidas.map((op) => ({ op, fecha: fechaSegunBase(op, f.base) ?? '', plataforma: op.plataforma, tipo: op.tipo, estado: op.estado, importeVenta: op.importeVenta ?? null, comision: op.comision ?? null, titulo: tituloDe(op, ctx), transaccionId: op.transaccionId ?? null })), ordenOps, oo.dir);
  const paginaOps = paginar(ordenadas, oo.pagina, oo.tam, ordenOps, oo.dir);
  const operaciones: Pagina<FilaOperacion> = { ...paginaOps, filas: paginaOps.filas.map((x) => filaOperacion(x.op, f.base, ctx)) };

  const categorias = [...new Set(todas.map((op) => categoriaDe(op, ctx)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const importaciones = [...almacen.importaciones].sort((a, b) => b.fecha.localeCompare(a.fecha));

  return {
    generadoEn: ahora.toISOString(),
    filtros: f,
    agrupacion: peticion.agrupacion,
    totalOperacionesGuardadas: almacen.operaciones.length,
    operacionesFiltradas: incluidas.length,
    sinFechaBase: sinFecha,
    resumen,
    anterior,
    plataformas: resumirPorPlataforma(incluidas, almacen.importaciones, f, ahora),
    monedas,
    monedaSerie,
    serie,
    productos,
    operaciones,
    categorias,
    importaciones: importaciones.slice(0, TAM_INICIAL),
    ultimaImportacion: importaciones[0]?.fecha ?? null,
  };
}

/* ───────────────────────── Lectura de parámetros (URL) ───────────────────────── */

/**
 * Periodo inicial de «Ventas y comisiones» a partir del calendario del bloque de
 * tráfico (?dia, ?mes, ?anio, ?dias): el mismo periodo de partida, datos independientes.
 */
export function rangoDesdeParamsTrafico(params: URLSearchParams, hoy: Date = new Date()): { desde: string; hasta: string } {
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const dia = params.get('dia');
  if (esFechaISO(dia)) return { desde: dia, hasta: dia };
  const mes = params.get('mes');
  if (mes && /^\d{4}-\d{2}$/.test(mes)) {
    const [y, m] = mes.split('-').map(Number);
    if (m >= 1 && m <= 12) return { desde: `${mes}-01`, hasta: iso(Date.UTC(y, m, 0)) };
  }
  const anio = params.get('anio');
  if (anio && /^\d{4}$/.test(anio)) return { desde: `${anio}-01-01`, hasta: `${anio}-12-31` };
  const n = [7, 30, 90, 365].includes(Number(params.get('dias'))) ? Number(params.get('dias')) : 30;
  return { desde: iso(hoy.getTime() - (n - 1) * 86_400_000), hasta: iso(hoy.getTime()) };
}

const entero = (v: string | null, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : def;
};

export function peticionDesdeParams(params: URLSearchParams): PeticionPanel {
  const desde = params.get('desde');
  const hasta = params.get('hasta');
  const baseRaw = params.get('base') as BaseFecha;
  const plat = params.get('plataforma') as Plataforma;
  const estado = params.get('estado') as EstadoComision;
  const atrib = params.get('atribucion');
  const agr = params.get('agrupacion') as Agrupacion;
  const dir = (v: string | null): 'asc' | 'desc' => (v === 'asc' ? 'asc' : 'desc');
  return {
    filtros: {
      desde: esFechaISO(desde) ? desde : undefined,
      hasta: esFechaISO(hasta) ? hasta : undefined,
      base: BASES_FECHA.includes(baseRaw) ? baseRaw : 'operacion',
      plataforma: (PLATAFORMAS as readonly string[]).includes(plat) ? plat : '',
      estado: (['pendiente', 'aprobada', 'pagada', 'rechazada', 'cancelada', 'devuelta', 'desconocido'] as string[]).includes(estado) ? estado : '',
      producto: (params.get('producto') ?? '').slice(0, 120),
      categoria: (params.get('categoria') ?? '').slice(0, 120),
      atribucion: atrib === 'ficha' || atrib === 'sin_atribucion' ? atrib : '',
    },
    agrupacion: AGRUPACIONES.includes(agr) ? agr : 'dia',
    moneda: /^[A-Z]{3}$/.test(params.get('moneda') ?? '') ? params.get('moneda')! : undefined,
    productos: { pagina: entero(params.get('pp'), 1), tam: entero(params.get('pt'), TAM_INICIAL), orden: params.get('po') ?? 'comision', dir: dir(params.get('pd')) },
    operaciones: { pagina: entero(params.get('op'), 1), tam: entero(params.get('ot'), TAM_INICIAL), orden: params.get('oo') ?? 'fecha', dir: dir(params.get('od')) },
  };
}

export function paramsDesdePeticion(p: PeticionPanel): URLSearchParams {
  const q = new URLSearchParams();
  const f = p.filtros;
  if (f.desde) q.set('desde', f.desde);
  if (f.hasta) q.set('hasta', f.hasta);
  if (f.base !== 'operacion') q.set('base', f.base);
  if (f.plataforma) q.set('plataforma', f.plataforma);
  if (f.estado) q.set('estado', f.estado);
  if (f.producto) q.set('producto', f.producto);
  if (f.categoria) q.set('categoria', f.categoria);
  if (f.atribucion) q.set('atribucion', f.atribucion);
  if (p.agrupacion !== 'dia') q.set('agrupacion', p.agrupacion);
  if (p.moneda) q.set('moneda', p.moneda);
  q.set('pp', String(p.productos.pagina)); q.set('pt', String(p.productos.tam)); q.set('po', p.productos.orden); q.set('pd', p.productos.dir);
  q.set('op', String(p.operaciones.pagina)); q.set('ot', String(p.operaciones.tam)); q.set('oo', p.operaciones.orden); q.set('od', p.operaciones.dir);
  return q;
}

/* ───────────────────────────── Exportación CSV ───────────────────────────── */

/** Celda CSV (separador «;», decimales con coma para Excel en español) sin fórmulas inyectables. */
export function celdaCsv(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportarCsv(cabeceras: { campo: string; titulo: string }[], filas: Record<string, unknown>[]): string {
  const lineas = [cabeceras.map((c) => celdaCsv(c.titulo)).join(';')];
  for (const fila of filas) lineas.push(cabeceras.map((c) => celdaCsv(fila[c.campo])).join(';'));
  return `﻿${lineas.join('\r\n')}\r\n`;
}

export const COLUMNAS_CSV_OPERACIONES = [
  { campo: 'plataforma', titulo: 'Plataforma' },
  { campo: 'tipo', titulo: 'Tipo' },
  { campo: 'estado', titulo: 'Estado de la comisión' },
  { campo: 'transaccionId', titulo: 'Id de transacción' },
  { campo: 'lineaId', titulo: 'Id de línea' },
  { campo: 'productoIdPlataforma', titulo: 'Id del producto en la plataforma' },
  { campo: 'productoId', titulo: 'Id interno (ficha)' },
  { campo: 'titulo', titulo: 'Producto' },
  { campo: 'fechaPedido', titulo: 'Fecha del pedido' },
  { campo: 'fechaConfirmacion', titulo: 'Fecha de confirmación' },
  { campo: 'fechaPago', titulo: 'Fecha de pago' },
  { campo: 'fechaActualizacion', titulo: 'Última actualización' },
  { campo: 'moneda', titulo: 'Moneda' },
  { campo: 'importeVenta', titulo: 'Valor de la venta del comercio' },
  { campo: 'unidades', titulo: 'Unidades' },
  { campo: 'comision', titulo: 'Comisión' },
  { campo: 'origenInforme', titulo: 'Informe de origen' },
  { campo: 'importadaEn', titulo: 'Importada/actualizada' },
];

export const COLUMNAS_CSV_PRODUCTOS = [
  { campo: 'titulo', titulo: 'Producto' },
  { campo: 'productoId', titulo: 'Id interno (ficha)' },
  { campo: 'plataforma', titulo: 'Plataforma' },
  { campo: 'productoIdPlataforma', titulo: 'Id del producto en la plataforma' },
  { campo: 'categoria', titulo: 'Categoría' },
  { campo: 'moneda', titulo: 'Moneda' },
  { campo: 'unidades', titulo: 'Unidades' },
  { campo: 'pedidos', titulo: 'Pedidos' },
  { campo: 'ventas', titulo: 'Valor de ventas neto del comercio' },
  { campo: 'comision', titulo: 'Comisión neta' },
  { campo: 'estado', titulo: 'Estado' },
  { campo: 'ultimaFecha', titulo: 'Última fecha' },
];

/** Todas las filas filtradas (sin paginar) para exportar. */
export function filasParaExportar(
  almacen: AlmacenVentas,
  peticion: PeticionPanel,
  indice: IndiceCatalogo | null,
  tabla: 'operaciones' | 'productos',
): Record<string, unknown>[] {
  const ctx = indice ? { fichas: indice.fichas } : undefined;
  const todas = indice ? almacen.operaciones.map((op) => atribuirOperacion(op, indice)) : almacen.operaciones;
  marcarReversionesAbsorbidas(todas);
  const { incluidas } = filtrarPorFechas(filtrarSinFechas(todas, peticion.filtros, ctx), peticion.filtros);
  if (tabla === 'productos') {
    const o = peticion.productos;
    return ordenarPor(agruparPorProducto(incluidas, peticion.filtros.base, ctx), validarOrden(o.orden, ORDENES_PRODUCTO, 'comision'), o.dir) as unknown as Record<string, unknown>[];
  }
  const o = peticion.operaciones;
  return ordenarPor(incluidas.map((op) => filaOperacion(op, peticion.filtros.base, ctx)), validarOrden(o.orden, ORDENES_OPERACION, 'fecha'), o.dir) as unknown as Record<string, unknown>[];
}

export const etiquetaPlataforma = (p: string) => ETIQUETA_PLATAFORMA[p as Plataforma] ?? p;
