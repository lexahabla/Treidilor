/**
 * TREIDILOR — AMAZON CREATORS API · PUERTAS (todo CERRADO por defecto)
 *
 * Conectar la cuenta no debe meter contenido de Amazon en el catálogo. Cada uso tiene su permiso y sólo se abre con TODAS sus variables en
 * «true» (en el entorno del servidor). Abrir uno no abre ningún otro:
 *   consulta_manual        una persona busca desde el panel; el resultado vive en memoria, con su caducidad (contenido.ts)
 *   alta_oculta            crear fichas RETIRADAS del escaparate sólo con lo que se puede conservar (lib/altaOculta.ts)
 *   sincronizacion_masiva  sincronización general y build-catalog, que guardan lo recibido en la caché de afiliados
 *   acumulacion            conservar contenido de Amazon (Licencia §2(e)): aprobación escrita
 *   descubrimiento         búsquedas automáticas: rondas de abastecimiento y ciclo comercial (`comercio/motor.ts`)
 *   imagenes               enseñar en la tienda la foto oficial, por su enlace y sin guardarla (imagenes.ts)
 *   actualizacion · publicacion   reservados: ninguna función los usa todavía
 * Con el descubrimiento cerrado el ciclo no llama a Amazon; además, no guarda nada mientras `puertaCatalogo` esté cerrada.
 * La comprobación de conexión del panel (`comprobacion.ts`) no depende de ningún permiso.
 */
const CATALOGO = 'AMAZON_CREATORS_CATALOGO';
const APROBACION = 'AMAZON_CREATORS_APROBACION_ESCRITA';
const FALTA_CATALOGO = 'la importación desde la Creators API está desactivada';
const FALTA_APROBACION = 'falta la aprobación escrita de Amazon para acumular su contenido';

const PERMISOS = {
  consulta_manual: [['AMAZON_CREATORS_CONSULTA_MANUAL', 'la consulta manual desde el panel está desactivada']],
  alta_oculta: [['AMAZON_CREATORS_ALTA_OCULTA', 'el alta de fichas ocultas está desactivada']],
  sincronizacion_masiva: [[CATALOGO, FALTA_CATALOGO], [APROBACION, FALTA_APROBACION]],
  acumulacion: [[APROBACION, FALTA_APROBACION]],
  descubrimiento: [['AMAZON_CREATORS_DESCUBRIMIENTO', 'el descubrimiento automático está desactivado'], [CATALOGO, FALTA_CATALOGO], [APROBACION, FALTA_APROBACION]],
  imagenes: [['AMAZON_CREATORS_IMAGENES', 'las fotos oficiales en la tienda están desactivadas']],
  actualizacion: [['AMAZON_CREATORS_ACTUALIZACION', 'la actualización automática está desactivada'], [APROBACION, FALTA_APROBACION]],
  publicacion: [['AMAZON_CREATORS_PUBLICACION', 'la publicación está desactivada'], [APROBACION, FALTA_APROBACION]],
} as const satisfies Record<string, ReadonlyArray<readonly [variable: string, motivo: string]>>;

export type PermisoAmazon = keyof typeof PERMISOS;
export interface Puerta { abierta: boolean; motivos: string[]; /** Variables que faltan por poner en «true» (nombres, nunca valores). */ variables: string[] }

export function puertaAmazon(permiso: PermisoAmazon, env: NodeJS.ProcessEnv = process.env): Puerta {
  const faltan = PERMISOS[permiso].filter(([variable]) => String(env[variable] ?? '').trim() !== 'true');
  return { abierta: faltan.length === 0, motivos: faltan.map(([, motivo]) => motivo), variables: faltan.map(([variable]) => variable) };
}

/** Guardar contenido de Amazon en el catálogo de afiliados. */
export const puertaCatalogo = (env: NodeJS.ProcessEnv = process.env): Puerta => puertaAmazon('sincronizacion_masiva', env);

export const permisosAmazon = (env: NodeJS.ProcessEnv = process.env): Record<PermisoAmazon, Puerta> =>
  Object.fromEntries((Object.keys(PERMISOS) as PermisoAmazon[]).map((p) => [p, puertaAmazon(p, env)])) as Record<PermisoAmazon, Puerta>;
