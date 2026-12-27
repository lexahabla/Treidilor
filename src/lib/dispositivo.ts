/**
 * TREIDILOR — ¿TELÉFONO O TABLETA? Decide si se puede entregar contenido de producto de Amazon (Licencia §2(d)). Ante la duda, sí: no se entrega.
 * Un iPad se presenta como un Mac: el navegador lo delata con `tactil=1` (`scripts/amazonOficial.ts`).
 */
const MOVIL = /mobi|android|iphone|ipad|ipod|tablet|silk|kindle|webos|blackberry|opera mini|windows phone/i;

export function esMovil(request: Pick<Request, 'headers' | 'url'>): boolean {
  if (request.headers.get('sec-ch-ua-mobile') === '?1') return true;
  if (new URL(request.url).searchParams.get('tactil') === '1') return true;
  const ua = request.headers.get('user-agent') ?? '';
  return !ua || MOVIL.test(ua);
}
