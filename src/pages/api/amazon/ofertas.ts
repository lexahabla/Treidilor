/**
 * GET /api/amazon/ofertas?asins=A  (máx. 10) → { ofertas: { ASIN: { precio?, moneda?, condicion?, disponibilidad?, vendedor?, enlace, consultadoEn, caducaEn } } }
 * Oferta destacada oficial, de paso, para las fichas PUBLICADAS de Amazon. Con el permiso cerrado (por defecto) responde 404. Sin caché en ningún punto.
 */
import type { APIRoute } from 'astro';
import { esAmazonRestringido } from '../../../lib/amazonCumplimiento';
import { getCatalogProducts } from '../../../lib/catalog';
import { asinDe } from '../../../lib/imagenesAmazon';
import { ofertasOficiales } from '../../../lib/networks/amazon/ofertas';
import { puertaAmazon } from '../../../lib/networks/amazon/puertas';

export const prerender = false;
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export const GET: APIRoute = async ({ url }) => {
  if (!puertaAmazon('ofertas').abierta) return new Response('{}', { status: 404, headers });
  const pedidos = new Set((url.searchParams.get('asins') ?? '').split(',').map((a) => a.trim().toUpperCase()));
  // Sólo productos publicados: nadie puede gastar el cupo preguntando por ASIN ajenos.
  const asins = getCatalogProducts().filter(esAmazonRestringido).map(asinDe).filter((a): a is string => Boolean(a) && pedidos.has(a!));
  return new Response(JSON.stringify({ ofertas: await ofertasOficiales(asins) }), { status: 200, headers });
};
