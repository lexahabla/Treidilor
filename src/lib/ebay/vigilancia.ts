/**
 * ==============================================================================
 * TREIDILOR — eBay Refresh 01 · MOTOR (APAGADO por defecto: EBAY_REFRESH_ENABLED)
 * ==============================================================================
 * Independiente del actualizador general (`offerRefresh.ts`). Cada 10 minutos comprueba un grupo pequeño: los anuncios cuya última lectura
 * correcta tiene más de 4 horas, empezando por los más antiguos. Así las consultas se reparten solas y un reinicio continúa donde iba.
 *
 * Reglas:
 *  - Escribe SÓLO `CAMPOS`; nunca título, textos, imágenes, categoría, enlaces ni puntuaciones, y respeta los campos bloqueados.
 *  - Vuelve a leer el catálogo justo antes de escribir: si la ficha cambió mientras se consultaba, no la toca.
 *  - Un fallo de eBay nunca retira una ficha. Sólo la retira un «agotado», una fecha de fin o dos «no encontrado» separados.
 *  - Vendedor, estado, variante o título distintos, otra moneda o más de un 50 % de diferencia confirmada: no se aplica, lo decide una persona.
 *  - Retirar es ocultar (`retirado.por`): sólo repone lo que retiró este motor. No borra nada.
 *  - La simulación consulta eBay y no escribe NADA, ni siquiera el registro.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { soltarCerrojo, tomarCerrojo } from '../abastecimiento/circuito';
import { hayRelevo } from '../abastecimiento/relevo';
import { writeJsonArrayFile } from '../jsonStore';
import { ebayAdapter } from '../offerRefreshExtra';
import { dataFile } from '../paths';
import { mergePoint } from '../priceHistory';
import { DATA_FILE_PATH, readProductsFromFile, updateCatalog, type Product } from '../productStore';
import { readLockedFields } from '../reimportMerge';
import { esEbay, vigenciaDe } from './caducidad';
import { cuotaEbay, FalloEbay, leerAnuncio, type Buscar, type Lectura } from './cliente';
import { CADUCA_ANUNCIO_MS, HORA_MS, caducidadActiva, planDeConsultas, presupuestoDiario, refreshActivo, RESERVA_CUOTA } from './config';
import { anotarConsumo, avisar, consumo24h, guardarVigilancia, leerVigilancia, nuevoItem, resolver, type Base, type Ejecucion, type Estado, type Item } from './estado';

type Any = Record<string, any>;
export const CAMPOS = ['price', 'originalPrice', 'inStock', 'freeShipping', 'shippingInfo', 'lastPriceSync', 'priceHistory', 'retirado'] as const;
const POR = 'ebay-refresh';
const MIN = 60_000;
const TICK_MS = 10 * MIN;
const GRUPO = 10;
const EN_PARALELO = 3;
const VARIACION_DUDOSA = 0.5;
const FALLOS_PARA_CORTAR = 3;
const CERROJO = 'ebay-refresh.lock';
const CERROJO_CADUCA_MS = 90_000;

/* ───────────── Decisión (pura) ───────────── */

export type Decision =
  | { tipo: 'aplicar'; lectura: Lectura; retirar: string | null }
  | { tipo: 'retirar'; motivo: string }
  | { tipo: 'revision'; motivo: string; detalle: string; lectura: Lectura }
  | { tipo: 'esperar'; motivo: string; ms: number; fallo?: FalloEbay };

const palabras = (t: string) => new Set(t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
export function parecido(a: string, b: string): number { const x = palabras(a), y = palabras(b); if (!x.size || !y.size) return 1; let n = 0; for (const w of x) if (y.has(w)) n++; return n / Math.min(x.size, y.size); }
export const baseDe = (l: Lectura): Base => ({ itemId: l.itemId, titulo: l.titulo, vendedor: l.vendedor, estado: l.estado, grupo: l.grupo });
const espera = (veces: number) => Math.min(15 * 2 ** Math.max(0, veces - 1), 120) * MIN;

export function decidir(p: Product, item: Item, r: Lectura | FalloEbay, ahora: Date): Decision {
  if (r instanceof FalloEbay) {
    if (r.tipo !== 'no_encontrado') return { tipo: 'esperar', motivo: r.message, ms: espera(item.fallos + 1), fallo: r };
    return item.noEncontrado >= 1 ? { tipo: 'retirar', motivo: 'anuncio_no_encontrado' } : { tipo: 'esperar', motivo: 'no_encontrado_por_confirmar', ms: 30 * MIN };
  }
  if (r.fin && Date.parse(r.fin) <= ahora.getTime()) return { tipo: 'retirar', motivo: 'anuncio_finalizado' };
  const revisar = (motivo: string, detalle: string): Decision => ({ tipo: 'revision', motivo, detalle, lectura: r });
  if (/^v1\|/.test(item.sourceId) && r.itemId !== item.sourceId) return revisar('cambio_de_variante', `${item.sourceId} → ${r.itemId}`);
  if (r.moneda !== 'EUR' || r.convertido) return revisar('moneda_inesperada', r.convertido ? 'importe convertido por eBay' : r.moneda);
  const b = item.base;
  if (b) {
    if (b.vendedor !== r.vendedor) return revisar('cambio_de_vendedor', `${b.vendedor ?? 'sin dato'} → ${r.vendedor ?? 'sin dato'}`);
    if (b.grupo !== r.grupo) return revisar('cambio_de_variante', `grupo ${b.grupo ?? 'ninguno'} → ${r.grupo ?? 'ninguno'}`);
    if (b.estado !== r.estado) return revisar('cambio_de_estado', `${b.estado ?? 'sin dato'} → ${r.estado ?? 'sin dato'}`);
    if (parecido(b.titulo, r.titulo) < 0.4) return revisar('anuncio_reutilizado', `«${b.titulo.slice(0, 60)}» → «${r.titulo.slice(0, 60)}»`);
  }
  const actual = Number(p.price);
  if (actual > 0 && item.precioAceptado !== r.precio && Math.abs(r.precio - actual) / actual > VARIACION_DUDOSA) {
    if (!item.dudoso || Math.abs(item.dudoso.precio - r.precio) / r.precio > 0.01) return { tipo: 'esperar', motivo: `precio_por_confirmar:${actual}->${r.precio}`, ms: 30 * MIN };
    return revisar('variacion_de_precio', `${actual} € → ${r.precio} €`);
  }
  if (readLockedFields(p as Any).includes('price') && r.precio !== actual) return revisar('precio_bloqueado', `guardado ${actual} €, eBay ${r.precio} €`);
  return { tipo: 'aplicar', lectura: r, retirar: r.disponible === false ? 'agotado' : null };
}

/** Campos que cambiarían (vacío = nada que escribir). */
export function parche(p: Product, l: Lectura, ahora: Date): { antes: Any; despues: Any } {
  const q = p as Any, fijos = readLockedFields(q), antes: Any = {}, despues: Any = {};
  const pon = (k: string, v: unknown) => { if (!fijos.includes(k) && (q[k] ?? undefined) !== (v ?? undefined)) { antes[k] = q[k] ?? null; despues[k] = v ?? null; } };
  pon('price', l.precio);
  pon('originalPrice', l.precioAnterior ?? undefined); // sólo el que declara el anuncio
  pon('inStock', l.disponible ?? undefined);
  if (l.envio !== null) { pon('freeShipping', l.envio === 0); pon('shippingInfo', l.envio === 0 ? 'Envío gratis' : `Envío: ${l.envio.toFixed(2).replace('.', ',')} €`); }
  if (l.disponible !== false) {
    const h = mergePoint(q.priceHistory, { date: ahora.toISOString().slice(0, 10), price: l.precio });
    if (JSON.stringify(h) !== JSON.stringify(q.priceHistory ?? [])) { antes.priceHistory = null; despues.priceHistory = h; }
  }
  return { antes, despues };
}

/* ───────────── Cerrojo propio (compartido entre contenedores) ───────────── */

let latido: ReturnType<typeof setInterval> | null = null;
function tomarTurno(): string | null {
  const ruta = dataFile(CERROJO), id = randomUUID();
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(ruta, id, { flag: 'wx' }); latido = setInterval(() => { try { const d = new Date(); fs.utimesSync(ruta, d, d); } catch { /* retirado */ } }, 20_000); latido.unref?.(); return id; }
    catch { try { if (Date.now() - fs.statSync(ruta).mtimeMs > CERROJO_CADUCA_MS) fs.rmSync(ruta, { force: true }); else return null; } catch { /* lo soltaron */ } }
  }
  return null;
}
const esMio = (id: string): boolean => { try { return fs.readFileSync(dataFile(CERROJO), 'utf-8') === id; } catch { return false; } };
function soltarTurno(id: string): void { if (latido) clearInterval(latido); latido = null; if (esMio(id)) try { fs.rmSync(dataFile(CERROJO), { force: true }); } catch { /* ya no está */ } }

/* ───────────── Selección ───────────── */

/** Fichas de eBay con identificador, salvo las que retiró otra persona o proceso. Actualiza el registro en memoria. */
export function sincronizar(e: Estado, productos: Product[], ahora: Date): Map<string, Product> {
  const vivos = new Map<string, Product>();
  for (const p of productos) {
    if (!esEbay(p)) continue;
    const r = (p as Any).retirado; if (r && r.por !== POR) continue;
    const fuente = ebayAdapter.resolveSource(p); if (!fuente) continue;
    if (e.items[p.id]?.sourceId !== fuente.id) e.items[p.id] = nuevoItem(p.id, fuente.id, ahora);
    vivos.set(p.id, p);
  }
  for (const id of Object.keys(e.items)) if (!vivos.has(id)) delete e.items[id];
  return vivos;
}

export function pendientes(e: Estado, vivos: Map<string, Product>, ahora: Date, intervalo: number): Item[] {
  const t = ahora.getTime();
  return Object.values(e.items).filter((i) => {
    if (!vivos.has(i.productId)) return false;
    if (i.proxima) return Date.parse(i.proxima) <= t;
    const ult = Date.parse(i.ultimaConsultaOk ?? ''); if (!Number.isFinite(ult)) return true;
    return t - ult >= intervalo;
  }).sort((a, b) => (Date.parse(a.ultimaConsultaOk ?? '') || 0) - (Date.parse(b.ultimaConsultaOk ?? '') || 0) || (a.productId < b.productId ? -1 : 1));
}

/* ───────────── Pasada ───────────── */

export interface Ficha { id: string; titulo: string; resultado: string; detalle?: string; antes?: Any; despues?: Any }
export interface Resultado { modo: 'simulacion' | 'real'; ejecutada: boolean; motivo?: string; en: string; ms: number; consultas: number; escrituras: number; fichas: Ficha[] }
export interface Opciones { modo: 'simulacion' | 'real'; origen?: 'programada' | 'manual'; ids?: string[]; limite?: number; todos?: boolean; reloj?: () => Date; buscar?: Buscar; pausaMs?: number }

let enCurso = false;
export const pasadaEnCurso = (): boolean => enCurso;
const dormir = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export async function pasada(o: Opciones): Promise<Resultado> {
  const reloj = o.reloj ?? (() => new Date()), ini = reloj(), real = o.modo === 'real';
  const res: Resultado = { modo: o.modo, ejecutada: false, en: ini.toISOString(), ms: 0, consultas: 0, escrituras: 0, fichas: [] };
  const no = (motivo: string): Resultado => ({ ...res, motivo });
  if (enCurso) return no('ya_hay_una_pasada_en_curso');
  if (real && !refreshActivo()) return no('interruptor_apagado:EBAY_REFRESH_ENABLED');
  if (real && hayRelevo(ini)) return no('despliegue_en_curso');
  enCurso = true;
  let turno: string | null = null; const t0 = Date.now();
  try {
    if (real && !(turno = tomarTurno())) return no('otra_instancia_en_curso');
    const e = leerVigilancia();
    if (e.corte && Date.parse(e.corte.hasta) > ini.getTime()) return no(`en_pausa:${e.corte.motivo}:hasta ${e.corte.hasta}`);
    const vivos = sincronizar(e, readProductsFromFile(), ini);
    const plan = planDeConsultas(vivos.size);
    if (plan.suficiente) resolver(e, 'capacidad', ini); else avisar(e, 'capacidad', 'aviso', `El presupuesto de ${plan.presupuesto} consultas al día no alcanza para ${vivos.size} anuncios (máximo ${plan.capacidadMaxima}).`, ini);
    const cola = o.ids ? o.ids.map((id) => e.items[id]).filter((i): i is Item => Boolean(i)) : o.todos ? Object.values(e.items) : pendientes(e, vivos, ini, plan.intervaloHoras * HORA_MS);
    const lote = cola.slice(0, o.limite ?? Infinity);
    if (!lote.length) { if (real) guardarVigilancia(e); return { ...res, ejecutada: true, motivo: 'nada_pendiente' }; }

    // Cuota real de eBay, como mucho una vez por hora. Si no se puede consultar, manda el tope propio.
    if (!e.cuota || ini.getTime() - Date.parse(e.cuota.en) > HORA_MS) { const c = await cuotaEbay(o.buscar); if (c) e.cuota = { ...c, en: ini.toISOString() }; }
    const quedaEbay = e.cuota && Date.parse(e.cuota.renueva) > ini.getTime() ? e.cuota.quedan - RESERVA_CUOTA : Infinity;
    const cupo = Math.min(presupuestoDiario() - consumo24h(e, ini), quedaEbay);
    const ej: Ejecucion = { en: ini.toISOString(), origen: o.origen ?? 'manual', ms: 0, leidos: 0, correctos: 0, cambiados: 0, retirados: 0, repuestos: 0, aRevisar: 0, errores: 0, consultas: 0, resultado: 'completa' };
    let gastadas = 0, seguidos = 0, parar: FalloEbay | null = null;
    const contar = () => { gastadas++; };

    for (let i = 0; i < lote.length && !parar; i += GRUPO) {
      if (i) await dormir(o.pausaMs ?? 1_000);
      if (gastadas >= cupo) { ej.resultado = 'cuota_reservada'; break; }
      const grupo = lote.slice(i, i + Math.min(GRUPO, Math.max(1, cupo - gastadas))), antes = gastadas;
      const leidas = new Map<string, Lectura | FalloEbay>(); let k = 0;
      await Promise.all(Array.from({ length: Math.min(EN_PARALELO, grupo.length) }, async () => {
        while (k < grupo.length && !parar) {
          const it = grupo[k++];
          try { leidas.set(it.productId, await leerAnuncio(it.sourceId, o.buscar, contar)); seguidos = 0; }
          catch (x) {
            const f = x instanceof FalloEbay ? x : new FalloEbay('respuesta_invalida', 'Error inesperado al leer el anuncio');
            leidas.set(it.productId, f); if (f.tipo === 'temporal') seguidos++; else if (f.tipo === 'no_encontrado') seguidos = 0;
            if (f.tipo === 'credenciales' || f.tipo === 'cuota' || seguidos >= FALLOS_PARA_CORTAR) parar = f;
          }
        }
      }));
      res.consultas += gastadas - antes; anotarConsumo(e, gastadas - antes, ini);
      if (real && (!turno || !esMio(turno))) { ej.resultado = 'turno_perdido'; break; } // otra instancia tomó el relevo: no se escribe
      const ahora = reloj(); const total = vivos.size;
      aplicar(e, grupo.filter((x) => leidas.has(x.productId)), leidas, vivos, total, ahora, real, res, ej);
      if (real) guardarVigilancia(e);
    }

    const fin = reloj();
    if (parar) cortar(e, parar, fin, ej); else if (ej.leidos > ej.errores) { e.corte = null; for (const c of ['credenciales', 'cuota', 'conexion']) resolver(e, c, fin); }
    const porCaducar = Object.values(e.items).filter((x) => !x.retirado && x.ultimaConsultaOk && fin.getTime() - Date.parse(x.ultimaConsultaOk) > CADUCA_ANUNCIO_MS - HORA_MS).length;
    if (porCaducar) avisar(e, 'caducidad', 'aviso', `${porCaducar} fichas llevan más de 5 horas sin renovarse: su precio se oculta a las 6.`, fin); else resolver(e, 'caducidad', fin);
    ej.consultas = res.consultas; ej.ms = Date.now() - t0;
    if (real) { e.ejecuciones = [...e.ejecuciones, ej].slice(-150); guardarVigilancia(e); }
    return { ...res, ejecutada: true, motivo: ej.resultado, ms: ej.ms };
  } finally { if (turno) soltarTurno(turno); enCurso = false; }
}

function cortar(e: Estado, f: FalloEbay, ahora: Date, ej: Ejecucion): void {
  const motivo = f.tipo === 'credenciales' ? 'credenciales' : f.tipo === 'cuota' ? 'cuota' : 'conexion';
  const veces = e.corte?.motivo === motivo ? e.corte.veces + 1 : 1;
  const base = motivo === 'credenciales' ? 60 : motivo === 'cuota' ? 60 : 10, tope = motivo === 'credenciales' ? 240 : 60;
  e.corte = { motivo, veces, hasta: new Date(ahora.getTime() + (f.esperarMs ?? Math.min(base * 2 ** (veces - 1), tope) * MIN)).toISOString() };
  avisar(e, motivo, motivo === 'conexion' && veces < 3 ? 'aviso' : 'critico', `${f.message}. Próximo intento: ${e.corte.hasta}.`, ahora);
  ej.resultado = `detenida:${motivo}`;
}

function aplicar(e: Estado, grupo: Item[], leidas: Map<string, Lectura | FalloEbay>, vistos: Map<string, Product>, total: number, ahora: Date, real: boolean, res: Resultado, ej: Ejecucion): void {
  const en = ahora.toISOString();
  const recientes = Object.values(e.items).filter((x) => x.retirado && ahora.getTime() - Date.parse(x.retirado.en) < 24 * HORA_MS).length;
  let margen = Math.max(3, Math.ceil(total * 0.25)) - recientes, cerrojo: boolean | null = null, frenadas = 0;
  const escribir: Array<{ item: Item; poner: (p: Any) => boolean }> = [];

  const actuales = new Map(readProductsFromFile().map((p) => [p.id, p])); // misma lectura síncrona que se escribe después
  for (const item of grupo) {
    const r = leidas.get(item.productId)!, p = actuales.get(item.productId), previo = vistos.get(item.productId)!;
    ej.leidos++; item.ultimaConsulta = en;
    const ficha: Ficha = { id: item.productId, titulo: String(previo.title ?? '').slice(0, 80), resultado: '' }; res.fichas.push(ficha);
    if (!p || p.price !== previo.price || p.sourceId !== previo.sourceId || JSON.stringify((p as Any).retirado) !== JSON.stringify((previo as Any).retirado)) { ficha.resultado = 'cambiada_mientras_se_leia'; item.proxima = new Date(ahora.getTime() + TICK_MS).toISOString(); continue; }
    const d = decidir(p, item, r, ahora);
    const cambio = (campos: { antes: Any; despues: Any }, retirar: string | null): boolean => {
      const q = p as Any, mio = q.retirado?.por === POR; let quitar = retirar;
      if (quitar && !mio && margen <= 0) { frenadas++; quitar = null; }
      const antes = { ...campos.antes }, despues = { ...campos.despues };
      if (quitar && !mio) { antes.retirado = null; despues.retirado = { motivo: `ebay_${quitar}`, en, por: POR }; }
      else if (!retirar && mio) { antes.retirado = q.retirado; despues.retirado = null; }
      ficha.antes = antes; ficha.despues = despues;
      if (Object.keys(despues).length) {
        cerrojo ??= !real || tomarCerrojo(); // el catálogo no se toca mientras trabaja el ciclo diario
        if (!cerrojo) { ficha.resultado = 'aplazada_por_otro_proceso'; item.proxima = new Date(ahora.getTime() + TICK_MS).toISOString(); return false; }
        escribir.push({ item, poner: (x) => { for (const [k, v] of Object.entries(despues)) if (v === null) delete x[k]; else x[k] = v; if ('price' in despues || 'inStock' in despues) x.lastPriceSync = en; return true; } });
        item.ultimaModificacion = en; const { priceHistory: _a, ...a } = antes; const { priceHistory: _b, ...b } = despues;
        if (Object.keys(b).length) { item.cambios = [...item.cambios, { en, antes: a, despues: b }].slice(-5); ej.cambiados++; }
      }
      if (despues.retirado) { margen--; item.retirado = { motivo: quitar!, en }; ej.retirados++; } else if (!retirar && mio) { item.retirado = null; ej.repuestos++; }
      return true;
    };

    if (d.tipo === 'aplicar') {
      if (!cambio(parche(p, d.lectura, ahora), d.retirar)) continue;
      const nada = !Object.keys(ficha.despues!).some((k) => k !== 'priceHistory');
      ficha.resultado = d.retirar ? 'agotado' : ficha.despues!.retirado === null ? 'repuesta' : nada ? 'sin_cambios' : 'actualizada';
      Object.assign(item, { base: baseDe(d.lectura), ultimaConsultaOk: en, proxima: null, fallos: 0, noEncontrado: 0, dudoso: null, precioAceptado: null, revision: null, ultimoError: null, ultima: { precio: d.lectura.precio, disponible: d.lectura.disponible, envio: d.lectura.envio } } satisfies Partial<Item>);
      resolver(e, `revision:${item.productId}`, ahora); ej.correctos++;
      if (d.retirar && item.retirado && ahora.getTime() - Date.parse(item.retirado.en) > 14 * 24 * HORA_MS) item.proxima = new Date(ahora.getTime() + 24 * HORA_MS).toISOString();
    } else if (d.tipo === 'retirar') {
      if (!cambio({ antes: {}, despues: {} }, d.motivo)) continue;
      ficha.resultado = d.motivo; item.noEncontrado++; item.ultimoError = d.motivo; item.proxima = new Date(ahora.getTime() + 24 * HORA_MS).toISOString();
    } else if (d.tipo === 'revision') {
      ficha.resultado = 'a_revisar'; ficha.detalle = `${d.motivo}: ${d.detalle}`; ej.aRevisar++;
      item.revision = { motivo: d.motivo, detalle: d.detalle, en: item.revision?.motivo === d.motivo ? item.revision.en : en, base: baseDe(d.lectura), precio: d.lectura.precio };
      item.fallos = 0; item.proxima = new Date(ahora.getTime() + 4 * HORA_MS).toISOString();
      avisar(e, `revision:${item.productId}`, 'aviso', `${ficha.titulo}: ${ficha.detalle}. No se ha aplicado.`, ahora);
    } else {
      ficha.resultado = d.fallo ? 'error' : 'por_confirmar'; ficha.detalle = d.motivo; item.ultimoError = d.motivo; item.proxima = new Date(ahora.getTime() + d.ms).toISOString();
      if (d.fallo) { item.fallos++; ej.errores++; } else if (r instanceof FalloEbay) item.noEncontrado++; else item.dudoso = { precio: r.precio, en };
    }
  }
  if (frenadas) avisar(e, 'retirada_frenada', 'critico', `Se iban a retirar demasiadas fichas en 24 horas: ${frenadas} siguen visibles hasta que alguien lo revise o caduquen.`, ahora);

  res.escrituras += real ? escribir.length : 0;
  if (cerrojo && real) try {
    updateCatalog<void>((productos) => { for (const { item, poner } of escribir) { const x = productos.find((q) => q.id === item.productId); if (x) poner(x as Any); } return { changed: escribir.length > 0, result: undefined }; }, (productos) => writeJsonArrayFile(DATA_FILE_PATH, productos));
  } finally { soltarCerrojo(); }
}

/* ───────────── Decisiones de una persona ───────────── */

/** Acepta los nuevos rasgos o el nuevo precio de un anuncio en revisión: se aplicarán en la próxima comprobación. */
export function aceptarRevision(productId: string, ahora = new Date()): boolean {
  if (enCurso) throw new Error('Hay una comprobación en curso: inténtalo de nuevo en un minuto.');
  const e = leerVigilancia(), i = e.items[productId]; if (!i?.revision || !['cambio_de_vendedor', 'cambio_de_estado', 'anuncio_reutilizado', 'variacion_de_precio'].includes(i.revision.motivo)) return false;
  i.base = i.revision.base; i.precioAceptado = i.revision.precio; i.revision = null; i.dudoso = null; i.proxima = ahora.toISOString();
  resolver(e, `revision:${productId}`, ahora); guardarVigilancia(e); return true;
}

export function diagnostico(ahora = new Date()) {
  const e = leerVigilancia(), productos = readProductsFromFile(), vivos = sincronizar(e, productos, ahora), t = ahora.getTime(), items = Object.values(e.items), titulo = (id: string) => String((vivos.get(id) as Any)?.title ?? id).slice(0, 80);
  const cuenta = (v: string) => items.filter((i) => !i.retirado && i.ultimaConsultaOk && vigenciaDe(i.ultimaConsultaOk, t) === v).length;
  return {
    activo: refreshActivo(), caducidad: caducidadActiva(), enCurso, plan: planDeConsultas(vivos.size), consumo24h: consumo24h(e, ahora), cuota: e.cuota, corte: e.corte && Date.parse(e.corte.hasta) > t ? e.corte : null,
    fichas: { total: vivos.size, vigentes: cuenta('vigente'), sinPrecio: cuenta('caducado'), sinPublicar: cuenta('vencido'), nuncaLeidas: items.filter((i) => !i.ultimaConsultaOk).length, retiradas: items.filter((i) => i.retirado).length, aRevisar: items.filter((i) => i.revision).length },
    sinIdentificador: productos.filter((p) => esEbay(p) && !ebayAdapter.resolveSource(p)).map((p) => p.id),
    avisos: e.avisos.filter((a) => !a.resueltoEn), ejecuciones: e.ejecuciones.slice(-12).reverse(),
    items: items.map((i) => ({ id: i.productId, titulo: titulo(i.productId), ultimaConsulta: i.ultimaConsulta, ultimaConsultaOk: i.ultimaConsultaOk, ultimaModificacion: i.ultimaModificacion, proxima: i.proxima, retirado: i.retirado, revision: i.revision && { motivo: i.revision.motivo, detalle: i.revision.detalle, en: i.revision.en }, ultimoError: i.ultimoError })),
  };
}

/* ───────────── Programador ───────────── */

let iniciado = false;
export const programadorEbayIniciado = (): boolean => iniciado;
/** Tamaño del grupo de cada paso: el doble de lo necesario para dar la vuelta a tiempo, y así recuperar atrasos. */
export const porPaso = (n: number, intervaloHoras: number): number => Math.min(60, Math.max(3, Math.ceil((n * TICK_MS * 2) / (intervaloHoras * HORA_MS))));

/** Sin EBAY_REFRESH_ENABLED=true no crea ningún temporizador. */
export function startEbayRefreshScheduler(): void {
  if (iniciado || !refreshActivo()) return;
  iniciado = true;
  const paso = async () => {
    try {
      const n = readProductsFromFile().filter(esEbay).length; if (!n) return;
      const r = await pasada({ modo: 'real', origen: 'programada', limite: porPaso(n, planDeConsultas(n).intervaloHoras) });
      if (r.fichas.length) console.log(`[eBay] ${r.fichas.length} comprobadas, ${r.escrituras} escritas, ${r.consultas} consultas (${r.motivo}).`);
    } catch (x) { console.error('[eBay] La comprobación falló:', (x as Error).message); }
  };
  setTimeout(() => void paso(), 2 * MIN).unref?.();
  setInterval(() => void paso(), TICK_MS).unref?.();
}
