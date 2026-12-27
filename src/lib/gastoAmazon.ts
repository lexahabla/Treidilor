/**
 * TREIDILOR — GASTO EN SERVICIOS DE PAGO PARA AMAZON (ScraperAPI y Apify)
 *
 * Amazon ya se consulta por su API oficial, sin coste. Las rutas antiguas siguen funcionando, pero ninguna gasta créditos sin que quien la
 * llama diga expresamente que lo sabe: sin la cabecera `x-confirmar-gasto: si` responden 409 ANTES de contactar con el proveedor.
 * La actualización de precios no pasa por aquí: la rama de estabilización (c346f75) saca Amazon de ella. Temu no tiene API oficial y no pasa por aquí.
 */
export const CABECERA_GASTO = 'x-confirmar-gasto';

export function faltaConfirmarGasto(request: Request, proveedor: string): Response | null {
  if (request.headers.get(CABECERA_GASTO) === 'si') return null;
  const message = `Esta acción gasta créditos de ${proveedor}. Para Amazon usa el Catálogo de afiliados (API oficial, sin coste) o confirma el gasto expresamente.`;
  return new Response(JSON.stringify({ success: false, code: 'gasto_sin_confirmar', message, error: message }), { status: 409, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
