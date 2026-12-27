/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · ROTACIÓN DE BÚSQUEDAS (27/12/2026)
 * ==============================================================================
 * Hasta hoy cada búsqueda pedía siempre la página 1: el 27/12 volvieron 524 productos ya conocidos y 11 nuevos en 30 peticiones.
 * Aquí se decide, sin red y sin disco, qué página toca, cuándo un término está agotado o se repite y qué término rinde más:
 *   · el avance se guarda como RESULTADOS VISTOS (`desde`), no como número de página: cambiar el tamaño de página no salta ni repite;
 *   · una página fallida no avanza (la próxima ronda la vuelve a pedir);
 *   · al llegar al final, o tras dos páginas casi repetidas, el término descansa y después vuelve a la página 1.
 * Las capacidades por red son las que cada conector usa de verdad; lo no confirmado con el proveedor consta en `evidencia`. Archivo PURO.
 * ==============================================================================
 */

export interface CapacidadesBusqueda {
  /** admite pedir la página N */
  paginas: boolean;
  maxPorPagina: number;
  /** resultados alcanzables de un mismo término (0 = sin límite conocido: manda `paginasMaximas`) */
  maxAlcanzable: number;
  filtroCategoria: boolean;
  filtroPrecio: boolean;
  refrescoPorId: boolean;
  evidencia: string;
}

const SIN_BUSQUEDA: CapacidadesBusqueda = { paginas: false, maxPorPagina: 20, maxAlcanzable: 0, filtroCategoria: false, filtroPrecio: false, refrescoPorId: false, evidencia: 'red sin búsqueda conocida' };

/** No todas las redes admiten lo mismo: aquí consta lo que se puede pedir a cada una y con qué respaldo. */
export const CAPACIDADES: Readonly<Record<string, CapacidadesBusqueda>> = Object.freeze({
  aliexpress: { paginas: true, maxPorPagina: 50, maxAlcanzable: 0, filtroCategoria: true, filtroPrecio: true, refrescoPorId: true, evidencia: 'page_no, page_size (máx. 50), category_ids y min_sale_price de affiliate.product.query; los filtros no se han probado con la API real' },
  ebay: { paginas: true, maxPorPagina: 50, maxAlcanzable: 10_000, filtroCategoria: true, filtroPrecio: true, refrescoPorId: false, evidencia: 'offset, limit, category_ids y filter=price de Browse API; el conector limita a 50 por página' },
  amazon: { paginas: true, maxPorPagina: 10, maxAlcanzable: 100, filtroCategoria: true, filtroPrecio: true, refrescoPorId: true, evidencia: 'SearchItems: itemCount y itemPage de 1 a 10, searchIndex, minPrice y maxPrice; GetItems renueva por ASIN' },
  awin: { paginas: true, maxPorPagina: 50, maxAlcanzable: 0, filtroCategoria: false, filtroPrecio: false, refrescoPorId: false, evidencia: 'el conector pagina sobre el feed descargado' },
  cj: { paginas: true, maxPorPagina: 50, maxAlcanzable: 0, filtroCategoria: false, filtroPrecio: false, refrescoPorId: false, evidencia: 'offset del conector; sin anunciantes aprobados no hay resultados' },
  admitad: { paginas: true, maxPorPagina: 50, maxAlcanzable: 0, filtroCategoria: false, filtroPrecio: false, refrescoPorId: false, evidencia: 'el conector pagina sobre el feed descargado' },
});
export const capacidadesDe = (red: string): CapacidadesBusqueda => CAPACIDADES[red] ?? SIN_BUSQUEDA;

/** Días de descanso de un término agotado o repetido antes de volver a la página 1. */
export const DIAS_DESCANSO = 21;
/** Por debajo de esta parte de productos nuevos, la página se considera repetida. */
export const MINIMO_NUEVOS = 0.1;
/** Si la última página trajo al menos esta parte de nuevos, la siguiente puede pedirse al día siguiente, sin esperar el enfriamiento. */
export const RENDIMIENTO_PARA_SEGUIR = 0.2;
const DIA = 86_400_000;

export interface Acumulado { recibidos: number; nuevos: number; admisibles: number; publicables: number; consultas: number }
export interface EstadoConsulta {
  ultima: string; resultados: number; nuevos: number; sinNuevosSeguidos: number;
  /** resultados del proveedor ya recorridos: la próxima página empieza aquí */
  desde?: number;
  pocosNuevosSeguidos?: number;
  descansaHasta?: string | null;
  motivoDescanso?: 'final_de_resultados' | 'resultados_repetidos' | 'limite_de_paginas';
  /** total que declara el proveedor, si lo da */
  total?: number | null;
  /** vueltas completas (veces que ha vuelto a la página 1) */
  vueltas?: number;
  acumulado?: Acumulado;
}
export const acumuladoVacio = (): Acumulado => ({ recibidos: 0, nuevos: 0, admisibles: 0, publicables: 0, consultas: 0 });

const descansando = (e: EstadoConsulta | undefined, ahora: Date) => Boolean(e?.descansaHasta && Date.parse(e.descansaHasta) > ahora.getTime());

/** Página que toca pedir. Terminado el descanso, se vuelve a la 1: el proveedor ordena por ventas y sus primeras páginas cambian. */
export function paginaSiguiente(e: EstadoConsulta | undefined, red: string, tamano: number, ahora = new Date()): { pagina: number; tamano: number; reinicio: boolean } {
  const cap = capacidadesDe(red);
  const t = Math.min(Math.max(1, tamano), cap.maxPorPagina);
  const reinicio = Boolean(e?.descansaHasta) && !descansando(e, ahora);
  // Estados guardados antes del 27/12/2026: siempre se pidió la página 1, de 20 resultados.
  const vistos = e?.desde ?? (e?.resultados ? 20 : 0);
  if (!cap.paginas || !vistos || reinicio) return { pagina: 1, tamano: t, reinicio };
  return { pagina: Math.floor(vistos / t) + 1, tamano: t, reinicio: false };
}

/** ¿Se puede pedir hoy este término? */
export function disponible(e: EstadoConsulta | undefined, enfriamientoDias: number, ahora = new Date()): boolean {
  if (!e?.ultima) return true;
  if (descansando(e, ahora)) return false;
  const dias = (ahora.getTime() - Date.parse(e.ultima)) / DIA;
  if (dias >= enfriamientoDias) return true;
  // Quedan páginas y la última rindió: esperar no aporta nada, porque la siguiente petición es OTRA página.
  return dias >= 0.9 && Boolean(e.desde) && !e.descansaHasta && e.resultados > 0 && e.nuevos / e.resultados >= RENDIMIENTO_PARA_SEGUIR;
}

export interface RespuestaPagina { pagina: number; tamano: number; recibidos: number; nuevos: number; total?: number | null }

/** Estado tras una página RECIBIDA (los fallos no pasan por aquí: no avanzan). */
export function trasPagina(previo: EstadoConsulta | undefined, r: RespuestaPagina, red: string, paginasMaximas: number, ahora = new Date()): EstadoConsulta {
  const cap = capacidadesDe(red);
  const reinicia = r.pagina === 1;
  const a = previo?.acumulado ?? acumuladoVacio();
  // Al empezar otra vuelta, lo anterior pesa la mitad: un término puede mejorar o empeorar con el tiempo.
  const base = reinicia && (previo?.desde ?? 0) > 0 ? { recibidos: a.recibidos / 2, nuevos: a.nuevos / 2, admisibles: a.admisibles / 2, publicables: a.publicables / 2, consultas: a.consultas / 2 } : { ...a };
  const desde = r.pagina * r.tamano;
  const pocos = r.recibidos === 0 || r.nuevos / r.recibidos < MINIMO_NUEVOS;
  const pocosSeguidos = pocos ? (previo?.pocosNuevosSeguidos ?? 0) + 1 : 0;
  const total = Number.isFinite(r.total as number) && (r.total as number) > 0 ? (r.total as number) : null;
  // Sin total declarado, una página a menos de la mitad es el final (las intermedias llegan con algún hueco, no medio vacías).
  const final = r.recibidos === 0 || (total !== null ? desde >= total : r.recibidos < r.tamano / 2);
  const motivo: EstadoConsulta['motivoDescanso'] = final ? 'final_de_resultados'
    : pocosSeguidos >= 2 ? 'resultados_repetidos'
    : !cap.paginas || r.pagina >= paginasMaximas || (cap.maxAlcanzable > 0 && desde >= cap.maxAlcanzable) ? 'limite_de_paginas' : undefined;
  return {
    ultima: ahora.toISOString(), resultados: r.recibidos, nuevos: r.nuevos, sinNuevosSeguidos: r.nuevos ? 0 : (previo?.sinNuevosSeguidos ?? 0) + 1,
    desde, pocosNuevosSeguidos: motivo ? 0 : pocosSeguidos, total,
    vueltas: (previo?.vueltas ?? 0) + (reinicia && (previo?.desde ?? 0) > 0 ? 1 : 0),
    acumulado: { ...base, recibidos: base.recibidos + r.recibidos, nuevos: base.nuevos + r.nuevos, consultas: base.consultas + 1 },
    ...(motivo ? { descansaHasta: new Date(ahora.getTime() + DIAS_DESCANSO * DIA).toISOString(), motivoDescanso: motivo } : {}),
  };
}

/** Candidatos admisibles por producto recibido, suavizado: un término sin estrenar vale 0,05 y uno que nunca trajo nada tiende a 0. */
export function rendimientoUtil(e: EstadoConsulta | undefined): number {
  const a = e?.acumulado ?? acumuladoVacio();
  return (a.admisibles + 1) / (a.recibidos + 20);
}

export interface Reserva { distintos: number; vendedores: number; visible: boolean }
/** Con menos de 6 candidatos distintos o de un solo vendedor, revisar no basta para abrir una subcategoría (mínimo: 3 productos y 2 vendedores). */
export const RESERVA_MINIMA = { distintos: 6, vendedores: 2 } as const;
export const sinReserva = (r: Reserva | undefined): boolean => !r || (!r.visible && (r.distintos < RESERVA_MINIMA.distintos || r.vendedores < RESERVA_MINIMA.vendedores));
