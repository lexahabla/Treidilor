/**
 * TREIDILOR — AMAZON CREATORS API · FOTOS OFICIALES, SÓLO DE PASO (permiso `imagenes`, cerrado por defecto)
 *
 * Licencia §2(h): de una imagen sólo se puede tener el ENLACE, y 24 h como máximo. El enlace vive en memoria (`contenido.ts`), se pide cuando
 * alguien está viendo el producto y se renueva antes de caducar. Nunca se escribe en disco ni en el HTML (que se copia, se indexa y se
 * guarda): lo entrega `/api/amazon/imagenes` y el navegador lo pone sobre la ilustración propia. No se descarga ninguna imagen.
 */
import { AlmacenContenido } from './contenido';
import { MAX_ASIN, getItems } from './cliente';
import { resolverCredencialesAmazon } from './credenciales';
import { conCupoAmazon } from './cupo';
import { RECURSOS } from './items';
import { puertaAmazon } from './puertas';

const HORA = 3_600_000;
/** Con menos vida que esto se vuelve a pedir, y mientras tanto se sigue enseñando. */
const MARGEN_MS = HORA;
/** Lo que caduque antes de esto puede ir en el hueco de una llamada que sale de todos modos. */
const MARGEN_RELLENO_MS = 12 * HORA;
/** Un ASIN sin foto, o un fallo, no se vuelve a preguntar hasta pasado este tiempo. */
const REINTENTO_MS = HORA;

const almacen = new AlmacenContenido(2_000);
const noPreguntar = new Map<string, number>();
const enCurso = new Map<string, Promise<void>>();
/** Veces que se ha pedido cada ASIN desde el arranque (sólo el número): decide con qué se completa un lote. */
const visitas = new Map<string, number>();

export interface ImagenOficial { url: string; caducaEn: string }

function olvidarImagenes(): void { almacen.olvidar(); noPreguntar.clear(); visitas.clear(); }

async function pedir(asins: string[]): Promise<void> {
  const { credenciales } = resolverCredencialesAmazon();
  let vistos: string[] = [];
  try {
    if (!credenciales) return;
    const { items } = await conCupoAmazon('imagenes', 4, () => getItems(asins, { credenciales, recursos: RECURSOS.imagenes }));
    const conFoto = items.filter((i) => i.imagen);
    almacen.guardar(conFoto, Date.now());
    vistos = conFoto.map((i) => i.asin);
  } catch { /* sin foto oficial se queda la ilustración: nunca rompe la página */ } finally {
    for (const a of asins) if (!vistos.includes(a)) noPreguntar.set(a, Date.now() + REINTENTO_MS);
  }
}

/** Fotos vigentes de hasta 10 productos; pide a Amazon, en una sola llamada, sólo las que faltan o están a punto de caducar. */
export async function imagenesOficiales(pedidos: string[]): Promise<Record<string, ImagenOficial>> {
  if (!puertaAmazon('imagenes').abierta) { olvidarImagenes(); return {}; }
  const asins = [...new Set(pedidos)].slice(0, MAX_ASIN);
  const ahora = Date.now();
  const falta = (margen: number) => (a: string) => !(Date.parse(almacen.vigente(a, ahora)?.caducaEn ?? '') - ahora > margen) && !((noPreguntar.get(a) ?? 0) > ahora);
  for (const a of asins) visitas.set(a, (visitas.get(a) ?? 0) + 1);
  const faltan = asins.filter(falta(MARGEN_MS));
  const nuevos = faltan.filter((a) => !enCurso.has(a));
  if (nuevos.length) {
    // La llamada cuesta lo mismo con 1 que con 10: se completa con lo más visitado que no tenga foto o caduque en las próximas horas.
    const otros = [...visitas].filter(([a]) => !nuevos.includes(a) && !enCurso.has(a) && falta(MARGEN_RELLENO_MS)(a)).sort((x, y) => y[1] - x[1]);
    nuevos.push(...otros.slice(0, MAX_ASIN - nuevos.length).map(([a]) => a));
    const p = pedir(nuevos).finally(() => nuevos.forEach((a) => enCurso.delete(a)));
    nuevos.forEach((a) => enCurso.set(a, p));
  }
  await Promise.all(faltan.map((a) => enCurso.get(a)));
  return Object.fromEntries(asins.flatMap((a) => { const v = almacen.vigente(a, Date.now()); return v ? [[a, { url: v.item.imagen!, caducaEn: v.caducaEn }]] : []; }));
}
