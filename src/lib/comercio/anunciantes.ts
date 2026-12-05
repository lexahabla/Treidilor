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
  /** Comisión MÁXIMA publicada por el programa (no garantizada). */
  comisionMaxima: number;
  envio: string;
  evidencias: Array<{ url: string; dice: string; consultado: string }>;
  /** Categoría declarada por el comercio (prefijo) → raíz aprobada de TREIDILOR. Lo no listado queda sin destino. */
  categorias: Array<{ prefijo: string; raiz: string }>;
}

export const ANUNCIANTES: Anunciante[] = [
  {
    id: '63006',
    nombre: 'La Drogueria de Percon',
    dominio: 'ladrogueria.com',
    mercado: 'ES',
    moneda: 'EUR',
    comisionMaxima: 0.05,
    envio: 'Envía a España peninsular y Portugal; no envía a Baleares, Canarias, Ceuta ni Melilla.',
    evidencias: [
      { url: 'https://ladrogueria.com/content/21-afiliados', dice: 'Programa de afiliados propio: hasta un 5 % de comisión', consultado: '2026-12-05' },
      { url: 'https://ladrogueria.com/content/24-envios-y-entregas', dice: 'Envío a España peninsular y Portugal; excluye islas, Ceuta y Melilla; gratis desde 29 €', consultado: '2026-12-05' },
      { url: 'https://ladrogueria.com/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-05' },
    ],
    categorias: [
      { prefijo: 'Bricolaje', raiz: 'jardin-bricolaje-herramientas' },
      { prefijo: 'Jardín', raiz: 'jardin-bricolaje-herramientas' },
      { prefijo: 'Higiene > Afeitado', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene > Depilación', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene > Cuidado', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Perfumería', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Hogar', raiz: 'hogar-cocina' },
    ],
  },
];

/** Anunciantes que no se usan por decisión comercial. */
export const EXCLUIDOS: Array<{ nombre: string; patron: RegExp; motivo: string; en: string }> = [
  { nombre: 'Revolution Soft', patron: /revolution\s*soft/i, motivo: 'licencias de software con riesgo de reventa no autorizada', en: '2026-12-05' },
];
export const anuncianteExcluido = (nombre: string): boolean => EXCLUIDOS.some((e) => e.patron.test(String(nombre ?? '')));

export const anunciantePorId = (id: string): Anunciante | undefined => ANUNCIANTES.find((a) => a.id === String(id).trim());

export function raizDeCategoria(a: Anunciante, ruta: string): string | null {
  const r = String(ruta ?? '').trim();
  return [...a.categorias].sort((x, y) => y.prefijo.length - x.prefijo.length).find((c) => r === c.prefijo || r.startsWith(`${c.prefijo} >`) || r.startsWith(`${c.prefijo} `))?.raiz ?? null;
}
