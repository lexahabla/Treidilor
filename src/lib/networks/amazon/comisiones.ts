/**
 * TREIDILOR — AMAZON.ES · COMISIÓN ESTIMADA
 *
 * Creators API no da la comisión de ningún producto. Aquí se ESTIMA con la tarifa pública de Amazon.es y la categoría que da la propia API
 * (nunca la categoría editorial de TREIDILOR). No es la comisión real: esa sólo está en los informes de Afiliados (`ventasAfiliados`).
 *
 *  - TARIFA copia la tabla oficial con sus nombres literales; REGLAS dice a qué filas puede corresponder cada rama de Amazon. El porcentaje
 *    sale siempre de la tabla: cambiar una tarifa es cambiar una línea.
 *  - Amazon decide la categoría al liquidar. Si una rama puede caer en dos filas (una aspiradora es «Cocina» y también electrodoméstico) se da
 *    el intervalo; si no hay correspondencia comprobada, no se estima. No hay porcentaje por defecto.
 *  - Se paga sobre lo cobrado SIN impuestos, envío ni descuentos (Políticas del Programa, «Ingresos Adscritos»). El IVA depende del
 *    producto (Ley 37/1992, arts. 90 y 91): se usa el intervalo que cabe en cada rama.
 */
import type { ComisionEstimada } from '../types';
import type { ItemAmazon } from './items';

export const TARIFA = {
  titulo: 'Tarifas de Ingresos por Comisiones Estándar del Programa para el Sitio de Amazon ES',
  fuente: 'https://afiliados.amazon.es/help/node/topic/GRXPHT8U84RAYDXZ',
  consultada: '2026-12-28',
  /** La tarifa propia de la cuenta exige iniciar sesión en Afiliados: esta es la estándar. Bonificaciones y campañas van aparte. */
  notas: ['No se ha podido comparar con la tarifa que figura dentro de la cuenta.', 'La tabla «scheduleoct1» es una versión antigua (3 %–12 %) y no se usa.'],
  filas: [
    { pct: 6, categorias: ['Amazon Fashion Marcas Propias', 'Ropa y Accesorios', 'Lujo', 'Beauty de Tiendas de Lujo', 'Moda de Tiendas de Lujo', 'Zapatos, Bolsos y Carteras', 'Relojes'] },
    { pct: 5, categorias: ['Amazon Instant Video', 'Audiolibros Audible', 'Automoción', 'Libros', 'Música Digital', 'Muebles', 'Handmade (Productos Artesanales)', 'Hogar', 'Bricolaje', 'Joyería', 'Libros Kindle', 'Cocina y Comedor', 'Música', 'Herramientas Eléctricas'] },
    { pct: 4, categorias: ['Belleza', 'Equipaje', 'Aparatos de Cuidado Personal', 'Deportes y Fitness'] },
    { pct: 2.5, categorias: ['Electrodomésticos', 'Dispositivos Fire TV', 'Electrónica Móvil'] },
    { pct: 1, categorias: ['Amazon Fresh', 'Alimentación', 'Despensa', 'Consolas de Videojuegos', 'Videojuegos'] },
    { pct: 0, categorias: ['Aplicaciones Android', 'Tarjeta Regalo', 'Tarjetas Regalo', 'Kindle Unlimited', 'Otras Marcas de Tarjetas Regalo', 'Productos Coach', 'Vino'] },
    { pct: 3, categorias: ['Todas las demás categorías'] },
  ],
} as const;

export type CategoriaTarifa = (typeof TARIFA.filas)[number]['categorias'][number];
const PCT = new Map<string, number>(TARIFA.filas.flatMap((f) => f.categorias.map((c) => [c, f.pct] as const)));

/** Pasados estos días sin revisar la tarifa, la estimación baja a confianza «baja» y lo dice. */
export const REVISAR_A_LOS_DIAS = 90;

const RESTO: CategoriaTarifa = 'Todas las demás categorías';
interface Regla { /** Sobre la ruta sin acentos ni mayúsculas: «hogar y cocina > muebles > …». */ si: RegExp; categorias: CategoriaTarifa[]; /** Sin valor, 21 % (tipo general). */ iva?: [number, number] }

/** Gana la primera que encaja. Más de una categoría = no se sabe en cuál la pondrá Amazon. */
export const REGLAS: Regla[] = [
  { si: /^(cheques|tarjetas?) regalo/, categorias: ['Tarjetas Regalo'] },
  { si: /^(appstore|apps y juegos)/, categorias: ['Aplicaciones Android'] },
  { si: /kindle unlimited/, categorias: ['Kindle Unlimited'] },
  { si: /^tienda kindle/, categorias: ['Libros Kindle'], iva: [4, 4] },
  { si: /^(audible|audiolibros)/, categorias: ['Audiolibros Audible'], iva: [4, 21] },
  { si: /^libros/, categorias: ['Libros'], iva: [4, 4] },
  { si: /^prime video/, categorias: ['Amazon Instant Video'] },
  { si: /^musica digital/, categorias: ['Música Digital'] },
  { si: /^(musica|cds? y vinilos)/, categorias: ['Música'] },

  { si: /^(alimentacion|amazon fresh|despensa).*\b(vinos?|champan|cavas?|espumosos?)\b/, categorias: ['Vino'] },
  { si: /^(alimentacion|amazon fresh|despensa)/, categorias: ['Alimentación'], iva: [4, 21] },

  { si: /^videojuegos.*accesorios/, categorias: ['Videojuegos', RESTO] },
  { si: /^videojuegos/, categorias: ['Videojuegos'] },

  { si: /^(electronica|dispositivos amazon).*fire tv/, categorias: ['Dispositivos Fire TV'] },
  { si: /^electronica.*(movil|telefon|smartphone|wearable|tecnologia vestible|reloj|portatil|mp3)/, categorias: ['Electrónica Móvil', RESTO] },
  { si: /^informatica.*tablet/, categorias: ['Electrónica Móvil', RESTO] },
  { si: /^(electronica|informatica|dispositivos amazon)/, categorias: [RESTO] },

  { si: /^grandes electrodomesticos/, categorias: ['Electrodomésticos'] },
  { si: /^hogar.*(muebles)/, categorias: ['Muebles'] },
  { si: /^hogar.*(aspira|electrodomestico|climatizacion|calefac|ventila|purificador|humidific|cafeter|plancha|freidora|batidora|robots? de cocina|microondas)/, categorias: ['Electrodomésticos', 'Hogar', 'Cocina y Comedor'] },
  { si: /^hogar/, categorias: ['Hogar', 'Cocina y Comedor'] },
  { si: /^iluminacion/, categorias: ['Hogar', 'Bricolaje', RESTO] },
  { si: /^bricolaje.*(electrodomestico|climatizacion|calefac|ventila|purificador)/, categorias: ['Electrodomésticos', 'Bricolaje'] },
  { si: /^bricolaje/, categorias: ['Bricolaje', 'Herramientas Eléctricas'] },
  { si: /^jardin.*muebles/, categorias: ['Muebles', RESTO] },
  { si: /^jardin/, categorias: [RESTO], iva: [10, 21] },
  { si: /^(coche y moto|automocion).*(electronica|gps)/, categorias: ['Automoción', RESTO] },
  { si: /^(coche y moto|automocion)/, categorias: ['Automoción'] },

  { si: /^belleza.*lujo/, categorias: ['Belleza', 'Beauty de Tiendas de Lujo'] },
  { si: /^belleza/, categorias: ['Belleza', 'Aparatos de Cuidado Personal'] },
  { si: /^salud y cuidado personal.*(afeit|depila|bucal|dental|masaje|electric|bascula)/, categorias: ['Aparatos de Cuidado Personal', RESTO] },
  { si: /^salud y cuidado personal/, categorias: [RESTO], iva: [4, 21] },
  { si: /^deportes.*(ropa|calzado|zapat)/, categorias: ['Deportes y Fitness', 'Ropa y Accesorios'] },
  { si: /^deportes/, categorias: ['Deportes y Fitness'] },

  { si: /^(moda|ropa).*joyeria/, categorias: ['Joyería'] },
  { si: /^(moda|ropa|equipaje).*(equipaje|maleta|mochila)/, categorias: ['Equipaje', 'Zapatos, Bolsos y Carteras'] },
  { si: /^equipaje/, categorias: ['Equipaje'] },
  { si: /^(moda|ropa|zapatos)/, categorias: ['Ropa y Accesorios', 'Zapatos, Bolsos y Carteras'] },
  { si: /^relojes/, categorias: ['Relojes'] },
  { si: /^joyeria/, categorias: ['Joyería'] },
  { si: /^(productos )?handmade/, categorias: ['Handmade (Productos Artesanales)'] },

  { si: /^bebe.*(aliment|leche|papilla)/, categorias: ['Alimentación', RESTO], iva: [4, 21] },
  { si: /^(productos para )?mascotas/, categorias: [RESTO], iva: [10, 21] },
  { si: /^(juguetes|bebe|oficina|instrumentos musicales|industria|software|peliculas y tv)/, categorias: [RESTO] },
];

const plegar = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const centimos = (n: number): number => Math.round(n * 100) / 100;

/** Lo que cabría cobrar por este producto con la tarifa estándar. Sólo mira la categoría de Amazon, el precio y si es nuevo. */
export function estimarComisionAmazon(i: Pick<ItemAmazon, 'nodos' | 'precio' | 'moneda' | 'condicion' | 'marca'>, ahora = Date.now()): ComisionEstimada {
  const base = { fuente: TARIFA.fuente, consultada: TARIFA.consultada };
  const reglas = i.nodos.map((n) => REGLAS.find((r) => r.si.test(plegar(n.ruta.join(' > ')))));
  const raices = [...new Set(i.nodos.map((n) => n.ruta[0]))].join(', ');
  // Una sola categoría sin correspondencia basta para no estimar: podría ser justo la que aplique Amazon.
  if (!reglas.length || reglas.some((r) => !r)) return { estado: 'no_disponible', categorias: [], motivo: raices ? `No hay correspondencia comprobada entre «${raices}» y la tarifa de Amazon.es.` : 'Amazon no ha dado la categoría del producto.', ...base };

  const halladas = reglas as Regla[];
  const categorias: CategoriaTarifa[] = plegar(i.marca ?? '') === 'coach' ? ['Productos Coach'] : [...new Set(halladas.flatMap((r) => r.categorias))];
  const pcts = categorias.map((c) => PCT.get(c)!);
  const [pctMin, pctMax] = [Math.min(...pcts), Math.max(...pcts)];
  const ivas = halladas.flatMap((r) => r.iva ?? [21]);
  // En usados y reacondicionados el vendedor puede aplicar el régimen de bienes usados y no desglosar IVA.
  const [ivaMin, ivaMax] = [i.condicion && i.condicion !== 'New' ? 0 : Math.min(...ivas), Math.max(...ivas)];
  const importe = (pct: number, iva: number) => centimos((i.precio! / (1 + iva / 100)) * (pct / 100));
  const vieja = ahora - Date.parse(TARIFA.consultada) > REVISAR_A_LOS_DIAS * 86_400_000;
  const unica = pctMin === pctMax;
  return {
    estado: unica ? 'estimada' : 'intervalo',
    pctMin, pctMax, ivaMin, ivaMax,
    ...(i.precio && (i.moneda ?? 'EUR') === 'EUR' ? { eurMin: importe(pctMin, ivaMax), eurMax: importe(pctMax, ivaMin) } : {}),
    categorias,
    confianza: unica && !vieja ? 'media' : 'baja',
    motivo: [
      unica ? (pctMax === 0 ? 'Amazon no paga comisión por esta categoría.' : 'Una sola tarifa posible para su categoría.') : 'Su categoría puede corresponder a varias tarifas y decide Amazon.',
      vieja && `La tarifa se leyó hace más de ${REVISAR_A_LOS_DIAS} días: hay que revisarla.`,
    ].filter(Boolean).join(' '),
    ...base,
  };
}
