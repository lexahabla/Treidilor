/**
 * TREIDILOR — AMAZON CREATORS API · CONTENIDO OFICIAL «DE PASO» PARA LA TIENDA (enlaces, fotos y ofertas)
 *
 * Todo vive en memoria (`contenido.ts`), con la caducidad de la Licencia §2(h): enlaces del producto y de sus imágenes 24 h, ofertas 1 h. Se pide cuando alguien
 * mira el producto y nunca se escribe en disco ni en el HTML. Cada uso tiene su permiso; con varios abiertos, UNA llamada sirve a todos:
 * dos visitas a la vez, o la foto y el precio de la misma ficha, comparten la misma petición a Amazon.
 */
import { AlmacenContenido, type ItemVigente } from './contenido';
import { MAX_ASIN, getItems, type ResultadoItems } from './cliente';
import { resolverCredencialesAmazon } from './credenciales';
import { conCupoTienda } from './cupo';
import { RECURSOS, type ItemAmazon } from './items';
import { puertaAmazon } from './puertas';

const HORA = 3_600_000;
export type UsoTienda = 'enlaces' | 'imagenes' | 'ofertas';
const RECURSOS_DE: Record<UsoTienda, readonly string[]> = { enlaces: RECURSOS.comprobacion, imagenes: RECURSOS.imagenes, ofertas: RECURSOS.oferta };
/** `margen`: con menos vida que esto se vuelve a pedir, y mientras tanto se sigue enseñando. `relleno`: lo que caduque antes puede ir en el hueco de una llamada que sale de todos modos. */
const USOS: Record<UsoTienda, { margen: number; relleno: number; caduca: (v: ItemVigente) => string | undefined; sirve: (i: ItemAmazon) => boolean }> = {
  enlaces: { margen: HORA, relleno: 12 * HORA, caduca: (v) => v.caducaEn, sirve: (i) => Boolean(i.enlace) },
  imagenes: { margen: HORA, relleno: 12 * HORA, caduca: (v) => (v.item.imagen ? v.caducaEn : undefined), sirve: (i) => Boolean(i.imagen) },
  ofertas: { margen: 5 * 60_000, relleno: 20 * 60_000, caduca: (v) => (v.item.ofertas.length ? v.ofertaCaducaEn : undefined), sirve: (i) => i.ofertas.length > 0 },
};
/** Lo que Amazon no da, o un fallo, no se vuelve a preguntar hasta pasado este tiempo. */
const REINTENTO_MS = HORA;

const almacen = new AlmacenContenido(2_000);
const noPreguntar = new Map<string, number>();
const enCurso = new Map<string, Promise<void>>();
/** Veces que se ha pedido cada ASIN desde el arranque (sólo el número): decide con qué se completa un lote. */
const visitas = new Map<string, number>();
let abiertosAntes = '';

export const usosAbiertos = (): UsoTienda[] => (Object.keys(USOS) as UsoTienda[]).filter((u) => puertaAmazon(u).abierta);
/** Recursos que hacen falta para los permisos abiertos, sin repetir. */
export const recursosDeTienda = (usos = usosAbiertos()): string[] => [...new Set(usos.flatMap((u) => RECURSOS_DE[u]))];

/** Si se cierra (o abre) un permiso, lo recibido con los anteriores se borra de verdad. */
function revisarPermisos(): UsoTienda[] {
  const usos = usosAbiertos(), firma = usos.join();
  if (firma !== abiertosAntes) { almacen.olvidar(); noPreguntar.clear(); visitas.clear(); abiertosAntes = firma; }
  return usos;
}

/** Guarda en memoria lo que ya ha llegado por otra vía (el vigilante) para no pedirlo dos veces. */
export function recibir(r: ResultadoItems, ahora = Date.now()): void {
  const usos = revisarPermisos(); if (!usos.length) return;
  almacen.guardar(r.items, ahora);
  for (const u of usos) {
    for (const i of r.items) if (USOS[u].sirve(i)) noPreguntar.delete(`${u}:${i.asin}`); else noPreguntar.set(`${u}:${i.asin}`, ahora + REINTENTO_MS);
    for (const a of r.ausentes) noPreguntar.set(`${u}:${a}`, ahora + REINTENTO_MS);
  }
  almacen.olvidar(r.ausentes); // Amazon ya no lo devuelve: lo anterior deja de enseñarse
}

async function pedir(asins: string[], usos: UsoTienda[]): Promise<void> {
  const fallo = () => { for (const u of usos) for (const a of asins) noPreguntar.set(`${u}:${a}`, Date.now() + REINTENTO_MS); };
  const { credenciales } = resolverCredencialesAmazon();
  if (!credenciales) return fallo();
  try { recibir(await conCupoTienda(usos.join('+'), 4, () => getItems(asins, { credenciales, recursos: recursosDeTienda(usos) }))); } catch { fallo(); /* sin dato oficial queda lo propio: nunca rompe la página */ }
}

/** Lo vigente de hasta 10 productos; pide a Amazon, en una sola llamada, sólo lo que falta o está a punto de caducar. */
export async function dePaso(uso: UsoTienda, pedidos: string[]): Promise<Record<string, ItemVigente>> {
  const usos = revisarPermisos();
  if (!usos.includes(uso)) return {};
  const u = USOS[uso], asins = [...new Set(pedidos)].slice(0, MAX_ASIN), ahora = Date.now();
  const falta = (margen: number) => (a: string) => { const v = almacen.vigente(a, ahora); return !(Date.parse((v && u.caduca(v)) ?? '') - ahora > margen) && !((noPreguntar.get(`${uso}:${a}`) ?? 0) > ahora); };
  for (const a of asins) visitas.set(a, (visitas.get(a) ?? 0) + 1);
  const faltan = asins.filter(falta(u.margen)), nuevos = faltan.filter((a) => !enCurso.has(a));
  if (nuevos.length) {
    // La llamada cuesta lo mismo con 1 que con 10: se completa con lo más visitado que no tenga dato o caduque pronto.
    const otros = [...visitas].filter(([a]) => !nuevos.includes(a) && !enCurso.has(a) && falta(u.relleno)(a)).sort((x, y) => y[1] - x[1]);
    nuevos.push(...otros.slice(0, MAX_ASIN - nuevos.length).map(([a]) => a));
    const p = pedir(nuevos, usos).finally(() => nuevos.forEach((a) => enCurso.delete(a)));
    nuevos.forEach((a) => enCurso.set(a, p));
  }
  await Promise.all(faltan.map((a) => enCurso.get(a)));
  return Object.fromEntries(asins.flatMap((a) => { const v = almacen.vigente(a, Date.now()); return v && u.caduca(v) ? [[a, v]] : []; }));
}
