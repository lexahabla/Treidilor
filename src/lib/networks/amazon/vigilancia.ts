/**
 * ==============================================================================
 * TREIDILOR — AMAZON CREATORS API · VIGILANTE DE LAS FICHAS PUBLICADAS (permiso `actualizacion`, cerrado por defecto)
 * ==============================================================================
 * Comprueba, de 10 en 10, que los ASIN publicados siguen existiendo. Mismo esquema que el de eBay, con una diferencia obligada por la
 * Licencia §2(e) y §2(h): NADA de lo que devuelve Amazon se escribe en disco. En `amazon-vigilancia.json` sólo hay ASIN, fechas y si vino
 * o no vino; el precio, la disponibilidad y la foto recibidos pasan a la memoria de `depaso.ts` y caducan allí.
 *
 *  - Un fallo de Amazon (límite, permiso, elegibilidad, red) nunca toca una ficha: detiene las llamadas un tiempo y se reanuda solo.
 *  - Faltar en un grupo no demuestra nada: se pregunta por ese ASIN solo y hacen falta dos días distintos para retirar la ficha.
 *  - Si falta la mayoría de lo consultado, o se retiran demasiadas en 24 h, no se retira nada más.
 *  - Las fichas anteriores a la Creators API sólo se observan: se avisa de su ausencia, pero no se ocultan sin el permiso `heredadas`.
 *  - Retirar es ocultar (`retirado.por`): sólo repone lo que retiró este vigilante.
 */
import { soltarCerrojo, tomarCerrojo } from '../../abastecimiento/circuito';
import { escribirJson, leerJson } from '../../abastecimiento/almacen';
import { hayRelevo } from '../../abastecimiento/relevo';
import { esAmazonRestringido } from '../../amazonCumplimiento';
import { crearTurno } from '../../cerrojoTurno';
import { DIAS_AUSENCIA_PARA_RETIRAR, INCIDENCIAS, anotarIncidencia, falloGeneral, tocaComprobar, type ErrorProveedor, type Incidencia, type IncidenciaCerrada, type TipoIncidencia } from '../../comercio/incidencias';
import type { EstadoProveedor, FilaIncidencia } from '../../comercio/reverificacion';
import { asinDe } from '../../imagenesAmazon';
import { writeJsonArrayFile } from '../../jsonStore';
import { DATA_FILE_PATH, readProductsFromFile, updateCatalog, type Product } from '../../productStore';
import { PresupuestoAgotado } from '../contadorPeticiones';
import { MAX_ASIN, getItems, type ResultadoItems } from './cliente';
import { resolverCredencialesAmazon } from './credenciales';
import { conCupoTienda, consumoTienda, cupoTienda, presupuestoTienda } from './cupo';
import { recibir, recursosDeTienda } from './depaso';
import { AmazonCreatorsError } from './errores';
import { puertaAmazon, usaApi } from './puertas';

type Any = Record<string, any>;
export const ARCHIVO = 'amazon-vigilancia.json';
export const POR = 'amazon-vigilancia';
const HORA = 3_600_000, MIN = 60_000, TICK_MS = 10 * MIN;
const CONFIRMACIONES_MAX = 5;

export interface Vigilada {
  productId: string; asin: string;
  /** ASIN del grupo de variantes al que pertenece (identificador, no contenido). */
  padre: string | null;
  ultimaConsulta: string | null; ultimaOk: string | null;
  incidencia: Incidencia | null; cerradas: IncidenciaCerrada[];
  retiradaEn: string | null;
}
export interface EstadoVigilancia {
  version: 1; items: Record<string, Vigilada>;
  corte: { motivo: string; tipo: ErrorProveedor['tipo']; en: string; hasta: string; veces: number } | null;
  ultimaRespuesta: string | null;
}
export const leerVigilanciaAmazon = (): EstadoVigilancia => ({ version: 1, items: {}, corte: null, ultimaRespuesta: null, ...leerJson<Partial<EstadoVigilancia>>(ARCHIVO, {}) });
const guardar = (e: EstadoVigilancia): void => { escribirJson(ARCHIVO, e); };

/** Cada cuánto se comprueba cada ficha (`AMAZON_CREATORS_ACTUALIZACION_HORAS`, 1 a 168; 24 por defecto). */
export function intervaloHoras(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(String(env.AMAZON_CREATORS_ACTUALIZACION_HORAS ?? '').trim() || NaN);
  return Number.isFinite(n) ? Math.min(168, Math.max(1, n)) : 24;
}
/** Llamadas que hacen falta y fichas que caben. No supone ninguna cuota de Amazon: sólo compara con el tope propio. */
export function planDeVigilancia(n: number, presupuesto = presupuestoTienda(), horas = intervaloHoras()) {
  const llamadasDia = Math.ceil((Math.ceil(n / MAX_ASIN) * 24) / horas), util = Math.max(0, presupuesto - CONFIRMACIONES_MAX * 2);
  return { fichas: n, horas, llamadasDia, presupuesto, suficiente: llamadasDia <= util, capacidadMaxima: Math.floor((util * horas) / 24) * MAX_ASIN };
}

function sincronizar(e: EstadoVigilancia, productos: Product[]): Map<string, Product> {
  const vivos = new Map<string, Product>();
  for (const p of productos) {
    const r = (p as Any).retirado; if (!esAmazonRestringido(p) || (r && r.por !== POR)) continue; // las ocultas sin publicar no se vigilan
    const asin = asinDe(p); if (!asin) continue;
    if (e.items[p.id]?.asin !== asin) e.items[p.id] = { productId: p.id, asin, padre: null, ultimaConsulta: null, ultimaOk: null, incidencia: null, cerradas: [], retiradaEn: null };
    vivos.set(p.id, p);
  }
  for (const id of Object.keys(e.items)) if (!vivos.has(id)) delete e.items[id];
  return vivos;
}
const vence = (i: Vigilada, ahora: Date, ms: number): boolean => (i.incidencia ? tocaComprobar(i.incidencia, ahora) : !(ahora.getTime() - Date.parse(i.ultimaConsulta ?? '') < ms));

/** Lotes de 10: primero lo que toca; el hueco se completa con lo que tocaría antes, y las dudosas se reparten entre fichas sanas. */
export function lotes(e: EstadoVigilancia, ahora: Date, maximo = Infinity): string[][] {
  const ms = intervaloHoras() * HORA, viejas = (a: Vigilada, b: Vigilada) => (Date.parse(a.ultimaConsulta ?? '') || 0) - (Date.parse(b.ultimaConsulta ?? '') || 0) || a.asin.localeCompare(b.asin);
  const todas = Object.values(e.items), tocan = todas.filter((i) => vence(i, ahora, ms)).sort(viejas).slice(0, maximo); if (!tocan.length) return [];
  const elegidos = new Set(tocan.map((i) => i.asin)), n = Math.ceil(elegidos.size / MAX_ASIN) * MAX_ASIN;
  for (const i of todas.filter((x) => !x.incidencia).sort(viejas)) { if (elegidos.size >= n) break; elegidos.add(i.asin); }
  const dudosas = new Set(todas.filter((i) => i.incidencia).map((i) => i.asin)), orden = [...elegidos].sort((a, b) => Number(dudosas.has(b)) - Number(dudosas.has(a)));
  const grupos: string[][] = Array.from({ length: Math.ceil(orden.length / MAX_ASIN) }, () => []);
  orden.forEach((a, k) => grupos[k % grupos.length].push(a));
  return grupos;
}

/** Cuánto se espera tras un fallo de Amazon. Ninguno dice nada de los productos. */
function corteDe(x: AmazonCreatorsError, veces: number): { tipo: ErrorProveedor['tipo']; ms: number } {
  const crece = (base: number, tope: number) => Math.min(base * 2 ** (veces - 1), tope);
  if (x.codigo === 'limite') return { tipo: 'cuota_agotada', ms: Math.max((x.datos.esperaSegundos ?? 60) * 1000, crece(15 * MIN, 6 * HORA)) };
  if (x.codigo === 'no_elegible') return { tipo: 'autenticacion', ms: 24 * HORA };
  if (['sin_credenciales', 'credenciales_incorrectas', 'token_invalido', 'partner_tag', 'marketplace', 'acceso_denegado', 'peticion_invalida'].includes(x.codigo)) return { tipo: 'autenticacion', ms: crece(HORA, 24 * HORA) };
  return { tipo: x.codigo.startsWith('red_') ? 'conexion' : 'temporal_proveedor', ms: crece(10 * MIN, 2 * HORA) };
}

export interface PasadaAmazon { ejecutada: boolean; motivo: string; llamadas: number; consultadas: number; correctas: number; ausentes: number; confirmadas: number; retiradas: number; repuestas: number; aplazadas: number; ofertas: { sinOferta: number; sinDestacada: number; agotadas: number } }
export interface OpcionesPasada { reloj?: () => Date; maximo?: number; forzar?: boolean; pausaMs?: number }
let enCurso = false;
const turno = crearTurno('amazon-vigilancia.lock');

export async function pasadaAmazon(o: OpcionesPasada = {}): Promise<PasadaAmazon> {
  const reloj = o.reloj ?? (() => new Date()), ahora = reloj();
  const r: PasadaAmazon = { ejecutada: false, motivo: '', llamadas: 0, consultadas: 0, correctas: 0, ausentes: 0, confirmadas: 0, retiradas: 0, repuestas: 0, aplazadas: 0, ofertas: { sinOferta: 0, sinDestacada: 0, agotadas: 0 } };
  const no = (motivo: string): PasadaAmazon => ({ ...r, motivo });
  const puerta = puertaAmazon('actualizacion');
  if (!puerta.abierta) return no(`permiso_cerrado: ${puerta.motivos.join('; ')}`);
  if (enCurso) return no('ya_hay_una_en_curso');
  if (hayRelevo(ahora)) return no('despliegue_en_curso');
  const { credenciales, motivo } = resolverCredencialesAmazon(); if (!credenciales) return no(`sin_credenciales: ${motivo}`);
  enCurso = true; let mio: string | null = null;
  try {
    if (!(mio = turno.tomar())) return no('otra_instancia_en_curso');
    const e = leerVigilanciaAmazon();
    if (e.corte && Date.parse(e.corte.hasta) > ahora.getTime()) return no(`en_pausa: ${e.corte.motivo}`);
    const vivos = sincronizar(e, readProductsFromFile());
    const grupos = lotes(e, ahora, o.maximo); if (!grupos.length) { guardar(e); return { ...r, ejecutada: true, motivo: 'nada_pendiente' }; }
    const recursos = [...new Set(['itemInfo.title', 'parentASIN', ...recursosDeTienda()])];
    const recibidos = new Map<string, string | null>(), respondidos = new Set<string>();
    let parar = '';
    const preguntar = async (asins: string[]): Promise<ResultadoItems | null> => {
      try {
        const x = await conCupoTienda('vigilancia', 4, () => { r.llamadas += 1; return getItems(asins, { credenciales, recursos, agente: 'TreidilorVigilante' }); });
        recibir(x, ahora.getTime()); for (const i of x.items) recibidos.set(i.asin, i.asinPadre ?? null);
        for (const i of x.items) { if (!i.ofertas.length) r.ofertas.sinOferta += 1; else if (!i.ofertas.some((f) => f.destacada)) r.ofertas.sinDestacada += 1; else if (i.disponibilidad === 'out_of_stock') r.ofertas.agotadas += 1; }
        e.ultimaRespuesta = reloj().toISOString(); return x;
      } catch (x) {
        if (x instanceof PresupuestoAgotado) { parar = 'sin_presupuesto'; return null; }
        const f = x instanceof AmazonCreatorsError ? x : new AmazonCreatorsError('respuesta_inesperada', { fase: 'catalogo' });
        const veces = e.corte ? e.corte.veces + 1 : 1, c = corteDe(f, veces), t = reloj();
        e.corte = { motivo: f.message.slice(0, 200), tipo: c.tipo, en: t.toISOString(), hasta: new Date(t.getTime() + c.ms).toISOString(), veces }; parar = `detenida: ${f.codigo}`; return null;
      }
    };
    for (const g of grupos) {
      const x = await preguntar(g); if (!x) break;
      for (const a of g) respondidos.add(a);
    }
    if (respondidos.size && !parar) e.corte = null; // ha vuelto a contestar

    const consultadas = Object.values(e.items).filter((i) => respondidos.has(i.asin)), faltan = consultadas.filter((i) => !recibidos.has(i.asin));
    const sanas = consultadas.filter((i) => !i.incidencia), malas = sanas.filter((i) => !recibidos.has(i.asin));
    const general = falloGeneral(sanas.length, malas.length) || (consultadas.length > 1 && faltan.length === consultadas.length);
    const confirmadas = new Set<string>(), reaparecidas = new Set<string>();
    if (!general) for (const a of [...new Set(faltan.sort((x, y) => (y.incidencia?.dias ?? 0) - (x.incidencia?.dias ?? 0)).map((i) => i.asin))].slice(0, CONFIRMACIONES_MAX)) {
      if (parar) break;
      const x = await preguntar([a]); if (!x) break;
      if (x.items.length) reaparecidas.add(a); else confirmadas.add(a);
    }
    if (!turno.esMio(mio)) return { ...r, ejecutada: true, motivo: 'turno_perdido' };

    const en = ahora.toISOString();
    const recientes = Object.values(e.items).filter((i) => i.retiradaEn && ahora.getTime() - Date.parse(i.retiradaEn) < 24 * HORA).length;
    let margen = Math.max(3, Math.ceil(vivos.size * 0.25)) - recientes;
    const cambios: Array<{ id: string; retirado: Any | null }> = [];
    for (const i of consultadas) {
      const p = vivos.get(i.productId) as Any; i.ultimaConsulta = en; r.consultadas += 1;
      const anotar = (tipo: TipoIncidencia, detalle: string): void => { const x = anotarIncidencia(i.incidencia, tipo, { fuente: 'amazon:getItems', detalle }, ahora); i.incidencia = x.incidencia; if (x.cerrada) i.cerradas = [...i.cerradas, x.cerrada].slice(-10); };
      if (recibidos.has(i.asin) || reaparecidas.has(i.asin)) {
        const padre = recibidos.get(i.asin) ?? null, cambia = i.padre !== null && padre !== null && padre !== i.padre;
        i.ultimaOk = en; r.correctas += 1;
        if (cambia) anotar('variante_distinta', `el grupo de variantes pasa de ${i.padre} a ${padre}`); // el ASIN y su enlace siguen siendo los mismos: sólo se avisa
        else if (i.incidencia && (i.incidencia.tipo !== 'variante_distinta' || ahora.getTime() - Date.parse(i.incidencia.ultima) > 7 * 24 * HORA)) { // el aviso de variante se ve una semana
          i.cerradas = [...i.cerradas, { tipo: i.incidencia.tipo, desde: i.incidencia.desde, hasta: en, veces: i.incidencia.veces, resultado: 'recuperado' as const }].slice(-10); i.incidencia = null; }
        i.padre = padre ?? i.padre;
        if (p.retirado?.por === POR) { cambios.push({ id: i.productId, retirado: null }); i.retiradaEn = null; }
        continue;
      }
      r.ausentes += 1;
      if (general) { r.aplazadas += 1; continue; }
      if (confirmadas.has(i.asin)) { r.confirmadas += 1; anotar('ausente_confirmada', 'Amazon tampoco lo devuelve al preguntar sólo por él'); } else anotar('ausente_en_grupo', 'no vino en una consulta de varios que sí respondió');
      if (i.incidencia!.tipo === 'ausente_confirmada' && i.incidencia!.dias >= DIAS_AUSENCIA_PARA_RETIRAR && !p.retirado && usaApi(p)) {
        if (margen <= 0) { r.aplazadas += 1; continue; }
        margen -= 1; i.retiradaEn = en; cambios.push({ id: i.productId, retirado: { motivo: 'ausencia_confirmada', en, por: POR } });
      }
    }
    if (cambios.length) {
      if (!tomarCerrojo()) { // otro proceso trabaja en el catálogo: se repite en el siguiente paso, sin dar por hecho el cambio
        for (const c of cambios) { const i = e.items[c.id]; i.ultimaConsulta = null; i.retiradaEn = c.retirado ? null : ((vivos.get(c.id) as Any).retirado?.en ?? null); if (i.incidencia) i.incidencia.proxima = en; }
        guardar(e); return { ...r, ejecutada: true, motivo: 'aplazada_por_otro_proceso' };
      }
      try {
        const hechos = updateCatalog<number>((productos) => {
          let n = 0;
          for (const c of cambios) {
            const x = productos.find((q) => q.id === c.id) as Any | undefined; if (!x) continue;
            if (c.retirado && !x.retirado) { x.retirado = c.retirado; r.retiradas += 1; n += 1; } else if (!c.retirado && x.retirado?.por === POR) { delete x.retirado; r.repuestas += 1; n += 1; }
          }
          return { changed: n > 0, result: n };
        }, (productos) => writeJsonArrayFile(DATA_FILE_PATH, productos)).result;
        if (!hechos) r.motivo = 'sin_cambios';
      } finally { soltarCerrojo(); }
    }
    guardar(e);
    return { ...r, ejecutada: true, motivo: general ? 'fallo_general: no se da nada por desaparecido' : parar || 'completa' };
  } finally { if (mio) turno.soltar(mio); enCurso = false; }
}

/* ───────────── Panel ───────────── */

export function diagnosticoAmazon(ahora = new Date()) {
  const e = leerVigilanciaAmazon(), n = sincronizar(e, readProductsFromFile()).size, items = Object.values(e.items);
  return { permiso: puertaAmazon('actualizacion'), plan: planDeVigilancia(n), consumo: consumoTienda(ahora), quedan: cupoTienda(ahora), corte: e.corte && Date.parse(e.corte.hasta) > ahora.getTime() ? e.corte : null,
    comprobadas: items.filter((i) => i.ultimaOk).length, pendientes: lotes(e, ahora).flat().length, incidencias: items.filter((i) => i.incidencia).length };
}
/** Estado de Amazon como proveedor; null si el vigilante no está permitido o no ha trabajado nunca. */
export function proveedorAmazon(): EstadoProveedor | null {
  const e = leerVigilanciaAmazon(); if (!puertaAmazon('actualizacion').abierta || (!e.ultimaRespuesta && !e.corte)) return null;
  return { ultimaRespuesta: e.ultimaRespuesta, ultimoError: e.corte ? { tipo: e.corte.tipo, mensaje: e.corte.motivo, en: e.corte.en } : null };
}
export function filasAmazon(): FilaIncidencia[] {
  if (!puertaAmazon('actualizacion').abierta) return [];
  const porId = new Map((readProductsFromFile() as Any[]).map((p) => [String(p.id), p]));
  return Object.values(leerVigilanciaAmazon().items).flatMap((i): FilaIncidencia[] => {
    const p = porId.get(i.productId), x = i.incidencia; if (!p || !x) return [];
    return [{ productId: i.productId, titulo: String(p.title ?? i.productId), red: 'amazon', tipo: x.tipo, etiqueta: INCIDENCIAS[x.tipo].etiqueta, explicacion: x.tipo === 'variante_distinta' ? 'Amazon ha cambiado el grupo de variantes. El enlace sigue siendo el del mismo producto.' : INCIDENCIAS[x.tipo].explicacion,
      desde: x.desde, veces: x.veces, dias: x.dias, proxima: x.proxima, persona: x.persona, precioOculto: true, retirada: p.retirado?.motivo ?? null, ultimaCorrecta: i.ultimaOk, precio: null, lectura: null, aceptable: false, url: `https://www.amazon.es/dp/${i.asin}`, evidencias: x.evidencias }];
  });
}

/* ───────────── Programador ───────────── */

let iniciado = false;
export const programadorAmazonIniciado = (): boolean => iniciado;
/** Fichas por paso: el doble de lo necesario para dar la vuelta a tiempo, en lotes completos. */
export const porPaso = (n: number, horas = intervaloHoras()): number => Math.max(1, Math.ceil((n * TICK_MS * 2) / (horas * HORA) / MAX_ASIN)) * MAX_ASIN;
/** Con el permiso cerrado no crea ningún temporizador. */
export function startAmazonScheduler(): void {
  if (iniciado || !puertaAmazon('actualizacion').abierta) return;
  iniciado = true;
  const paso = async () => {
    try {
      const n = readProductsFromFile().filter(esAmazonRestringido).length; if (!n) return;
      const r = await pasadaAmazon({ maximo: porPaso(n) });
      if (r.llamadas) console.log(`[Amazon] ${r.consultadas} comprobadas, ${r.ausentes} ausentes, ${r.retiradas} retiradas, ${r.repuestas} repuestas (${r.motivo}).`);
    } catch (x) { console.error('[Amazon] La comprobación falló:', (x as Error).message.slice(0, 200)); }
  };
  setTimeout(() => void paso(), 3 * MIN).unref?.();
  setInterval(() => void paso(), TICK_MS).unref?.();
}
