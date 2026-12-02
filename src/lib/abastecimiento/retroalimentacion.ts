/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · RETROALIMENTACIÓN COMERCIAL (sólo ventas VERIFICADAS)
 * ==============================================================================
 * Única señal comercial que puede influir en la PRIORIDAD de los candidatos:
 * las ventas VERIFICADAS de `ventas-afiliados.json` (informes oficiales de las
 * plataformas, `src/lib/ventasAfiliados/**`, lectura sin escribir nada).
 *
 * Se cuentan sólo operaciones `tipo: 'venta'` con la comisión `aprobada` o
 * `pagada` y atribuidas sin ambigüedad a una ficha del catálogo
 * (`atribucion: 'ficha'` + `productoId`). NO cuentan:
 *   - los clics de salida ni las visitas (analytics.ts);
 *   - las compras DECLARADAS por usuarios en Mi Radar (salesLedger.ts);
 *   - ventas pendientes, rechazadas, canceladas o devueltas.
 *
 * Peso por categoría RAÍZ = 1 + ventas de la categoría / ventas de la mejor
 * categoría (rango 1-2). Sin ventas verificadas → pesos NEUTROS (todo 1): el
 * orden del lote es el determinista por clave. El peso sólo reordena; nunca
 * salta una regla de la política ni amplía el cupo.
 * ==============================================================================
 */
import { leerAlmacen } from '../ventasAfiliados/store';
import { readProductsFromFile } from '../productStore';
import { getCategories, type Category } from '../categories';
import type { Candidato } from './tipos';

export interface PesosComerciales {
  fuente: 'ventas_verificadas' | 'neutro';
  /** Peso por id de categoría raíz (ausente = 1). */
  pesos: Record<string, number>;
  ventasConsideradas: number;
  nota: string;
}

const ESTADOS_VALIDOS = new Set(['aprobada', 'pagada']);

/** Id de la categoría RAÍZ de un id (sube por parentId; sin datos, prefijo antes de `--`). */
export function raizDeCategoria(id: string | null | undefined, categorias: Category[]): string | null {
  if (!id) return null;
  const porId = new Map(categorias.map((c) => [c.id, c]));
  let actual = porId.get(id);
  for (let i = 0; actual && actual.parentId && i < 6; i++) actual = porId.get(actual.parentId) ?? undefined;
  return actual?.id ?? id.split('--')[0] ?? null;
}

/** Cálculo PURO a partir de operaciones, catálogo y categorías. */
export function calcularPesos(operaciones: Array<Record<string, any>>, productos: Array<Record<string, any>>, categorias: Category[]): PesosComerciales {
  const catDeProducto = new Map(productos.map((p) => [String(p.id), raizDeCategoria(p.subcategory_id || p.category_id || p.categoryId, categorias)]));
  const ventas: Record<string, number> = {};
  let n = 0;
  for (const op of operaciones) {
    if (op?.tipo !== 'venta' || !ESTADOS_VALIDOS.has(op?.estado) || op?.atribucion !== 'ficha' || !op?.productoId) continue;
    const raiz = catDeProducto.get(String(op.productoId));
    if (!raiz) continue;
    ventas[raiz] = (ventas[raiz] ?? 0) + Math.max(1, Number(op.unidades) || 1);
    n++;
  }
  const max = Math.max(0, ...Object.values(ventas));
  if (!n || max <= 0) return { fuente: 'neutro', pesos: {}, ventasConsideradas: 0, nota: 'Sin ventas verificadas atribuidas: pesos neutros (orden por clave).' };
  const pesos = Object.fromEntries(Object.entries(ventas).map(([k, v]) => [k, Math.round((1 + v / max) * 1000) / 1000]));
  return { fuente: 'ventas_verificadas', pesos, ventasConsideradas: n, nota: `${n} venta(s) verificada(s) (aprobadas o pagadas) atribuidas a fichas.` };
}

/** Pesos con los datos reales (lectura). Cualquier fallo → neutro. */
export function pesosComerciales(): PesosComerciales {
  try {
    const { estado, almacen } = leerAlmacen();
    if (estado !== 'ok') return { fuente: 'neutro', pesos: {}, ventasConsideradas: 0, nota: estado === 'danado' ? 'Archivo de ventas dañado: pesos neutros.' : 'Sin ventas verificadas importadas: pesos neutros.' };
    return calcularPesos(almacen.operaciones as unknown as Array<Record<string, any>>, readProductsFromFile() as unknown as Array<Record<string, any>>, getCategories());
  } catch {
    return { fuente: 'neutro', pesos: {}, ventasConsideradas: 0, nota: 'No se pudieron leer las ventas: pesos neutros.' };
  }
}

/** Función de prioridad para `ejecutarLote` (peso de la categoría raíz del destino del candidato). */
export function prioridadPorVentas(p: PesosComerciales, categorias: Category[] = getCategories()): (c: Candidato) => number {
  if (p.fuente === 'neutro') return () => 1;
  return (c) => p.pesos[raizDeCategoria(c.clasificacion?.categoriaId, categorias) ?? ''] ?? 1;
}
