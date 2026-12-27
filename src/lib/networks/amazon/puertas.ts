/**
 * TREIDILOR — AMAZON CREATORS API · PUERTAS (todo CERRADO por defecto)
 *
 * Cada uso tiene su permiso y sólo se abre con TODAS sus variables en «true» (en el entorno del servidor). Abrir uno no abre ningún otro.
 * Dos clases de variables, que no se mezclan:
 *   · INTERRUPTORES nuestros: decidimos cuándo se usa algo que las condiciones de Amazon ya permiten.
 *   · APROBACIONES de Amazon: hacen falta sólo donde la Licencia pide «previa aprobación expresa y por escrito». No son un interruptor general.
 *       AMAZON_CREATORS_APROBACION_ESCRITA  §2(e): acceder a la API para acumular, analizar, extraer o readaptar contenido
 *       AMAZON_CREATORS_APROBACION_MOVIL    §2(d): enseñar contenido de producto en páginas previstas para el móvil
 *
 *   consulta_manual        una persona busca desde el panel; el resultado vive en memoria, con su caducidad (contenido.ts)
 *   alta_oculta            crear fichas RETIRADAS del escaparate sólo con el ASIN, enlace propio y categoría (lib/altaOculta.ts)
 *   publicacion            que una persona publique una ficha creada como oculta, con contenido propio (lib/publicacionAmazon.ts)
 *   actualizacion          comprobar cada cierto tiempo que los ASIN publicados siguen existiendo (vigilancia.ts)
 *   enlaces                salir a Amazon por el enlace oficial de la API, sin modificar y renovado antes de 24 h (enlaces.ts)
 *   imagenes               enseñar en la ficha la foto oficial, por su enlace y sin guardarla (imagenes.ts)
 *   imagenes_listados      lo mismo en las tarjetas; allí la foto enlaza sólo a Amazon (Licencia §2(c)iii)
 *   ofertas                enseñar en la ficha el precio y la disponibilidad oficiales, como mucho 1 h y sin guardarlos (ofertas.ts)
 *   heredadas              aplicar enlace, foto, precio y retirada por ausencia TAMBIÉN a las fichas de Amazon que no nacieron del alta oculta
 *   movil                  entregar fotos y precios oficiales también a teléfonos y tabletas
 *   sincronizacion_masiva  sincronización general sin búsqueda; ni con permiso se escribe en disco
 *   descubrimiento         búsquedas automáticas del ciclo nocturno (descubrimiento.ts); sólo conserva ASIN
 * La comprobación de conexión del panel (`comprobacion.ts`) no depende de ningún permiso.
 */
const APROBACION = ['AMAZON_CREATORS_APROBACION_ESCRITA', 'falta la aprobación escrita de Amazon para acumular su contenido (Licencia §2(e))'] as const;
const IMAGENES = ['AMAZON_CREATORS_IMAGENES', 'las fotos oficiales en la tienda están desactivadas'] as const;

const PERMISOS = {
  consulta_manual: [['AMAZON_CREATORS_CONSULTA_MANUAL', 'la consulta manual desde el panel está desactivada']],
  alta_oculta: [['AMAZON_CREATORS_ALTA_OCULTA', 'el alta de fichas ocultas está desactivada']],
  publicacion: [['AMAZON_CREATORS_PUBLICACION', 'la publicación está desactivada']],
  actualizacion: [['AMAZON_CREATORS_ACTUALIZACION', 'la actualización automática está desactivada']],
  enlaces: [['AMAZON_CREATORS_ENLACES', 'la salida por el enlace oficial está desactivada']],
  imagenes: [IMAGENES],
  imagenes_listados: [IMAGENES, ['AMAZON_CREATORS_IMAGENES_LISTADOS', 'las fotos oficiales en los listados están desactivadas']],
  ofertas: [['AMAZON_CREATORS_OFERTAS', 'los precios oficiales en la tienda están desactivados']],
  heredadas: [['AMAZON_CREATORS_HEREDADAS', 'las fichas de Amazon anteriores no usan la API']],
  movil: [['AMAZON_CREATORS_APROBACION_MOVIL', 'falta la aprobación escrita de Amazon para páginas de móvil (Licencia §2(d))']],
  sincronizacion_masiva: [['AMAZON_CREATORS_CATALOGO', 'la sincronización general está desactivada'], APROBACION],
  descubrimiento: [['AMAZON_CREATORS_DESCUBRIMIENTO', 'el descubrimiento automático está desactivado'], APROBACION],
} as const satisfies Record<string, ReadonlyArray<readonly [variable: string, motivo: string]>>;

export type PermisoAmazon = keyof typeof PERMISOS;
export interface Puerta { abierta: boolean; motivos: string[]; /** Variables que faltan por poner en «true» (nombres, nunca valores). */ variables: string[] }

export function puertaAmazon(permiso: PermisoAmazon, env: NodeJS.ProcessEnv = process.env): Puerta {
  const faltan = PERMISOS[permiso].filter(([variable]) => String(env[variable] ?? '').trim() !== 'true');
  return { abierta: faltan.length === 0, motivos: faltan.map(([, motivo]) => motivo), variables: faltan.map(([variable]) => variable) };
}

export const permisosAmazon = (env: NodeJS.ProcessEnv = process.env): Record<PermisoAmazon, Puerta> =>
  Object.fromEntries((Object.keys(PERMISOS) as PermisoAmazon[]).map((p) => [p, puertaAmazon(p, env)])) as Record<PermisoAmazon, Puerta>;

/** ¿Usa esta ficha la API en la tienda? Las nacidas del alta oculta, sí; las anteriores, sólo con su permiso. */
export const usaApi = (ficha: unknown): boolean => (ficha as { altaOculta?: unknown } | null)?.altaOculta === true || puertaAmazon('heredadas').abierta;
