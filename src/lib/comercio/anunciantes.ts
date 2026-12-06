/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · ANUNCIANTES VERIFICABLES
 * ==============================================================================
 * Un anunciante sólo entra aquí con EVIDENCIA pública: programa de afiliados,
 * condiciones de envío y fichas con datos estructurados (precio, existencias,
 * GTIN). Sin esa declaración, sus productos nunca se publican solos.
 * Para añadir otro: comprobar las tres cosas y anotar las URL y la fecha.
 * ==============================================================================
 */
export interface Anunciante {
  id: string;
  nombre: string;
  /** Único dominio en el que se revalidan las fichas. */
  dominio: string;
  mercado: 'ES';
  moneda: 'EUR';
  /** Comisión ESTÁNDAR del programa (la que se aplica a cualquier venta); es la única que puntúa. */
  comisionEstandar: number;
  /** Techo publicado (promociones, escalones por volumen): sólo informativo, nunca puntúa. */
  comisionMaxima?: number;
  /** Feed del anunciante en Awin. */
  feedId: string;
  /** true = la política de envíos del comercio declara el envío al mercado (para fichas sin ese dato estructurado). */
  envioDeclarado?: boolean;
  /** Parámetros de consulta al revalidar (mercado del comprador). */
  parametrosFicha?: string;
  envio: string;
  evidencias: Array<{ url: string; dice: string; consultado: string }>;
  /** Categoría declarada por el comercio (prefijo) → raíz aprobada de TREIDILOR. Lo no listado queda sin destino. */
  categorias: Array<{ prefijo: string; raiz: string; tipo?: string }>;
}

export const ANUNCIANTES: Anunciante[] = [
  {
    id: '63006',
    nombre: 'La Drogueria de Percon',
    dominio: 'ladrogueria.com',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.05,
    feedId: '115855',
    envio: 'Envía a España peninsular y Portugal; no envía a Baleares, Canarias, Ceuta ni Melilla.',
    evidencias: [
      { url: 'https://ladrogueria.com/content/21-afiliados', dice: 'Programa de afiliados propio: hasta un 5 % de comisión', consultado: '2026-12-05' },
      { url: 'https://ladrogueria.com/content/24-envios-y-entregas', dice: 'Envío a España peninsular y Portugal; excluye islas, Ceuta y Melilla; gratis desde 29 €', consultado: '2026-12-05' },
      { url: 'https://ladrogueria.com/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-05' },
      { url: 'https://ui.awin.com/merchant-profile/63006', dice: 'Perfil oficial en Awin: comisión del 5 %, cookie de 30 días', consultado: '2026-12-05' },
      { url: 'https://help.awin.com/developers/docs/faqs-for-publishers', dice: '«Soft membership»: las ventas hechas a través del feed de un anunciante no unido se abonan', consultado: '2026-12-05' },
    ],
    categorias: [
      { prefijo: 'Bricolaje', raiz: 'jardin-bricolaje-herramientas' },
      { prefijo: 'Jardín', raiz: 'jardin-bricolaje-herramientas' },
      { prefijo: 'Higiene > Afeitado', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene > Depilación', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene > Cuidado', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Perfumería', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Perfumes', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Cabello', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Cosmética', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Hogar', raiz: 'hogar-cocina' },
    ],
  },
  {
    id: '131533',
    nombre: 'Mibro',
    dominio: 'mibrofit.com',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.12,
    feedId: '118730',
    envioDeclarado: true,
    parametrosFicha: 'country=ES',
    envio: 'Envía a todos los países de la Unión Europea, incluida España.',
    evidencias: [
      { url: 'https://ui.awin.com/merchant-profile/131533', dice: 'Perfil oficial en Awin: comisión del 12 %, cookie de 30 días', consultado: '2026-12-05' },
      { url: 'https://www.mibrofit.com/pages/shipping-delivery', dice: 'Política de envíos de la UE: todos los países miembros; España en la tabla de plazos', consultado: '2026-12-05' },
      { url: 'https://www.mibrofit.com/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-05' },
      { url: 'https://help.awin.com/developers/docs/faqs-for-publishers', dice: '«Soft membership»: las ventas hechas a través del feed de un anunciante no unido se abonan', consultado: '2026-12-05' },
    ],
    // «Kids Watch Phone» queda sin destino a propósito: los productos infantiles están excluidos.
    categorias: [
      { prefijo: 'Smart Watch', raiz: 'electronica-tecnologia', tipo: 'Relojes inteligentes' },
      { prefijo: 'Earphones', raiz: 'electronica-tecnologia', tipo: 'Auriculares' },
      { prefijo: 'watch strap', raiz: 'electronica-tecnologia', tipo: 'Correas para reloj' },
      { prefijo: 'Charging Cable', raiz: 'electronica-tecnologia', tipo: 'Cables de carga' },
    ],
  },
];

/** Anunciantes que no se usan por decisión comercial. */
export const EXCLUIDOS: Array<{ nombre: string; patron: RegExp; motivo: string; en: string }> = [
  { nombre: 'Revolution Soft', patron: /revolution\s*soft/i, motivo: 'licencias de software con riesgo de reventa no autorizada', en: '2026-12-05' },
];
export const anuncianteExcluido = (nombre: string): boolean => EXCLUIDOS.some((e) => e.patron.test(String(nombre ?? '')));

export const anunciantePorId = (id: string): Anunciante | undefined => ANUNCIANTES.find((a) => a.id === String(id).trim());

export function categoriaDeclarada(a: Anunciante, ruta: string): { raiz: string; tipo?: string } | null {
  const r = String(ruta ?? '').trim();
  return [...a.categorias].sort((x, y) => y.prefijo.length - x.prefijo.length).find((c) => r === c.prefijo || r.startsWith(`${c.prefijo} >`) || r.startsWith(`${c.prefijo} `)) ?? null;
}
export const raizDeCategoria = (a: Anunciante, ruta: string): string | null => categoriaDeclarada(a, ruta)?.raiz ?? null;
