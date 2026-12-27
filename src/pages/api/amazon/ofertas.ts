/**
 * GET /api/amazon/ofertas?asins=A  (máx. 10) → { ofertas: { ASIN: { precio?, moneda?, condicion?, disponibilidad?, vendedor?, enlace, consultadoEn, caducaEn } } }
 * Oferta destacada oficial, de paso, para las fichas PUBLICADAS de Amazon. Con el permiso cerrado (por defecto) responde 404. Sin caché en ningún punto.
 */
import type { APIRoute } from 'astro';
import { esAmazonRestringido } from '../../../lib/amazonCumplimiento';
import { getCatalogProducts } from '../../../lib/catalog';
import { esMovil } from '../../../lib/dispositivo';
import { asinDe } from '../../../lib/imagenesAmazon';
import { ofertasOficiales } from '../../../lib/networks/amazon/ofertas';
import { puertaAmazon, usaApi } from '../../../lib/networks/amazon/puertas';

export const prerender = false;
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export const GET: APIRoute = async ({ request, url }) => {
  if (!puertaAmazon('ofertas').abierta) return new Response('{}', { status: 404, headers });
  // Licencia §2(d): en teléfonos y tabletas, sólo con la aprobación escrita de Amazon. Allí se queda lo propio, sin llamar a la API.
  if (esMovil(request) && !puertaAmazon('movil').abierta) return new Response(JSON.stringify({ ofertas: {} }), { status: 200, headers });
  const pedidos = new Set((url.searchParams.get('asins') ?? '').split(',').map((a) => a.trim().toUpperCase()));
  // Sólo productos publicados: nadie puede gastar el cupo preguntando por ASIN ajenos.
  const asins = getCatalogProducts().filter((p) => esAmazonRestringido(p) && usaApi(p)).map(asinDe).filter((a): a is string => Boolean(a) && pedidos.has(a!));
  return new Response(JSON.stringify({ ofertas: await ofertasOficiales(asins) }), { status: 200, headers });
};
