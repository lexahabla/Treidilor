/**
 * ==============================================================================
 * TREIDILOR — ESTRUCTURA COMERCIAL PEDIDA POR EL PROPIETARIO (07/12/2026) → ÁRBOL EXISTENTE
 * ==============================================================================
 * NO es un segundo árbol: cada nombre de la lista del propietario apunta a nodos que YA existen en `arbol.ts`, que sigue siendo la
 * única fuente de identificadores, URLs y clasificación. Sirve para que el panel hable con sus nombres y para ver qué queda sin nodo.
 * Un nodo de nivel 2 aparece como mucho en un nombre. Archivo PURO.
 * ==============================================================================
 */

export interface GrupoPedido {
  raiz: string;
  nombre: string;
  /** Ids de nivel 2 del árbol. Vacío = no tiene nodo propio: la explicación va en `nota`. */
  nodos: string[];
  nota?: string;
}

const g = (raiz: string, nombre: string, slugs: string[], nota?: string): GrupoPedido => ({ raiz, nombre, nodos: slugs.map((s) => `${raiz}--${s}`), ...(nota ? { nota } : {}) });
const E = 'electronica-tecnologia', A = 'electrodomesticos', H = 'hogar-cocina', J = 'jardin-bricolaje-herramientas', D = 'deportes-outdoor', M = 'motor-movilidad', B = 'belleza-salud-cuidado-personal';

export const ESTRUCTURA_PEDIDA: ReadonlyArray<GrupoPedido> = Object.freeze([
  g(E, 'Informática y ordenadores', ['portatiles-y-sobremesa', 'componentes']),
  g(E, 'Móviles y telefonía', ['smartphones-y-telefonos', 'tablets', 'relojes-inteligentes']),
  g(E, 'Televisores y proyectores', ['televisores']),
  g(E, 'Audio y sonido', ['audio-y-sonido']),
  g(E, 'Videojuegos y consolas', ['consolas-y-videojuegos', 'gaming-y-accesorios']),
  g(E, 'Fotografía y vídeo', ['fotografia-y-video']),
  g(E, 'Redes y conectividad', ['redes-y-conectividad']),
  g(E, 'Periféricos y accesorios', ['monitores-y-perifericos', 'accesorios-electronicos']),
  g(E, 'Hogar inteligente y domótica', ['domotica']),

  g(A, 'Grandes electrodomésticos', ['frigorificos-y-congeladores', 'lavavajillas', 'hornos-y-microondas']),
  g(A, 'Pequeños electrodomésticos de cocina', ['freidoras-de-aire', 'robots-de-cocina', 'pequenos-electrodomesticos']),
  g(A, 'Cafeteras y bebidas', ['cafeteras']),
  g(A, 'Aspiración y limpieza', ['aspiradoras', 'robots-de-limpieza']),
  g(A, 'Climatización', ['climatizacion']),
  g(A, 'Cuidado de ropa', ['lavadoras-y-secadoras']),
  g(A, 'Electrodomésticos inteligentes', [], 'Es una característica (conectado o no), no un tipo de producto: no se crea para no repetir fichas.'),

  g(H, 'Cocina y menaje', ['menaje-y-utensilios']),
  g(H, 'Organización y almacenamiento', ['organizacion-y-almacenaje']),
  g(H, 'Limpieza del hogar', ['limpieza-domestica']),
  g(H, 'Decoración e iluminación', ['decoracion', 'iluminacion']),
  g(H, 'Muebles y accesorios', ['muebles', 'accesorios-del-hogar']),
  g(H, 'Baño y lavandería', ['bano', 'textiles', 'dormitorio']),
  g(H, 'Climatización y confort', [], 'Ya existe en Electrodomésticos › Climatización: no se duplica.'),

  g(J, 'Herramientas eléctricas', ['herramientas-electricas']),
  g(J, 'Herramientas manuales', ['herramientas-manuales']),
  g(J, 'Jardinería', ['jardineria', 'terrazas-y-exterior', 'barbacoas']),
  g(J, 'Riego y piscinas', ['riego', 'piscinas']),
  g(J, 'Maquinaria de jardín', [], 'Cortacésped, desbrozadora y motosierra ya se clasifican en Jardinería.'),
  g(J, 'Ferretería y accesorios', ['mantenimiento-y-reparaciones', 'pintura-y-construccion']),
  g(J, 'Taller y bricolaje', ['taller-y-maquinaria']),

  g(D, 'Fitness y musculación', ['fitness-y-gimnasio']),
  g(D, 'Running y atletismo', ['running']),
  g(D, 'Ciclismo', ['ciclismo-y-btt']),
  g(D, 'Senderismo y trekking', ['senderismo', 'trekking', 'montana-y-escalada']),
  g(D, 'Camping y aventura', ['camping', 'aventura-y-supervivencia']),
  g(D, 'Deportes acuáticos', ['deportes-acuaticos']),
  g(D, 'Deportes de equipo', ['equipamiento-deportivo']),
  g(D, 'Accesorios deportivos', ['deportes-de-invierno'], 'Balones y material general se clasifican en Equipamiento deportivo (ver «Deportes de equipo»).'),

  g(M, 'Accesorios para motocicletas', ['motociclismo', 'accesorios-y-equipaje-moto', 'recambios-y-mantenimiento-moto', 'trail-adventure-y-touring']),
  g(M, 'Equipamiento para motoristas', ['cascos-y-equipamiento-motorista']),
  g(M, 'Accesorios para automóviles', ['automovil-y-accesorios']),
  g(M, 'Electrónica para vehículos', ['navegacion-y-seguridad']),
  g(M, 'Mantenimiento y herramientas', ['accesorios-y-mantenimiento']),
  g(M, 'Movilidad eléctrica', ['patinetes-electricos', 'movilidad-urbana']),
  g(M, 'Bicicletas y accesorios', ['bicicletas-electricas'], 'La bicicleta sin motor está en Deportes › Ciclismo y BTT.'),

  g(B, 'Cuidado facial', ['cuidado-facial-y-corporal'], 'Facial y corporal comparten nodo.'),
  g(B, 'Cuidado corporal', [], 'Comparte nodo con «Cuidado facial».'),
  g(B, 'Cuidado capilar', ['cuidado-del-cabello', 'secadores-y-planchas']),
  g(B, 'Afeitado y depilación', ['afeitado-y-depilacion']),
  g(B, 'Higiene personal', ['higiene-personal']),
  g(B, 'Aparatos de belleza', ['aparatos-de-cuidado-personal', 'accesorios-de-belleza', 'cosmetica']),
  g(B, 'Masaje y bienestar', ['masaje-y-bienestar']),
  g(B, 'Cuidado dental', ['salud-bucodental']),
]);

const POR_NODO = new Map(ESTRUCTURA_PEDIDA.flatMap((x) => x.nodos.map((n) => [n, x.nombre] as const)));
/** Nombre de la lista del propietario al que pertenece un nodo (o null si el árbol lo tiene y la lista no lo nombra). */
export const nombrePedidoDe = (nodoId: string): string | null => POR_NODO.get(nodoId) ?? null;
