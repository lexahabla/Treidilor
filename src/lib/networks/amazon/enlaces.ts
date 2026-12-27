/**
 * TREIDILOR — AMAZON CREATORS API · ENLACE OFICIAL DE SALIDA (permiso `enlaces`, cerrado por defecto)
 *
 * Amazon atribuye la venta a la API por los parámetros de `detailPageURL` y avisa de que cualquier cambio pierde esa atribución. Por eso se
 * usa EXACTAMENTE como llega, vive en memoria 24 h como máximo y se renueva con otra llamada. La ficha guarda siempre un enlace propio
 * permanente (`/dp/ASIN?tag=…`): sin permiso, sin cupo o si Amazon tarda, se sale por él. Nunca se espera más de `ESPERA_MS`.
 */
import { getAmazonAssociateTag } from '../../../utils/amazon';
import { dePaso } from './depaso';

const ESPERA_MS = 1_500;

export async function enlaceOficial(asin: string, espera = ESPERA_MS): Promise<string | undefined> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<undefined>((r) => { reloj = setTimeout(() => r(undefined), espera); });
  try {
    const enlace = (await Promise.race([dePaso('enlaces', [asin]), tope]))?.[asin]?.item.enlace;
    return enlace && new URL(enlace).searchParams.get('tag') === getAmazonAssociateTag() ? enlace : undefined; // la etiqueta de otro no se usa
  } catch { return undefined; } finally { clearTimeout(reloj); }
}
