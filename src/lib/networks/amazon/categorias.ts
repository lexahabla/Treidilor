/**
 * TREIDILOR — AMAZON CREATORS API · DEPARTAMENTO (`SearchIndex`) DE CADA SUBCATEGORÍA
 *
 * Traduce la taxonomía de TREIDILOR (`taxonomia/arbol.ts`, que no cambia) al departamento oficial de Amazon.es. Los identificadores salen de la
 * lista oficial de `SearchIndex` para España, leída el 27/12/2026; una subcategoría repartida entre varios departamentos se queda SIN
 * asignar y se busca en todos, en lugar de perder resultados por una suposición.
 *
 * No hay `browseNodeId`: Amazon no publica la lista de Amazon.es y ninguno se ha podido validar. Se añadirán cuando los devuelva la propia
 * API (`browseNodeInfo`), nunca de memoria.
 */
import { nodoPorId, rutaDe } from '../../taxonomia/arbol';

/** Departamentos de Amazon.es que se usan, con su nombre oficial en español. */
export const DEPARTAMENTOS = {
  Appliances: 'Grandes electrodomésticos', Automotive: 'Coche y moto', Beauty: 'Belleza', Computers: 'Informática', Electronics: 'Electrónica',
  GardenAndOutdoor: 'Jardín', HealthPersonalCare: 'Salud y cuidado personal', HomeAndKitchen: 'Hogar y cocina', Lighting: 'Iluminación',
  SportsAndOutdoors: 'Deportes y aire libre', ToolsAndHomeImprovement: 'Bricolaje y herramientas', VideoGames: 'Videojuegos',
} as const;
export type Departamento = keyof typeof DEPARTAMENTOS;

const POR_DEPARTAMENTO: Record<Departamento, Record<string, string[]>> = {
  Electronics: { 'electronica-tecnologia': ['smartphones-y-telefonos', 'televisores', 'audio-y-sonido', 'fotografia-y-video', 'relojes-inteligentes'] },
  Computers: { 'electronica-tecnologia': ['tablets', 'portatiles-y-sobremesa', 'componentes', 'monitores-y-perifericos', 'redes-y-conectividad'] },
  VideoGames: { 'electronica-tecnologia': ['consolas-y-videojuegos'] },
  Appliances: { electrodomesticos: ['frigorificos-y-congeladores', 'lavadoras-y-secadoras', 'lavavajillas'] },
  HomeAndKitchen: {
    electrodomesticos: ['cafeteras', 'freidoras-de-aire', 'robots-de-cocina', 'aspiradoras', 'robots-de-limpieza', 'pequenos-electrodomesticos'],
    'hogar-cocina': ['muebles', 'decoracion', 'menaje-y-utensilios', 'organizacion-y-almacenaje', 'dormitorio', 'bano', 'textiles'],
  },
  Lighting: { 'hogar-cocina': ['iluminacion'] },
  ToolsAndHomeImprovement: { 'jardin-bricolaje-herramientas': ['herramientas-electricas', 'herramientas-manuales', 'taller-y-maquinaria', 'mantenimiento-y-reparaciones', 'pintura-y-construccion'] },
  GardenAndOutdoor: { 'jardin-bricolaje-herramientas': ['jardineria', 'maquinaria-de-jardin', 'riego', 'barbacoas', 'piscinas', 'terrazas-y-exterior'] },
  SportsAndOutdoors: {
    'deportes-outdoor': ['ciclismo-y-btt', 'fitness-y-gimnasio', 'senderismo', 'montana-y-escalada', 'camping', 'trekking', 'deportes-acuaticos', 'deportes-de-invierno', 'running', 'aventura-y-supervivencia', 'equipamiento-deportivo', 'deportes-de-equipo'],
    'motor-movilidad': ['bicicletas-electricas'],
  },
  Automotive: { 'motor-movilidad': ['motociclismo', 'cascos-y-equipamiento-motorista', 'trail-adventure-y-touring', 'accesorios-y-equipaje-moto', 'recambios-y-mantenimiento-moto', 'automovil-y-accesorios'] },
  Beauty: { 'belleza-salud-cuidado-personal': ['cuidado-facial-y-corporal', 'cuidado-corporal', 'cosmetica', 'cuidado-del-cabello', 'secadores-y-planchas', 'accesorios-de-belleza'] },
  HealthPersonalCare: { 'belleza-salud-cuidado-personal': ['afeitado-y-depilacion', 'higiene-personal', 'salud-bucodental', 'masaje-y-bienestar', 'aparatos-de-cuidado-personal'] },
};

const INDICES = new Map<string, Departamento>();
for (const [departamento, raices] of Object.entries(POR_DEPARTAMENTO)) {
  for (const [raiz, subs] of Object.entries(raices)) for (const s of subs) {
    const id = `${raiz}--${s}`;
    if (!nodoPorId(id)) throw new Error(`Amazon: «${id}» no existe en la taxonomía.`);
    INDICES.set(id, departamento as Departamento);
  }
}

/** Departamento de una subcategoría (o de una familia suya); `undefined` = sin asignar, se busca en todo Amazon.es. */
export const departamentoAmazon = (idArbol: string | null | undefined): Departamento | undefined => (idArbol ? INDICES.get(rutaDe(idArbol)[1]?.id ?? '') : undefined);
