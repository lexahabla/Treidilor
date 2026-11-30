/**
 * ==============================================================================
 * TREIDILOR — ESPECIFICACIONES IMPORTADAS COMO TEXTO (clave → texto)
 * ==============================================================================
 * El esquema del catálogo exige `specs: Record<string, string>` (src/content.config.ts) y `getCatalogProducts` DESCARTA la ficha
 * entera si una sola especificación no es texto. El 07/11/2026 cinco portátiles de Amazon quedaron fuera de la web porque el JSON
 * crudo de Amazon (`product_information`) trae `best_sellers_rank` como LISTA y `customer_reviews` como OBJETO, y el importador
 * (`amazonImport.ts`) los copiaba tal cual.
 *
 * Esta función se aplica en el ORIGEN (importación) y en la reparación de los registros ya guardados. No debilita la validación:
 *  · texto y números se conservan EXACTAMENTE (los números como texto);
 *  · las claves que son RUIDO de la página de Amazon —clasificación de más vendidos y opiniones de clientes— se retiran, con la misma
 *    política que el adaptador de Apify (`apifyAmazon.ts`, NOISE_KEYS): no son especificaciones y su información útil ya vive en
 *    `rating` / `reviewsCount`;
 *  · una lista de textos o números se une con «; » (sin traducir ni reinterpretar nada);
 *  · cualquier otro valor (objeto, lista con objetos, vacío) se RETIRA y se informa del motivo. Nunca se inventa un valor.
 * PURA.
 * ==============================================================================
 */
export interface SpecsNormalizados {
  specs: Record<string, string>;
  /** Claves retiradas y por qué (para informes y pruebas; no se guarda en la ficha). */
  retiradas: Array<{ clave: string; motivo: 'ruido_de_pagina' | 'valor_no_textual' | 'vacio' }>;
  /** Claves cuyo valor se convirtió (lista unida). */
  convertidas: string[];
}

/** Claves de RUIDO de la página de Amazon (snake_case o con espacios, en inglés o español). */
const RUIDO = /^(best[ _]?sellers?[ _]?rank|customer[ _]?reviews?|clasificaci[oó]n en los m[aá]s vendidos|opiniones de (los )?clientes|valoraci[oó]n media de los clientes)$/i;
const escalar = (v: unknown): v is string | number => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));

/** Sin límite de claves por defecto: el importador original no tenía tope y recortar perdería especificaciones válidas (hay fichas con 180). */
export function normalizarSpecs(raw: unknown, { max = Infinity }: { max?: number } = {}): SpecsNormalizados {
  const specs: Record<string, string> = {}; const retiradas: SpecsNormalizados['retiradas'] = []; const convertidas: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { specs, retiradas, convertidas };
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const clave = String(k).trim(); if (!clave) continue;
    if (typeof v === 'string') { specs[clave] = v; }
    else if (typeof v === 'number' && Number.isFinite(v)) { specs[clave] = String(v); }
    else if (RUIDO.test(clave.replace(/\s+/g, ' '))) { retiradas.push({ clave, motivo: 'ruido_de_pagina' }); continue; }
    else if (Array.isArray(v) && v.length && v.every(escalar)) { specs[clave] = v.map((x) => String(x).trim()).filter(Boolean).join('; '); convertidas.push(clave); if (!specs[clave]) { delete specs[clave]; retiradas.push({ clave, motivo: 'vacio' }); } }
    else { retiradas.push({ clave, motivo: v === null || v === undefined || (Array.isArray(v) && !v.length) ? 'vacio' : 'valor_no_textual' }); continue; }
    if (Object.keys(specs).length >= max) break;
  }
  return { specs, retiradas, convertidas };
}

/** ¿Tiene la ficha alguna especificación que el esquema rechazaría? PURA. */
export function specsNoTextuales(specs: unknown): string[] {
  if (specs === undefined || specs === null) return [];
  if (typeof specs !== 'object' || Array.isArray(specs)) return ['(specs no es un objeto)'];
  return Object.entries(specs as Record<string, unknown>).filter(([, v]) => typeof v !== 'string').map(([k]) => k);
}
