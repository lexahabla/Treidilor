/**
 * ==============================================================================
 * TREIDILOR — VENTAS Y COMISIONES VERIFICADAS: MARCADO HTML (PURO)
 * ==============================================================================
 * Mismo marcado en el servidor (primer pintado) y en el cliente (al filtrar,
 * ordenar o paginar sin recargar). Todo texto variable se escapa. Las tablas
 * pintan SÓLO la página pedida (10 filas al principio): con miles de
 * operaciones nunca hay miles de filas ocultas en el DOM.
 * Clases `va-*`: estilos en AffiliateSalesPanel.astro (los módulos de src/lib
 * no los escanea Tailwind).
 * ==============================================================================
 */

import { ETIQUETA_ESTADO, ETIQUETA_PLATAFORMA, ETIQUETA_TIPO, type EstadoComision, type Plataforma } from './modelo';
import {
  ETIQUETA_BASE,
  ETIQUETA_ESTADO_DATOS,
  TAMANOS_PAGINA,
  variacionPct,
  type FilaOperacion,
  type FilaProducto,
  type Pagina,
  type ResumenMoneda,
  type VistaPanel,
} from './consulta';

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

const formatos = new Map<string, Intl.NumberFormat>();
export function fmtDinero(valor: number | null | undefined, moneda: string): string {
  if (valor == null || !Number.isFinite(valor)) return '—';
  let f = formatos.get(moneda);
  if (!f) {
    try {
      f = new Intl.NumberFormat('es-ES', { style: 'currency', currency: moneda, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    } catch {
      f = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    formatos.set(moneda, f);
  }
  return f.format(valor);
}

const fmtN = new Intl.NumberFormat('es-ES');
export const fmtNum = (v: number | null | undefined) => (v == null ? '—' : fmtN.format(v));
export const fmtPct = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1).replace('.', ',')} %`);
export function fmtFecha(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return d && m && y ? `${d}/${m}/${y}` : esc(iso);
}
export function fmtFechaHora(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${fmtFecha(iso.slice(0, 10))} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

const etqPlat = (p: string) => ETIQUETA_PLATAFORMA[p as Plataforma] ?? p;
const etqEstado = (e: string) => (e === 'mixto' ? 'Varios estados' : ETIQUETA_ESTADO[e as EstadoComision] ?? e);

function insignia(texto: string, tono: 'ok' | 'aviso' | 'malo' | 'neutro' | 'info'): string {
  return `<span class="va-insignia va-insignia--${tono}">${esc(texto)}</span>`;
}

function tonoEstado(e: string): 'ok' | 'aviso' | 'malo' | 'neutro' | 'info' {
  if (e === 'pagada') return 'ok';
  if (e === 'aprobada') return 'info';
  if (e === 'pendiente') return 'aviso';
  if (e === 'rechazada' || e === 'cancelada' || e === 'devuelta') return 'malo';
  return 'neutro';
}

function variacion(actual: number, anterior: number | undefined): string {
  if (anterior === undefined) return '';
  const v = variacionPct(actual, anterior);
  if (v === null) return '<span class="va-var va-var--neutro">nuevo frente al periodo anterior (antes 0)</span>';
  const signo = v > 0 ? '▲' : v < 0 ? '▼' : '=';
  const tono = v > 0 ? 'sube' : v < 0 ? 'baja' : 'neutro';
  return `<span class="va-var va-var--${tono}"><span aria-hidden="true">${signo}</span> ${esc(`${v > 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')} %`)} frente al periodo anterior</span>`;
}

function kpi(titulo: string, valor: string, nota: string, ayuda: string, extra = ''): string {
  return `<div class="va-kpi"><span class="va-kpi-titulo" title="${esc(ayuda)}">${esc(titulo)}</span><strong class="va-kpi-valor">${valor}</strong><span class="va-kpi-nota">${nota}</span>${extra}</div>`;
}

/* ───────────────────────────── Resumen ───────────────────────────── */

function bloqueMoneda(r: ResumenMoneda, anterior?: ResumenMoneda): string {
  const m = r.moneda;
  const pedidos = r.pedidos === null ? 'No disponible' : `${fmtNum(r.pedidos)}${r.pedidosParciales ? ' (parcial)' : ''}`;
  const notaPedidos = r.pedidos === null ? 'El informe no identifica pedidos (agregado)' : r.pedidosParciales ? 'Algunas líneas no traen id de pedido' : 'Pedidos distintos del informe';
  const cobradoNota = r.cobradoDesdeLiquidaciones ? 'Pagos recibidos según el informe' : 'Comisiones en estado «pagada»';
  return `
  <div class="va-moneda" data-va-moneda="${esc(m)}">
    <h4 class="va-moneda-titulo">Importes en ${esc(m)} <span class="va-sutil">(${fmtNum(r.operaciones)} operaciones; sin convertir a otras monedas)</span></h4>
    <p class="va-grupo-titulo">Ventas del comercio atribuidas</p>
    <div class="va-kpis">
      ${kpi('Valor bruto de ventas', fmtDinero(r.ventasBrutas, m), 'Ventas del comercio atribuidas a tus enlaces. No es facturación de Treidilor.', 'Suma del valor de las ventas que la plataforma atribuye a tus enlaces, antes de cancelaciones y devoluciones.')}
      ${kpi('Canceladas y devueltas', fmtDinero(r.ventasAnuladas + r.devolucionesVentas, m), `${fmtNum(r.cancelaciones)} cancelaciones · ${fmtNum(r.devoluciones)} devoluciones`, 'Valor de ventas anuladas (rechazadas/canceladas/devueltas) más líneas de devolución.')}
      ${kpi('Valor neto de ventas', fmtDinero(r.ventasNetas, m), 'Tras cancelaciones y devoluciones', 'Valor bruto menos cancelaciones y devoluciones.', variacion(r.ventasNetas, anterior?.ventasNetas))}
      ${kpi('Pedidos', esc(pedidos), notaPedidos, 'Número de pedidos distintos según el id de pedido del informe.')}
      ${kpi('Unidades', r.unidades === null ? 'No disponible' : fmtNum(r.unidades), r.unidades === null ? 'El informe no trae unidades' : 'Artículos según el informe', 'Unidades vendidas/enviadas según el informe de la plataforma.')}
    </div>
    <p class="va-grupo-titulo">Comisiones generadas</p>
    <div class="va-kpis">
      ${kpi('Comisión bruta', fmtDinero(r.comisionBruta, m), 'Generada por las ventas, en cualquier estado', 'Suma de las comisiones positivas de las ventas.')}
      ${kpi('Anuladas y revertidas', fmtDinero(-(r.comisionAnulada) + r.reversiones, m), 'Comisiones de ventas anuladas y reversiones', 'Comisión de ventas rechazadas/canceladas/devueltas y líneas negativas (reversiones).')}
      ${kpi('Ajustes y bonificaciones', fmtDinero(r.ajustes + r.bonificaciones, m), `Ajustes ${fmtDinero(r.ajustes, m)} · bonificaciones ${fmtDinero(r.bonificaciones, m)}`, 'Líneas de ajuste y de bonificación del informe, con signo.')}
      ${kpi('Comisión neta', fmtDinero(r.comisionNeta, m), 'Ingreso de afiliación tras ajustes. No es beneficio fiscal ni contable.', 'Comisión bruta − anuladas + reversiones + ajustes + bonificaciones.', variacion(r.comisionNeta, anterior?.comisionNeta))}
      ${kpi('Tasa efectiva', fmtPct(r.tasaEfectiva), 'Comisión neta ÷ valor neto de ventas', 'Porcentaje real que te paga la plataforma sobre las ventas netas atribuidas.')}
    </div>
    <p class="va-grupo-titulo">Estado de cobro</p>
    <div class="va-kpis">
      ${kpi('Pendiente', fmtDinero(r.pendiente, m), 'Aún sin confirmar por la plataforma', 'Comisiones en estado pendiente (pueden anularse).')}
      ${kpi('Aprobada, sin cobrar', fmtDinero(r.pendienteLiquidar, m), 'Confirmada y pendiente de liquidación', 'Comisiones aprobadas/confirmadas que todavía no figuran como pagadas.')}
      ${kpi('Cobrado', fmtDinero(r.cobrado, m), cobradoNota, 'Pagos recibidos (líneas de pago del informe) o comisiones en estado pagada.')}
      ${r.sinEstado ? kpi('Sin estado', fmtDinero(r.sinEstado, m), 'El informe no indica el estado', 'Comisiones cuyo estado no viene en el informe.') : ''}
    </div>
  </div>`;
}

export function renderResumen(v: VistaPanel): string {
  const avisoBase = v.sinFechaBase > 0
    ? `<p class="va-aviso">${esc(`${fmtNum(v.sinFechaBase)} operación(es) no tienen «${ETIQUETA_BASE[v.filtros.base].toLowerCase()}» y quedan fuera con esta base de fecha.`)}</p>`
    : '';
  if (!v.resumen.length) {
    const algunaImportacion = v.plataformas.some((p) => p.estadoDatos !== 'sin_datos');
    const texto = v.totalOperacionesGuardadas === 0 && !algunaImportacion
      ? 'Todavía no hay ventas verificadas: ninguna plataforma está conectada y no se ha importado ningún informe. Importa el informe descargado del panel de afiliados (más abajo) para ver cifras reales. Aquí nunca se muestran datos de ejemplo ni estimaciones.'
      : 'No hay operaciones verificadas que coincidan con el periodo y los filtros elegidos. Revisa en la tabla por plataforma si es un «cero confirmado» o si falta el informe de ese periodo.';
    return `<div class="va-vacio" role="status">${esc(texto)}</div>${avisoBase}`;
  }
  const anterior = v.anterior;
  const encabezadoAnterior = anterior
    ? `<p class="va-sutil">Comparación con el periodo anterior: ${fmtFecha(anterior.desde)} – ${fmtFecha(anterior.hasta)}.</p>`
    : '<p class="va-sutil">Elige un rango «desde/hasta» para comparar con el periodo anterior.</p>';
  return `${encabezadoAnterior}${avisoBase}${v.resumen.map((r) => bloqueMoneda(r, anterior ? anterior.resumen.find((a) => a.moneda === r.moneda) ?? { ...vacioMoneda(r.moneda) } : undefined)).join('')}`;
}

function vacioMoneda(moneda: string): ResumenMoneda {
  return {
    moneda, operaciones: 0, pedidos: 0, pedidosParciales: false, unidades: 0, ventasBrutas: 0, ventasAnuladas: 0, devolucionesVentas: 0, ventasNetas: 0,
    comisionBruta: 0, comisionAnulada: 0, reversiones: 0, ajustes: 0, bonificaciones: 0, comisionNeta: 0, pendiente: 0, aprobada: 0, pagada: 0,
    sinEstado: 0, cobrado: 0, cobradoDesdeLiquidaciones: false, pendienteLiquidar: 0, cancelaciones: 0, devoluciones: 0, tasaEfectiva: null,
  };
}

/* ───────────────────────────── Por plataforma ───────────────────────────── */

export function renderPlataformas(v: VistaPanel): string {
  const filas: string[] = [];
  for (const p of v.plataformas) {
    const estadoTono = p.estadoDatos === 'con_datos' ? 'ok' : p.estadoDatos === 'cero_confirmado' ? 'info' : p.estadoDatos === 'sin_cobertura' ? 'aviso' : 'neutro';
    const estado = `${insignia(ETIQUETA_ESTADO_DATOS[p.estadoDatos], estadoTono)}${p.desactualizado ? ` ${insignia('Puede estar desactualizado', 'aviso')}` : ''}`;
    const ultima = p.ultimaImportacion ? fmtFechaHora(p.ultimaImportacion) : 'Nunca';
    const monedas = p.porMoneda.length ? p.porMoneda : [null];
    monedas.forEach((r, i) => {
      filas.push(`<tr>
        <th scope="row">${i === 0 ? esc(p.etiqueta) : '<span class="va-sutil">″</span>'}</th>
        <td>${i === 0 ? estado : ''}</td>
        <td class="va-num">${r ? esc(r.moneda) : '—'}</td>
        <td class="va-num">${r ? (r.pedidos === null ? 'No disponible' : fmtNum(r.pedidos)) : '—'}</td>
        <td class="va-num">${r ? fmtDinero(r.ventasNetas, r.moneda) : '—'}</td>
        <td class="va-num">${r ? fmtDinero(r.comisionNeta, r.moneda) : '—'}</td>
        <td class="va-num">${r ? fmtPct(r.tasaEfectiva) : '—'}</td>
        <td class="va-num">${r ? `${fmtNum(r.cancelaciones)} / ${fmtNum(r.devoluciones)}` : '—'}</td>
        <td class="va-num">${r ? fmtDinero(r.pendiente + r.pendienteLiquidar, r.moneda) : '—'}</td>
        <td>${i === 0 ? esc(ultima) : ''}</td>
        <td class="va-fuente">${i === 0 ? esc(p.fuente) : ''}</td>
      </tr>`);
    });
  }
  return `<div class="va-tabla-envoltorio"><table class="va-tabla">
    <caption class="va-oculto">Ventas y comisiones por plataforma</caption>
    <thead><tr><th scope="col">Plataforma</th><th scope="col">Estado de los datos</th><th scope="col">Moneda</th><th scope="col">Pedidos</th><th scope="col">Ventas netas</th><th scope="col">Comisión neta</th><th scope="col">Tasa efectiva</th><th scope="col">Cancel. / devol.</th><th scope="col">Pendiente de cobro</th><th scope="col">Última importación</th><th scope="col">Fuente</th></tr></thead>
    <tbody>${filas.join('')}</tbody></table></div>`;
}

/* ───────────────────────────── Serie temporal ───────────────────────────── */

export function renderSerie(v: VistaPanel): string {
  const { puntos, recortada } = v.serie;
  if (!v.monedaSerie || !puntos.length) return '<p class="va-vacio" role="status">Sin operaciones verificadas para dibujar la evolución en este periodo.</p>';
  const max = Math.max(...puntos.map((p) => Math.max(Math.abs(p.ventasNetas), Math.abs(p.comisionNeta))), 0);
  const m = v.monedaSerie;
  const barras = puntos.map((p) => {
    const hV = max > 0 ? Math.max(Math.round((Math.abs(p.ventasNetas) / max) * 100), p.ventasNetas ? 3 : 0) : 0;
    const hC = max > 0 ? Math.max(Math.round((Math.abs(p.comisionNeta) / max) * 100), p.comisionNeta ? 3 : 0) : 0;
    const titulo = `${p.etiqueta}: ventas netas ${fmtDinero(p.ventasNetas, m)} · comisión neta ${fmtDinero(p.comisionNeta, m)} · ${p.operaciones} operaciones`;
    return `<li class="va-barra" title="${esc(titulo)}"><span class="va-oculto">${esc(titulo)}</span>
      <span class="va-barra-pista" aria-hidden="true"><span class="va-barra-v${p.ventasNetas < 0 ? ' va-neg' : ''}" style="height:${hV}%"></span><span class="va-barra-c${p.comisionNeta < 0 ? ' va-neg' : ''}" style="height:${hC}%"></span></span>
      <span class="va-barra-etq" aria-hidden="true">${esc(p.etiqueta)}</span></li>`;
  }).join('');
  return `<div class="va-leyenda"><span><i class="va-l-v" aria-hidden="true"></i> Ventas netas del comercio</span><span><i class="va-l-c" aria-hidden="true"></i> Comisión neta</span><span class="va-sutil">Importes en ${esc(m)} · base: ${esc(ETIQUETA_BASE[v.filtros.base].toLowerCase())}</span></div>
    ${recortada ? '<p class="va-aviso">Hay demasiados puntos: se muestran los 120 más recientes. Agrupa por semana o mes para ver todo el periodo.</p>' : ''}
    <ol class="va-grafico" aria-label="Evolución de ventas netas y comisión neta">${barras}</ol>`;
}

/* ───────────────────────────── Tablas paginadas ───────────────────────────── */

function cabeceraOrden(tabla: string, campo: string, titulo: string, p: Pagina<unknown>, num = false): string {
  const activa = p.orden === campo;
  const ariaSort = activa ? (p.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  const flecha = activa ? (p.dir === 'asc' ? '▲' : '▼') : '↕';
  return `<th scope="col" aria-sort="${ariaSort}"${num ? ' class="va-num"' : ''}><button type="button" class="va-orden" data-va-orden="${esc(tabla)}:${esc(campo)}">${esc(titulo)} <span aria-hidden="true">${flecha}</span></button></th>`;
}

export function renderPaginacion(tabla: string, p: Pagina<unknown>, nombre: string): string {
  const desde = p.total ? (p.pagina - 1) * p.tam + 1 : 0;
  const hasta = Math.min(p.total, p.pagina * p.tam);
  const opciones = TAMANOS_PAGINA.map((t) => `<option value="${t}"${t === p.tam ? ' selected' : ''}>${t}</option>`).join('');
  const navegacion = p.total > p.tam
    ? `<button type="button" class="va-pag-boton" data-va-pagina="${esc(tabla)}:1"${p.pagina <= 1 ? ' disabled' : ''} aria-label="Primera página">«</button>
       <button type="button" class="va-pag-boton" data-va-pagina="${esc(tabla)}:${p.pagina - 1}"${p.pagina <= 1 ? ' disabled' : ''}>Anterior</button>
       <span class="va-pag-texto">Página ${p.pagina} de ${p.paginas}</span>
       <button type="button" class="va-pag-boton" data-va-pagina="${esc(tabla)}:${p.pagina + 1}"${p.pagina >= p.paginas ? ' disabled' : ''}>Mostrar más (siguiente)</button>
       <button type="button" class="va-pag-boton" data-va-pagina="${esc(tabla)}:${p.paginas}"${p.pagina >= p.paginas ? ' disabled' : ''} aria-label="Última página">»</button>`
    : '';
  return `<nav class="va-paginacion" aria-label="Paginación de ${esc(nombre)}">
    <span class="va-pag-estado" aria-live="polite">${p.total ? `Mostrando ${desde}–${hasta} de ${fmtNum(p.total)} ${esc(nombre)}` : `0 ${esc(nombre)}`}</span>
    ${navegacion}
    ${p.total > TAMANOS_PAGINA[0] ? `<label class="va-pag-tam">Filas por página <select data-va-tam="${esc(tabla)}">${opciones}</select></label>` : ''}
  </nav>`;
}

function celdaProducto(titulo: string, productoId: string | null, atribucion: string): string {
  const etiquetaAtrib = atribucion === 'ficha'
    ? `<span class="va-sutil">Ficha: ${esc(productoId)}</span>`
    : atribucion === 'ambigua'
      ? insignia('Sin atribución a ficha (id en varias fichas)', 'aviso')
      : insignia('Sin atribución a ficha', 'neutro');
  return `<span class="va-titulo-prod">${esc(titulo || '(sin título en el informe)')}</span><br>${etiquetaAtrib}`;
}

export function renderTablaProductos(p: Pagina<FilaProducto>): string {
  if (!p.total) return '<p class="va-vacio" role="status">Sin productos con operaciones verificadas para estos filtros.</p>';
  const filas = p.filas.map((f) => `<tr>
    <td>${celdaProducto(f.titulo, f.productoId, f.atribucion)}</td>
    <td>${esc(etqPlat(f.plataforma))}</td>
    <td class="va-mono">${esc(f.productoIdPlataforma || '—')}</td>
    <td class="va-num">${f.unidades === null ? '—' : fmtNum(f.unidades)}</td>
    <td class="va-num">${f.pedidos === null ? '—' : fmtNum(f.pedidos)}</td>
    <td class="va-num">${fmtDinero(f.ventas, f.moneda)}</td>
    <td class="va-num">${fmtDinero(f.comision, f.moneda)}</td>
    <td>${insignia(etqEstado(f.estado), tonoEstado(f.estado))}</td>
    <td>${fmtFecha(f.ultimaFecha)}</td>
  </tr>`).join('');
  return `<div class="va-tabla-envoltorio"><table class="va-tabla" data-va-tabla="productos">
    <caption class="va-oculto">Ventas y comisiones por producto</caption>
    <thead><tr>
      ${cabeceraOrden('productos', 'titulo', 'Producto', p)}
      ${cabeceraOrden('productos', 'plataforma', 'Plataforma', p)}
      <th scope="col">Id en la plataforma</th>
      ${cabeceraOrden('productos', 'unidades', 'Unidades', p, true)}
      ${cabeceraOrden('productos', 'pedidos', 'Pedidos', p, true)}
      ${cabeceraOrden('productos', 'ventas', 'Ventas netas', p, true)}
      ${cabeceraOrden('productos', 'comision', 'Comisión neta', p, true)}
      ${cabeceraOrden('productos', 'estado', 'Estado', p)}
      ${cabeceraOrden('productos', 'ultimaFecha', 'Fecha', p)}
    </tr></thead>
    <tbody>${filas}</tbody></table></div>${renderPaginacion('productos', p, 'productos')}`;
}

export function renderTablaOperaciones(p: Pagina<FilaOperacion>): string {
  if (!p.total) return '<p class="va-vacio" role="status">Sin operaciones verificadas para estos filtros.</p>';
  const filas = p.filas.map((f) => {
    const fechas = [
      f.fechaPedido ? `Pedido ${fmtFecha(f.fechaPedido)}` : '',
      f.fechaConfirmacion ? `Confirm. ${fmtFecha(f.fechaConfirmacion)}` : '',
      f.fechaPago ? `Pago ${fmtFecha(f.fechaPago)}` : '',
      f.fechaActualizacion ? `Act. ${fmtFecha(f.fechaActualizacion)}` : '',
    ].filter(Boolean).join('<br>');
    return `<tr>
      <td>${fechas || '—'}</td>
      <td>${esc(etqPlat(f.plataforma))}</td>
      <td>${esc(ETIQUETA_TIPO[f.tipo] ?? f.tipo)}</td>
      <td>${insignia(etqEstado(f.estado), tonoEstado(f.estado))}${f.cambios ? `<br><span class="va-sutil">${f.cambios} cambio(s) de estado/importe</span>` : ''}</td>
      <td class="va-mono">${esc(f.transaccionId || 'Sin id (informe agregado)')}${f.lineaId ? `<br><span class="va-sutil">Línea ${esc(f.lineaId)}</span>` : ''}</td>
      <td>${celdaProducto(f.titulo, f.productoId, f.atribucion)}</td>
      <td class="va-num">${f.importeVenta === null ? '—' : fmtDinero(f.importeVenta, f.moneda)}${f.unidades !== null ? `<br><span class="va-sutil">${fmtNum(f.unidades)} ud.</span>` : ''}</td>
      <td class="va-num">${f.comision === null ? '—' : fmtDinero(f.comision, f.moneda)}</td>
      <td class="va-fuente">${esc(f.origenInforme)}<br><span class="va-sutil">${fmtFechaHora(f.importadaEn)}</span></td>
    </tr>`;
  }).join('');
  return `<div class="va-tabla-envoltorio"><table class="va-tabla" data-va-tabla="operaciones">
    <caption class="va-oculto">Operaciones y liquidaciones</caption>
    <thead><tr>
      ${cabeceraOrden('operaciones', 'fecha', 'Fechas', p)}
      ${cabeceraOrden('operaciones', 'plataforma', 'Plataforma', p)}
      ${cabeceraOrden('operaciones', 'tipo', 'Tipo', p)}
      ${cabeceraOrden('operaciones', 'estado', 'Estado', p)}
      ${cabeceraOrden('operaciones', 'transaccionId', 'Transacción', p)}
      ${cabeceraOrden('operaciones', 'titulo', 'Producto', p)}
      ${cabeceraOrden('operaciones', 'importeVenta', 'Venta', p, true)}
      ${cabeceraOrden('operaciones', 'comision', 'Comisión', p, true)}
      <th scope="col">Origen y sincronización</th>
    </tr></thead>
    <tbody>${filas}</tbody></table></div>${renderPaginacion('operaciones', p, 'operaciones')}`;
}

export function renderImportaciones(v: VistaPanel): string {
  if (!v.importaciones.length) return '<p class="va-vacio" role="status">Todavía no se ha importado ningún informe.</p>';
  const filas = v.importaciones.map((i) => `<tr>
    <td>${fmtFechaHora(i.fecha)}</td>
    <td>${esc(etqPlat(i.plataforma))}</td>
    <td>${esc(i.nombreArchivo)}<br><span class="va-sutil">${esc(i.origenInforme)}</span></td>
    <td>${i.periodoDesde ? `${fmtFecha(i.periodoDesde)} – ${fmtFecha(i.periodoHasta)}` : '—'}</td>
    <td class="va-num">${fmtNum(i.filas)}</td>
    <td class="va-num">${fmtNum(i.nuevas)} / ${fmtNum(i.actualizadas)} / ${fmtNum(i.sinCambios)}</td>
    <td class="va-num">${fmtNum(i.rechazadas)}</td>
  </tr>`).join('');
  return `<div class="va-tabla-envoltorio"><table class="va-tabla">
    <caption class="va-oculto">Últimas importaciones</caption>
    <thead><tr><th scope="col">Fecha</th><th scope="col">Plataforma</th><th scope="col">Archivo</th><th scope="col">Periodo</th><th scope="col">Filas</th><th scope="col">Nuevas / actualizadas / sin cambios</th><th scope="col">Rechazadas</th></tr></thead>
    <tbody>${filas}</tbody></table></div><p class="va-sutil">Se muestran las ${v.importaciones.length} más recientes.</p>`;
}

/** Contenedores que se repintan juntos (servidor y cliente usan las mismas claves). */
export function renderSecciones(v: VistaPanel): Record<string, string> {
  return {
    resumen: renderResumen(v),
    plataformas: renderPlataformas(v),
    serie: renderSerie(v),
    productos: renderTablaProductos(v.productos),
    operaciones: renderTablaOperaciones(v.operaciones),
    importaciones: renderImportaciones(v),
  };
}
