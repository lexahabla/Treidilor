/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · INVESTIGACIÓN DE INTERNET
 * ==============================================================================
 * Fuentes: Tavily (a través de `runResearch`: caché, créditos y cuenta sin
 * cargos ya existentes) y el RSS público de tendencias de Google para España.
 * Lo guardado es OBSERVADO (título, extracto, URL, fecha); las conclusiones se
 * calculan aparte (puntuacion.ts) y van marcadas como estimación. El contenido
 * externo es dato no fiable: sólo se busca en él, nunca se ejecuta ni se obedece.
 * No se inventan volúmenes de búsqueda ni de ventas.
 * ==============================================================================
 */
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import type { PrecioObservado } from './competidores';
import { runResearch, type ResearchInput, type ResearchOutcome } from '../automationResearch';
import { nodoPorId, RAICES_APROBADAS } from '../taxonomia/arbol';

export const ARCHIVO_INVESTIGACION = 'comercio-investigacion.json';
export const CLIENTE_INVESTIGACION = 'motor-comercial';
const DIAS_VIGENCIA = 3;
/** Las consultas generales y por tipo cambian despacio; las de precios, deprisa. Así no se repiten búsquedas. */
export function vigenciaDe(clave: string): number {
  return /^(demanda|tendencia)\|/.test(clave) ? 7 : clave.startsWith('fuentes|') ? 14 : DIAS_VIGENCIA;
}
const MAX_CONSULTAS = 120;
const URL_TENDENCIAS = 'https://trends.google.com/trending/rss?geo=ES';

export interface Fuente { titulo: string; url: string; extracto: string; fecha: string | null }
export interface Consulta { clave: string; tipo: 'demanda' | 'tendencia' | 'competencia'; ambito: string; consulta: string; mercado: string; consultadoEn: string; fuentes: Fuente[]; error?: string;
  /** Precios leídos en las páginas devueltas (competidores.ts) y qué pasó con cada una. */
  precios?: PrecioObservado[]; revisadas?: Array<{ dominio: string; resultado: string }>; preciosEn?: string }
export interface Tendencia { termino: string; trafico: string | null }
export interface Investigacion { consultas: Record<string, Consulta>; tendencias: { consultadoEn: string | null; mercado: string; terminos: Tendencia[]; error?: string }; ultima: string | null }

export const investigacionVacia = (): Investigacion => ({ consultas: {}, tendencias: { consultadoEn: null, mercado: 'ES', terminos: [] }, ultima: null });
export const leerInvestigacion = (): Investigacion => ({ ...investigacionVacia(), ...leerJson<Partial<Investigacion>>(ARCHIVO_INVESTIGACION, {}) });

const reciente = (iso: string | null | undefined, ahora: Date, dias = DIAS_VIGENCIA) => Boolean(iso) && ahora.getTime() - Date.parse(iso!) < dias * 86_400_000;

export interface OpcionesInvestigacion {
  ahora?: Date;
  buscar?: (input: ResearchInput) => Promise<ResearchOutcome>;
  fetchImpl?: typeof fetch;
  /** Sólo usa lo ya guardado: no lanza búsquedas nuevas (ejecuciones manuales). */
  sinBusquedas?: boolean;
}

export function interpretarTendencias(xml: string): Tendencia[] {
  const limpio = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/<[^>]+>/g, '').trim();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 40).map((m) => ({
    termino: limpio(m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '').slice(0, 100),
    trafico: limpio(m[1].match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/)?.[1] ?? '') || null,
  })).filter((t) => t.termino);
}

/** Una consulta (o su resultado reciente). Devuelve true si se llamó al buscador. */
export async function consultar(inv: Investigacion, c: Omit<Consulta, 'consultadoEn' | 'fuentes' | 'mercado'>, opts: OpcionesInvestigacion = {}): Promise<boolean> {
  const ahora = opts.ahora ?? new Date();
  const previa = inv.consultas[c.clave];
  if (previa && !previa.error && reciente(previa.consultadoEn, ahora, vigenciaDe(c.clave))) return false;
  if (opts.sinBusquedas) return false;
  const input: ResearchInput = { query: c.consulta.slice(0, 200), country: 'ES', language: 'es', max: 6 };
  const r = await (opts.buscar ?? ((i) => runResearch(CLIENTE_INVESTIGACION, i)))(input);
  inv.consultas[c.clave] = {
    ...c, mercado: 'ES', consultadoEn: ahora.toISOString(),
    fuentes: r.ok ? r.results.map((x) => ({ titulo: x.title, url: x.url, extracto: x.snippet, fecha: x.date })) : [],
    ...(r.ok ? {} : { error: r.code }),
  };
  inv.ultima = ahora.toISOString();
  return true;
}

export function guardarInvestigacion(inv: Investigacion): void {
  const orden = Object.values(inv.consultas).sort((a, b) => b.consultadoEn.localeCompare(a.consultadoEn)).slice(0, MAX_CONSULTAS);
  escribirJson(ARCHIVO_INVESTIGACION, { ...inv, consultas: Object.fromEntries(orden.map((c) => [c.clave, c])) });
}

/**
 * Investigación general: tendencias del día y, por rotación, demanda y tendencia de las siete raíces
 * (primero las que llevan más tiempo sin mirarse). `maximo` = consultas de pago en créditos de este ciclo.
 */
export async function investigarMercado(inv: Investigacion, maximo: number, opts: OpcionesInvestigacion = {}): Promise<{ consultas: number; errores: string[] }> {
  const ahora = opts.ahora ?? new Date();
  const errores: string[] = [];
  if (!reciente(inv.tendencias.consultadoEn, ahora, 0.5)) {
    try {
      const r = await (opts.fetchImpl ?? fetch)(URL_TENDENCIAS, { headers: { 'user-agent': 'TreidilorBot/1.0' }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      inv.tendencias = { consultadoEn: ahora.toISOString(), mercado: 'ES', terminos: interpretarTendencias(await r.text()) };
    } catch (error) {
      inv.tendencias = { ...inv.tendencias, error: String((error as Error).message).slice(0, 80) };
      errores.push('tendencias_no_disponibles');
    }
  }
  const mes = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(ahora);
  const plan = RAICES_APROBADAS.flatMap((raiz) => {
    const nombre = nodoPorId(raiz)!.nombre;
    return [
      { clave: `demanda|${raiz}`, tipo: 'demanda' as const, ambito: raiz, consulta: `productos más vendidos ${nombre} España ${mes}` },
      { clave: `tendencia|${raiz}`, tipo: 'tendencia' as const, ambito: raiz, consulta: `tendencias de consumo ${nombre} España ${mes}` },
    ];
  }).sort((a, b) => String(inv.consultas[a.clave]?.consultadoEn ?? '').localeCompare(String(inv.consultas[b.clave]?.consultadoEn ?? '')));
  let hechas = 0;
  for (const c of plan) {
    if (hechas >= maximo) break;
    if (!(await consultar(inv, c, opts))) continue;
    hechas += 1;
    const error = inv.consultas[c.clave].error;
    if (error) { errores.push(error); if (/agotad|limite|presupuesto|cargos|clave|configurado/.test(error)) break; }
  }
  return { consultas: hechas, errores };
}
