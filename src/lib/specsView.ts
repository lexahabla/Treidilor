/**
 * ==============================================================================
 * TREIDILOR — FICHA TÉCNICA DESPLEGABLE (vista pura)
 * ==============================================================================
 * Muestra de inicio, como máximo, SEIS características principales elegidas según la categoría del producto; el resto queda tras el control
 * «Ver todas las características». No elimina ni modifica ningún dato: sólo ordena la presentación de `product.specs`.
 *
 * Familia de producto (por el título, mismo criterio que el comparador de modelos): ordenador, auriculares, móvil, televisor, etc. Cada familia
 * tiene una lista ORDENADA de conceptos relevantes; se toman los que el producto declara (por la etiqueta de la especificación) hasta completar
 * seis; si faltan, se rellenan con las siguientes en su orden original.
 * ==============================================================================
 */

import { functionFamilyOf } from './modelComparison';

export const FEATURED_MAX = 6;
/** El desplegable sólo existe con 12 o más características (se ven 6 = la mitad de 12); con menos se muestran todas, sin control. */
export const COLLAPSE_MIN = 12;

export interface SpecEntry { label: string; value: string }
export interface SpecsView { featured: SpecEntry[]; rest: SpecEntry[]; family: string | null }

const fold = (t: unknown) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Conceptos por familia, en orden de relevancia. Cada regex se prueba contra la ETIQUETA de la especificación (sin tildes). */
type Plantilla = Array<[nombre: string, etiqueta: RegExp]>;
const COMPUTER: Plantilla = [['Procesador', /procesador|cpu/], ['Memoria RAM', /^ram$|memoria ram|ram instalada|memoria$/], ['Almacenamiento', /almacenamiento|disco|ssd/], ['Pantalla', /pantalla|screen/], ['Gráfica', /gpu|grafic/], ['Resolución', /resoluc/], ['Batería', /bater/], ['Sistema operativo', /sistema operativo|^so$/]];
const PRIORITY: Record<string, Plantilla> = {
  portatil: COMPUTER,
  tablet: [['Pantalla', /pantalla|screen/], ['Procesador', /procesador|cpu/], ['Memoria RAM', /^ram$|memoria ram|memoria$/], ['Almacenamiento', /almacenamiento|storage/], ['Batería', /bater/], ['Cámara', /camara/], ['Sistema operativo', /sistema operativo/], ['Conectividad', /conectiv/]],
  movil: [['Pantalla', /pantalla|screen/], ['Procesador', /procesador|cpu/], ['Memoria RAM', /^ram$|memoria ram|memoria$/], ['Almacenamiento', /almacenamiento|storage/], ['Cámara', /camara/], ['Batería', /bater/], ['Sistema operativo', /sistema operativo/], ['Conectividad', /conectiv/]],
  auriculares: [['Autonomía', /autonom|duracion|horas/], ['Conectividad', /conectiv|bluetooth/], ['Batería', /bater/], ['Micrófono', /microfono|mic/], ['Tipo', /^tipo$|tipo de|formato|diseno/], ['Cancelación de ruido', /cancelacion|anc|ruido/], ['Resistencia al agua', /resistencia|impermeab|ipx/], ['Peso', /peso/]],
  altavoz: [['Potencia', /potencia|power|^w$/], ['Autonomía', /autonom|duracion|horas/], ['Conectividad', /conectiv|bluetooth/], ['Batería', /bater/], ['Resistencia al agua', /resistencia|impermeab|ipx/], ['Tipo', /^tipo$|formato/], ['Peso', /peso/]],
  reloj: [['Pantalla', /pantalla/], ['Autonomía', /autonom|bater/], ['Conectividad', /conectiv|bluetooth/], ['Resistencia al agua', /resistencia|impermeab|agua/], ['Sensores', /sensor|salud|gps/], ['Compatibilidad', /compatib/], ['Peso', /peso/]],
  monitor: [['Tamaño de pantalla', /pantalla|tamano|pulgadas/], ['Resolución', /resoluc/], ['Frecuencia de refresco', /frecuencia|hz|refresco/], ['Tipo de panel', /panel|tipo/], ['Tiempo de respuesta', /tiempo de respuesta/], ['Conexiones', /conectiv|puertos|hdmi/]],
  televisor: [['Tamaño de pantalla', /pantalla|tamano|pulgadas/], ['Resolución', /resoluc/], ['Frecuencia de refresco', /frecuencia|hz|refresco/], ['Tipo de panel', /panel|tipo/], ['Sistema operativo', /smart|sistema operativo/], ['Conexiones', /conectiv|puertos|hdmi/]],
  almacenamiento: [['Capacidad', /capacidad|almacenamiento/], ['Conexión', /interfaz|conexion|usb/], ['Velocidad', /velocidad|lectura|escritura/], ['Tipo', /tipo|formato/], ['Peso', /peso/]],
  camara: [['Resolución', /resoluc|megapixel|mp/], ['Vídeo', /video|grabacion/], ['Batería', /bater|autonom/], ['Pantalla', /pantalla/], ['Conectividad', /conectiv|wifi/], ['Resistencia al agua', /resistencia|agua/]],
  raton: [['Sensor', /sensor|dpi/], ['Conectividad', /conectiv|inalambric/], ['Batería', /bater|autonom/], ['Botones', /botones/], ['Peso', /peso/]],
  teclado: [['Conectividad', /conectiv|inalambric/], ['Tipo de tecla', /tipo|switch|mecanic/], ['Distribución', /distribucion|idioma|layout/], ['Batería', /bater|autonom/], ['Retroiluminación', /retroiluminacion/]],
};

/** Familias que sólo se usan para decir qué falta al revisar una ficha: la tienda no las ordena de otra forma. */
const SOLO_REVISION: Record<string, Plantilla> = {
  aspirador: [['Potencia de succión', /succion|potencia|pascal|^pa$/], ['Autonomía', /autonom|bater|duracion/], ['Capacidad del depósito', /deposito|capacidad/], ['Filtro', /filtr|hepa/], ['Ruido', /ruido|sonor|db/], ['Peso', /peso/]],
  freidora: [['Capacidad', /capacidad|litros/], ['Potencia', /potencia|vatios/], ['Temperatura', /temperatura/], ['Programas', /program|modos|funcion/], ['Medidas', /medida|dimension|tamano/]],
  cafetera: [['Presión', /presion|bar/], ['Potencia', /potencia|vatios/], ['Capacidad del depósito', /deposito|capacidad/], ['Tipo de café', /tipo|capsula|molido|grano/], ['Medidas', /medida|dimension|tamano/]],
};
export const FAMILIA_EN_CLARO: Record<string, string> = { portatil: 'un portátil', tablet: 'una tableta', movil: 'un móvil', auriculares: 'unos auriculares', altavoz: 'un altavoz', reloj: 'un reloj', monitor: 'un monitor', televisor: 'un televisor', almacenamiento: 'una unidad de almacenamiento', camara: 'una cámara', raton: 'un ratón', teclado: 'un teclado', aspirador: 'una aspiradora', freidora: 'una freidora', cafetera: 'una cafetera' };

/** Qué características propias de su familia no tiene la ficha. Sin familia reconocida no se exige ninguna. */
export function caracteristicasPendientes(product: { title?: string; specs?: Record<string, unknown> | null }): { family: string | null; faltan: string[] } {
  const family = functionFamilyOf({ title: product.title }), plantilla = (family && (PRIORITY[family] ?? SOLO_REVISION[family])) || [];
  const etiquetas = Object.entries(product.specs ?? {}).filter(([k, v]) => k.trim() && String(v ?? '').trim()).map(([k]) => fold(k));
  return { family, faltan: plantilla.filter(([, re]) => !etiquetas.some((e) => re.test(e))).map(([nombre]) => nombre) };
}

/** Ordena la ficha técnica: seis principales por categoría + el resto. Las entradas sin valor se omiten; ninguna se elimina del catálogo. */
export function buildSpecsView(product: { title?: string; specs?: Record<string, unknown> | null }, max = FEATURED_MAX): SpecsView {
  const entries: SpecEntry[] = Object.entries(product.specs ?? {})
    .map(([label, value]) => ({ label: String(label), value: String(value ?? '').trim() }))
    .filter((e) => e.label.trim() && e.value);
  const family = functionFamilyOf({ title: product.title });
  const wanted = (family && PRIORITY[family]) || [];
  const featured: SpecEntry[] = [];
  const used = new Set<number>();
  for (const [, re] of wanted) {
    if (featured.length >= max) break;
    const i = entries.findIndex((e, idx) => !used.has(idx) && re.test(fold(e.label)));
    if (i >= 0) { used.add(i); featured.push(entries[i]); }
  }
  // Relleno hasta seis: primero lo que más informa; color, marca y garantía quedan para el desplegable.
  const LOW = /^(color|colour|marca|brand|garantia|modelo|nombre)/;
  for (const pass of [false, true]) {
    for (let i = 0; i < entries.length && featured.length < max; i++) {
      if (!used.has(i) && LOW.test(fold(entries[i].label)) === pass) { used.add(i); featured.push(entries[i]); }
    }
  }
  const rest = entries.filter((_, i) => !used.has(i));
  // Pocas características: todas visibles y sin desplegable.
  if (entries.length < COLLAPSE_MIN) return { featured: [...featured, ...rest], rest: [], family };
  return { featured, rest, family };
}
