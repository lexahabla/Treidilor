/**
 * POST /api/admin/catalog/alta-oculta  { network, externalIds, categoryId, subcategoryId?, simular? }
 * Añade (o, con el permiso cerrado, sólo simula) fichas ocultas a partir de resultados temporales. Ver `lib/altaOculta.ts`. Después pide toda la
 * información oficial de las añadidas, para revisarlas; si no llega, el alta vale igual (`completado`).
 *
 * GET ?id=…  Información oficial vigente de una ficha nacida del alta oculta y qué le falta, para el editor. Ver `lib/editorAmazon.ts`.
 */
import type { APIRoute } from 'astro';
import { requireAdminAuth } from '../../../../lib/adminAuth';
import { altaOculta, type PeticionAlta } from '../../../../lib/altaOculta';
import { completarOficial, paraEditor } from '../../../../lib/editorAmazon';

export const prerender = false;

const responder = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  const noAutorizado = requireAdminAuth(request);
  if (noAutorizado) return noAutorizado;
  const b = (await request.json().catch(() => ({}))) as Partial<PeticionAlta>;
  try {
    const alta = altaOculta({
      network: String(b.network ?? ''), externalIds: Array.isArray(b.externalIds) ? b.externalIds.map(String) : [],
      categoryId: String(b.categoryId ?? ''), subcategoryId: b.subcategoryId ? String(b.subcategoryId) : undefined, simular: b.simular === true,
    });
    return responder({ success: true, ...alta, ...(!alta.simulado && alta.fichas.length ? { completado: await completarOficial(alta.fichas.map((f) => f.externalId)) } : {}) });
  } catch (error) {
    return responder({ success: false, message: error instanceof Error ? error.message : 'No se pudo añadir.' }, 400);
  }
};

export const GET: APIRoute = async ({ request, url }) => {
  const noAutorizado = requireAdminAuth(request);
  if (noAutorizado) return noAutorizado;
  return responder({ success: true, amazon: await paraEditor(url.searchParams.get('id') ?? '') });
};
