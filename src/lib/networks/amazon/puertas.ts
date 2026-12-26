/**
 * TREIDILOR — AMAZON CREATORS API · PUERTAS (todo CERRADO por defecto)
 *
 * Conectar la cuenta no debe meter contenido de Amazon en el catálogo. La sincronización general y `build-catalog` recorren TODAS las redes
 * conectadas, así que el conector devuelve una lista vacía mientras esta puerta esté cerrada. Se abre sólo con las dos variables en «true»:
 *   AMAZON_CREATORS_CATALOGO              decisión del propietario
 *   AMAZON_CREATORS_APROBACION_ESCRITA    Amazon ha aprobado por escrito acumular su contenido (Licencia §2(e))
 */
const abierta = (v: unknown): boolean => String(v ?? '').trim() === 'true';

export function puertaCatalogo(env: NodeJS.ProcessEnv = process.env): { abierta: boolean; motivos: string[] } {
  const motivos: string[] = [];
  if (!abierta(env.AMAZON_CREATORS_CATALOGO)) motivos.push('la importación desde la Creators API está desactivada');
  if (!abierta(env.AMAZON_CREATORS_APROBACION_ESCRITA)) motivos.push('falta la aprobación escrita de Amazon para acumular su contenido');
  return { abierta: motivos.length === 0, motivos };
}
