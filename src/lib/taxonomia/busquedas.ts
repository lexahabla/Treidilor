/**
 * ==============================================================================
 * TREIDILOR — BÚSQUEDAS DE DESCUBRIMIENTO para las 7 categorías aprobadas
 * ==============================================================================
 * Cada término está escrito para que el clasificador lo coloque en SU subcategoría (lo comprueba la prueba `descubrimiento-busquedas`):
 * un término ambiguo se descarta en lugar de rellenar una categoría con productos ajenos. `prioridad`: 1 = antes.
 * Archivo PURO.
 * ==============================================================================
 */

export interface EntradaBusqueda {
  sub: string;
  prioridad: 1 | 2 | 3;
  aliexpress: string[];
  ebay: string[];
}

/** Huecos señalados por el propietario (antes en `scripts/cobertura-lib.mjs`, que ahora los toma de aquí). */
export const PLAN_HUECOS: ReadonlyArray<EntradaBusqueda> = Object.freeze([
  // ── Motor y movilidad ──
  { sub: 'motor-movilidad--cascos-y-equipamiento-motorista', prioridad: 1, aliexpress: ['casco moto integral', 'guantes moto', 'intercomunicador moto'], ebay: ['casco moto integral', 'chaqueta moto', 'guantes moto', 'botas de moto'] },
  { sub: 'motor-movilidad--accesorios-y-equipaje-moto', prioridad: 1, aliexpress: ['alforjas moto', 'bolsa de deposito', 'soporte movil moto'], ebay: ['baul moto', 'alforjas moto', 'maletas laterales'] },
  { sub: 'motor-movilidad--navegacion-y-seguridad', prioridad: 1, aliexpress: ['dashcam', 'baliza v16', 'gps moto'], ebay: ['navegador gps', 'baliza v16', 'camara salpicadero'] },
  { sub: 'motor-movilidad--patinetes-electricos', prioridad: 1, aliexpress: ['patinete electrico', 'patinete electrico adulto'], ebay: ['patinete electrico', 'segway ninebot'] },
  { sub: 'motor-movilidad--bicicletas-electricas', prioridad: 2, aliexpress: ['bicicleta electrica', 'bicicleta electrica plegable'], ebay: ['bicicleta electrica', 'e mtb'] },
  { sub: 'motor-movilidad--recambios-y-mantenimiento-moto', prioridad: 2, aliexpress: ['kit de arrastre', 'caballete moto'], ebay: ['bateria moto', 'pastillas de freno moto'] },
  // «moto trail» en eBay ES trae sobre todo motos completas: prioridad mínima y sin términos de AliExpress.
  { sub: 'motor-movilidad--trail-adventure-y-touring', prioridad: 3, aliexpress: [], ebay: ['moto trail'] },
  // ── Deportes y outdoor ──
  { sub: 'deportes-outdoor--ciclismo-y-btt', prioridad: 1, aliexpress: ['luz bicicleta', 'casco bici', 'ciclocomputador', 'candado bicicleta'], ebay: ['casco ciclismo', 'rodillo bicicleta', 'pedales'] },
  { sub: 'deportes-outdoor--camping', prioridad: 1, aliexpress: ['linterna frontal', 'hornillo de gas', 'saco de dormir'], ebay: ['tienda de campana', 'saco de dormir', 'esterilla camping'] },
  { sub: 'deportes-outdoor--trekking', prioridad: 1, aliexpress: ['mochila de hidratacion', 'polainas', 'mochila de montana', 'cortavientos'], ebay: ['mochila trekking', 'chaqueta softshell'] },
  { sub: 'deportes-outdoor--senderismo', prioridad: 2, aliexpress: ['bastones de senderismo', 'botella termica', 'cantimplora', 'mochila de senderismo'], ebay: ['botas de senderismo', 'bastones de senderismo'] },
  { sub: 'deportes-outdoor--montana-y-escalada', prioridad: 2, aliexpress: ['mosqueton', 'arnes de escalada'], ebay: ['pies de gato', 'crampones'] },
  // ── Jardín, bricolaje y herramientas ──
  { sub: 'jardin-bricolaje-herramientas--herramientas-electricas', prioridad: 1, aliexpress: ['taladro atornillador', 'amoladora', 'multiherramienta'], ebay: ['taladro percutor', 'sierra circular', 'lijadora'] },
  { sub: 'jardin-bricolaje-herramientas--herramientas-manuales', prioridad: 1, aliexpress: ['juego de destornilladores', 'medidor laser', 'multimetro'], ebay: ['caja de herramientas', 'juego de llaves', 'nivel laser'] },
  { sub: 'jardin-bricolaje-herramientas--jardineria', prioridad: 1, aliexpress: ['tijeras de podar', 'macetero'], ebay: ['tijeras de podar'] },
  { sub: 'jardin-bricolaje-herramientas--riego', prioridad: 2, aliexpress: ['programador de riego', 'pistola de riego'], ebay: ['manguera', 'riego por goteo'] },
  // ── Belleza, salud y cuidado personal ──
  { sub: 'belleza-salud-cuidado-personal--afeitado-y-depilacion', prioridad: 1, aliexpress: ['recortadora de barba', 'cortapelos', 'depiladora ipl'], ebay: ['afeitadora electrica', 'recortadora de barba'] },
  { sub: 'belleza-salud-cuidado-personal--secadores-y-planchas', prioridad: 1, aliexpress: ['plancha de pelo', 'cepillo secador', 'secador de pelo', 'rizador de pelo'], ebay: ['secador de pelo', 'plancha alisadora'] },
  { sub: 'belleza-salud-cuidado-personal--salud-bucodental', prioridad: 2, aliexpress: ['irrigador dental', 'cepillo de dientes electrico', 'cepillo de dientes sonico'], ebay: ['cepillo de dientes electrico', 'irrigador dental'] },
  { sub: 'belleza-salud-cuidado-personal--masaje-y-bienestar', prioridad: 2, aliexpress: ['pistola de masaje', 'masajeador cervical'], ebay: ['pistola de masaje', 'masajeador de pies'] },
]);

/** Las otras tres raíces, con subcategorías de demanda amplia. */
export const PLAN_BASE: ReadonlyArray<EntradaBusqueda> = Object.freeze([
  // ── Electrónica y tecnología (incluidas consolas y videojuegos) ──
  { sub: 'electronica-tecnologia--audio-y-sonido', prioridad: 1, aliexpress: ['auriculares bluetooth', 'altavoz bluetooth'], ebay: ['auriculares bluetooth'] },
  { sub: 'electronica-tecnologia--relojes-inteligentes', prioridad: 1, aliexpress: ['smartwatch', 'reloj inteligente', 'pulsera de actividad'], ebay: ['smartwatch'] },
  { sub: 'electronica-tecnologia--consolas-y-videojuegos', prioridad: 1, aliexpress: ['consola retro', 'videoconsola portatil'], ebay: ['consola retro'] },
  { sub: 'electronica-tecnologia--gaming-y-accesorios', prioridad: 2, aliexpress: ['mando inalambrico', 'gamepad'], ebay: ['mando inalambrico'] },
  { sub: 'electronica-tecnologia--monitores-y-perifericos', prioridad: 2, aliexpress: ['teclado mecanico', 'raton inalambrico'], ebay: ['teclado mecanico'] },
  { sub: 'electronica-tecnologia--domotica', prioridad: 2, aliexpress: ['enchufe inteligente', 'camara de vigilancia wifi'], ebay: ['enchufe inteligente'] },
  { sub: 'electronica-tecnologia--accesorios-electronicos', prioridad: 3, aliexpress: ['cargador usb c', 'bateria externa', 'funda movil'], ebay: ['cargador usb c'] },
  // ── Electrodomésticos ──
  { sub: 'electrodomesticos--robots-de-limpieza', prioridad: 1, aliexpress: ['robot aspirador'], ebay: ['robot aspirador'] },
  { sub: 'electrodomesticos--freidoras-de-aire', prioridad: 1, aliexpress: ['freidora de aire'], ebay: ['freidora de aire'] },
  { sub: 'electrodomesticos--cafeteras', prioridad: 1, aliexpress: ['cafetera espresso', 'cafetera de capsulas'], ebay: ['cafetera superautomatica'] },
  { sub: 'electrodomesticos--aspiradoras', prioridad: 2, aliexpress: ['aspiradora sin cable', 'aspiradora de mano'], ebay: ['aspiradora escoba'] },
  { sub: 'electrodomesticos--pequenos-electrodomesticos', prioridad: 2, aliexpress: ['batidora de vaso', 'tostadora', 'hervidor de agua', 'envasadora al vacio', 'molinillo de cafe'], ebay: ['batidora de vaso'] },
  { sub: 'electrodomesticos--climatizacion', prioridad: 2, aliexpress: ['calefactor', 'deshumidificador'], ebay: ['radiador de aceite'] },
  // ── Hogar y cocina ──
  { sub: 'hogar-cocina--menaje-y-utensilios', prioridad: 1, aliexpress: ['sarten antiadherente', 'utensilios de cocina'], ebay: ['bateria de cocina'] },
  { sub: 'hogar-cocina--iluminacion', prioridad: 1, aliexpress: ['luz nocturna', 'lampara de techo led'], ebay: ['lampara de techo'] },
  { sub: 'hogar-cocina--organizacion-y-almacenaje', prioridad: 2, aliexpress: ['organizador cocina', 'caja de almacenaje'], ebay: ['cajas organizadoras'] },
  { sub: 'hogar-cocina--bano', prioridad: 2, aliexpress: ['alcachofa de ducha', 'accesorios de bano'], ebay: ['columna de ducha'] },
  { sub: 'hogar-cocina--limpieza-domestica', prioridad: 3, aliexpress: ['fregona', 'mopa'], ebay: ['fregona'] },
]);

/**
 * Subcategorías que no tenían ningún término y por eso nunca se abastecían (07/12/2026).
 * 10/12/2026: términos de eBay para las que no tenían (no se usan hasta que la política active eBay) y ajustes de AliExpress con la
 * última consulta: fuera «horno electrico» (0 resultados), «amasadora» (traía amasadoras industriales) y «esterilla yoga» (4 resultados).
 * Cada término está comprobado con el clasificador (prueba `descubrimiento-busquedas`).
 * Fuera a propósito: frigoríficos, lavadoras y lavavajillas (AliExpress devuelve recambios, no el aparato) y cosmética, cremas e
 * higiene de consumo (producto de aplicación sobre la piel: lo decide el propietario).
 */
export const PLAN_COBERTURA: ReadonlyArray<EntradaBusqueda> = Object.freeze([
  // Nodos añadidos el 07/12 para la lista oficial. Sin términos para «cuidado corporal» (aplicación sobre la piel) ni para
  // «electrodomésticos inteligentes» (es una característica, no un tipo de producto).
  { sub: 'jardin-bricolaje-herramientas--maquinaria-de-jardin', prioridad: 1, aliexpress: ['cortasetos', 'desbrozadora electrica'], ebay: ['cortacesped', 'desbrozadora', 'robot cortacesped', 'motosierra'] },
  { sub: 'deportes-outdoor--deportes-de-equipo', prioridad: 2, aliexpress: ['balon de futbol', 'porteria de futbol', 'balon de baloncesto'], ebay: ['balon de futbol'] },
  { sub: 'hogar-cocina--climatizacion-y-confort', prioridad: 2, aliexpress: ['calientacamas'], ebay: ['calientacamas'] },
  { sub: 'electronica-tecnologia--smartphones-y-telefonos', prioridad: 3, aliexpress: ['smartphone', 'telefono movil libre'], ebay: ['smartphone libre'] },
  { sub: 'electronica-tecnologia--tablets', prioridad: 2, aliexpress: ['tablet', 'tablet android'], ebay: [] },
  { sub: 'electronica-tecnologia--portatiles-y-sobremesa', prioridad: 2, aliexpress: ['mini pc', 'ordenador portatil', 'soporte para portatil'], ebay: [] },
  { sub: 'electronica-tecnologia--componentes', prioridad: 2, aliexpress: ['disco ssd', 'tarjeta microsd'], ebay: [] },
  { sub: 'electronica-tecnologia--televisores', prioridad: 2, aliexpress: ['proyector', 'tv box', 'soporte de pared tv'], ebay: ['smart tv', 'televisor 4k'] },
  { sub: 'electronica-tecnologia--fotografia-y-video', prioridad: 2, aliexpress: ['tripode', 'camara de accion', 'estabilizador gimbal'], ebay: ['camara de accion', 'objetivo camara'] },
  { sub: 'electronica-tecnologia--redes-y-conectividad', prioridad: 2, aliexpress: ['repetidor wifi', 'router wifi'], ebay: ['router wifi 6', 'sistema wifi mesh'] },
  { sub: 'electrodomesticos--robots-de-cocina', prioridad: 3, aliexpress: ['procesador de alimentos', 'robot de cocina multifuncion'], ebay: ['robot de cocina'] },
  { sub: 'electrodomesticos--hornos-y-microondas', prioridad: 3, aliexpress: ['placa de induccion', 'horno de sobremesa', 'microondas'], ebay: ['microondas', 'horno de sobremesa'] },
  { sub: 'hogar-cocina--decoracion', prioridad: 3, aliexpress: ['espejo decorativo', 'reloj de pared', 'cuadro decorativo', 'jarron decorativo'], ebay: ['reloj de pared'] },
  { sub: 'hogar-cocina--textiles', prioridad: 3, aliexpress: ['funda nordica', 'cortinas'], ebay: ['funda nordica', 'juego de sabanas'] },
  { sub: 'hogar-cocina--dormitorio', prioridad: 3, aliexpress: ['almohada', 'almohada viscoelastica', 'protector de colchon'], ebay: ['protector colchon', 'almohada viscoelastica'] },
  { sub: 'hogar-cocina--muebles', prioridad: 3, aliexpress: ['silla de oficina', 'estanteria', 'mesita de noche'], ebay: ['silla de oficina ergonomica'] },
  { sub: 'hogar-cocina--accesorios-del-hogar', prioridad: 3, aliexpress: ['tendedero', 'burletes', 'reloj despertador'], ebay: [] },
  { sub: 'jardin-bricolaje-herramientas--taller-y-maquinaria', prioridad: 2, aliexpress: ['compresor de aire', 'soldadora', 'hidrolimpiadora', 'tornillo de banco'], ebay: ['compresor de aire', 'soldadora inverter'] },
  { sub: 'jardin-bricolaje-herramientas--mantenimiento-y-reparaciones', prioridad: 3, aliexpress: ['cinta aislante', 'pegamento', 'pistola de silicona', 'masilla reparadora', 'cinta americana'], ebay: ['pistola de silicona', 'cinta americana'] },
  { sub: 'jardin-bricolaje-herramientas--pintura-y-construccion', prioridad: 3, aliexpress: ['pistola de pintura', 'rodillo de pintura'], ebay: [] },
  { sub: 'jardin-bricolaje-herramientas--barbacoas', prioridad: 3, aliexpress: ['barbacoa'], ebay: [] },
  { sub: 'jardin-bricolaje-herramientas--piscinas', prioridad: 3, aliexpress: ['limpiafondos'], ebay: [] },
  { sub: 'jardin-bricolaje-herramientas--terrazas-y-exterior', prioridad: 3, aliexpress: ['luz solar', 'tumbona'], ebay: [] },
  { sub: 'deportes-outdoor--fitness-y-gimnasio', prioridad: 1, aliexpress: ['bandas de resistencia', 'mancuernas', 'esterilla de yoga'], ebay: ['mancuernas ajustables', 'banco de pesas'] },
  { sub: 'deportes-outdoor--running', prioridad: 2, aliexpress: ['zapatillas running', 'chaleco running', 'cinturon running', 'zapatillas de trail'], ebay: ['cinturon running'] },
  { sub: 'deportes-outdoor--deportes-acuaticos', prioridad: 2, aliexpress: ['gafas de natacion', 'bolsa estanca', 'tabla de paddle surf'], ebay: ['gafas natacion', 'traje de neopreno'] },
  { sub: 'deportes-outdoor--equipamiento-deportivo', prioridad: 2, aliexpress: ['pala de padel', 'guantes de boxeo'], ebay: ['pala de padel'] },
  { sub: 'deportes-outdoor--aventura-y-supervivencia', prioridad: 3, aliexpress: ['prismaticos', 'brujula'], ebay: ['prismaticos 10x42'] },
  { sub: 'deportes-outdoor--deportes-de-invierno', prioridad: 3, aliexpress: ['gafas de esqui', 'casco de esqui'], ebay: ['casco esqui', 'gafas de esqui'] },
  { sub: 'motor-movilidad--automovil-y-accesorios', prioridad: 1, aliexpress: ['aspirador coche', 'soporte movil coche', 'arrancador de baterias'], ebay: [] },
  { sub: 'motor-movilidad--accesorios-y-mantenimiento', prioridad: 2, aliexpress: ['kit reparacion pinchazos', 'compresor portatil'], ebay: [] },
  { sub: 'motor-movilidad--movilidad-urbana', prioridad: 3, aliexpress: ['hoverboard'], ebay: [] },
  { sub: 'belleza-salud-cuidado-personal--aparatos-de-cuidado-personal', prioridad: 2, aliexpress: ['tensiometro', 'bascula de bano'], ebay: [] },
  // 10/12: las dos subcategorías de administración que seguían sin términos. Motociclismo sólo con productos que el clasificador
  // coloca en ella (fundas, monos y botas van a las otras subcategorías de moto); Cuidado del cabello sin productos de aplicación.
  { sub: 'motor-movilidad--motociclismo', prioridad: 2, aliexpress: ['alarma moto', 'antirrobo moto', 'chaleco airbag moto'], ebay: ['candado disco moto', 'alarma moto'] },
  { sub: 'belleza-salud-cuidado-personal--cuidado-del-cabello', prioridad: 3, aliexpress: ['cepillo para el pelo', 'peine para el pelo', 'pinzas para el pelo'], ebay: ['cepillo para el pelo'] },
  { sub: 'belleza-salud-cuidado-personal--accesorios-de-belleza', prioridad: 3, aliexpress: ['brochas de maquillaje', 'set de manicura'], ebay: ['brochas de maquillaje', 'neceser de maquillaje'] },
]);

/**
 * 27/12/2026: fuera los términos que sólo podían traer accesorios («rueda patinete», «kit bicicleta electrica», «funda tablet»: el propio
 * clasificador ya los manda a revisión) y nuevos términos donde faltan candidatos. Los términos retirados siguen en el estado guardado sin uso.
 */
export const PLAN_BUSQUEDAS: ReadonlyArray<EntradaBusqueda> = Object.freeze([...PLAN_HUECOS, ...PLAN_BASE, ...PLAN_COBERTURA]);

/**
 * Términos de una subcategoría para buscar A MANO en una red. Los de AliExpress son sólo suyos (donde faltan, es porque allí salen recambios u
 * otros productos); las demás redes usan los de eBay y, si no hay, los generales.
 */
export function terminosPara(red: string, subcategoria: string): string[] {
  const suyas = PLAN_BUSQUEDAS.filter((e) => e.sub === subcategoria);
  const de = (k: 'aliexpress' | 'ebay') => [...new Set(suyas.flatMap((e) => e[k]))];
  return red === 'aliexpress' || !de('ebay').length ? de('aliexpress') : de('ebay');
}
