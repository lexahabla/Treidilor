/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · ADAPTADOR DE CLASIFICACIÓN (Grupo 1)
 * ==============================================================================
 * El clasificador lo aporta el Grupo 1 (`src/lib/taxonomia/clasificar.ts`,
 * `clasificarProducto`, PURO y determinista). Mientras no exista en este
 * worktree, el adaptador lo carga DINÁMICAMENTE si está presente y, si no,
 * devuelve la categoría de ORIGEN con confianza `sin_clasificar` (nunca inventa
 * una categoría del catálogo).
 *
 * Carga:
 *   - en el build de Astro/Vite: `import.meta.glob` (si el archivo no existe,
 *     el glob queda vacío y el build no falla);
 *   - en Node (pruebas y scripts): import por URL si el archivo existe.
 * PUNTO DE INTEGRACIÓN: cuando el Grupo 1 se fusione, el integrador puede
 * sustituir esta carga por `import { clasificarProducto } from '../taxonomia/clasificar'`.
 * ==============================================================================
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EntradaClasificacion, ResultadoClasificacion } from './tipos';
import { clasificarProducto as clasificarProductoTaxonomia } from '../taxonomia/clasificar';

export type Clasificador = (p: EntradaClasificacion) => ResultadoClasificacion;

/** Clasificador de reserva: categoría de origen, confianza `sin_clasificar`. */
export const clasificadorDeReserva: Clasificador = (p) => ({
  categoriaId: null,
  subcategoriaId: null,
  familiaId: null,
  confianza: 'sin_clasificar',
  motivo: `clasificador_no_disponible:origen=${[p.categoriaOrigen, p.subcategoriaOrigen].filter(Boolean).join(' > ') || 'sin_categoria'}`,
});

let cargado: Clasificador | null = null;
let disponible = false;

/** Carga (una vez) el clasificador del Grupo 1 o el de reserva. */
export async function cargarClasificador(): Promise<{ clasificar: Clasificador; disponible: boolean }> {
  if (cargado) return { clasificar: cargado, disponible };
  // Integración (30/11/2026): el clasificador del Grupo 1 ya forma parte del código; import ESTÁTICO (sin carga dinámica).
  const mod = { clasificarProducto: clasificarProductoTaxonomia as unknown as Clasificador };
  if (mod && typeof mod.clasificarProducto === 'function') {
    const real = mod.clasificarProducto;
    // Envoltorio defensivo: un fallo del clasificador nunca rompe el abastecimiento.
    cargado = (p) => {
      try { return real(p); } catch { return clasificadorDeReserva(p); }
    };
    disponible = true;
  } else {
    cargado = clasificadorDeReserva;
    disponible = false;
  }
  return { clasificar: cargado, disponible };
}

/** Sólo pruebas: fija un clasificador (o vuelve a cargar con null). */
export function fijarClasificador(c: Clasificador | null): void {
  cargado = c;
  disponible = Boolean(c && c !== clasificadorDeReserva);
}

/**
 * Clasificador PROVISIONAL por las categorías RAÍZ existentes de categories.json (mismo resolvedor por palabras clave que el motor
 * JSON, `resolveCatalogCategory`). Sólo para simulaciones locales mientras no se integre el del Grupo 1: nunca es la clasificación
 * por defecto. Confianza «probable» sólo si UNA categoría gana con claridad; empate o ningún acierto → `sin_clasificar`.
 */
export async function clasificadorPorCatalogo(): Promise<Clasificador> {
  const { getCategories } = await import('../categories');
  const { resolveCategoryIn } = await import('../jsonImport/categoryResolver');
  const raices = getCategories().filter((c) => !c.parentId);
  return (p) => {
    const g = resolveCategoryIn(`${p.titulo} ${p.categoriaOrigen ?? ''} ${p.subcategoriaOrigen ?? ''}`, raices);
    const raiz = g.name ? raices.find((c) => c.name === g.name) : undefined;
    return raiz
      ? { categoriaId: raiz.id, subcategoriaId: null, familiaId: null, confianza: 'probable', motivo: 'categorias_existentes:palabras_clave' }
      : clasificadorDeReserva(p);
  };
}
