/**
 * POST /api/admin/catalog/alta-oculta  { network, externalIds, categoryId, subcategoryId?, simular? }
 * Prepara (o, con el permiso cerrado, sólo simula) fichas ocultas a partir de resultados temporales. Ver `lib/altaOculta.ts`.
 */
import type { APIRoute } from 'astro';
import { requireAdminAuth } from '../../../../lib/adminAuth';
import { altaOculta, type PeticionAlta } from '../../../../lib/altaOculta';

export const prerender = false;

const responder = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  const noAutorizado = requireAdminAuth(request);
  if (noAutorizado) return noAutorizado;
  const b = (await request.json().catch(() => ({}))) as Partial<PeticionAlta>;
  try {
    return responder({
      success: true,
      ...altaOculta({
        network: String(b.network ?? ''), externalIds: Array.isArray(b.externalIds) ? b.externalIds.map(String) : [],
        categoryId: String(b.categoryId ?? ''), subcategoryId: b.subcategoryId ? String(b.subcategoryId) : undefined, simular: b.simular === true,
      }),
    });
  } catch (error) {
    return responder({ success: false, message: error instanceof Error ? error.message : 'No se pudo preparar el alta.' }, 400);
  }
};
