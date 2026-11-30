/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · REGISTRO DE LOTES Y REVERSIÓN
 * ==============================================================================
 * Un LOTE es una escritura atómica del catálogo hecha por un proceso automático
 * (lote diario de abastecimiento o un tramo de «Construir catálogo»). Se guarda
 * en `abastecimiento-lotes.json` con la ficha ANTES y DESPUÉS de cada producto
 * tocado, para poder revertirlo.
 *
 * Reversión que CONSERVA los cambios legítimos posteriores:
 *   - ficha CREADA por el lote: se retira sólo si sigue EXACTAMENTE como la dejó
 *     el lote; si alguien la cambió después (edición, refresco…), se conserva y
 *     se informa (`modificada_despues_del_lote`).
 *   - ficha ACTUALIZADA: se devuelve a su valor anterior SÓLO cada campo (y cada
 *     clave de `extra`) que sigue valiendo lo que escribió el lote; un campo que
 *     otro proceso cambió después se respeta.
 * La reversión es una única escritura síncrona (`updateCatalog`).
 * ==============================================================================
 */
import { updateCatalog, type Product } from '../productStore';
import { invalidateCatalogCache } from '../catalog';
import { ARCHIVO_LOTES, escribirJson, leerJson } from './almacen';
import type { CambioProducto, Lote } from './tipos';

type Obj = Record<string, unknown>;
const MAX_LOTES = 500;

/** JSON estable (claves ordenadas, sin `undefined`) para comparar valores. */
export function jsonEstable(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object') {
      return Object.fromEntries(Object.keys(x as Obj).filter((k) => (x as Obj)[k] !== undefined).sort().map((k) => [k, norm((x as Obj)[k])]));
    }
    return x;
  };
  return JSON.stringify(norm(v)) ?? 'undefined';
}
const igual = (a: unknown, b: unknown) => jsonEstable(a) === jsonEstable(b);

export function leerLotes(): Lote[] {
  const lotes = leerJson<unknown>(ARCHIVO_LOTES, []);
  return Array.isArray(lotes) ? (lotes as Lote[]) : [];
}

export function leerLote(clave: string): Lote | undefined {
  return leerLotes().find((l) => l.clave === clave);
}

/** Alta o sustitución (por clave) de un lote. */
export function guardarLote(lote: Lote): void {
  const lotes = leerLotes().filter((l) => l.clave !== lote.clave);
  lotes.push(lote);
  escribirJson(ARCHIVO_LOTES, lotes.slice(-MAX_LOTES));
}

/**
 * Cambios de un lote a partir de dos lecturas del catálogo: `antes` (justo antes
 * de escribir) y `despues` (justo después), restringidos a las fichas que el
 * lote reconoce como suyas (`esMia`). Nunca atribuye al lote cambios ajenos.
 */
export function calcularCambios(antes: Product[], despues: Product[], esMia: (p: Product) => boolean): CambioProducto[] {
  const previo = new Map(antes.map((p) => [p.id, p]));
  const cambios: CambioProducto[] = [];
  for (const p of despues) {
    if (!esMia(p)) continue;
    const a = previo.get(p.id);
    if (a && igual(a, p)) continue;
    cambios.push({ productId: p.id, antes: a ? structuredClone(a) as unknown as Obj : null, despues: structuredClone(p) as unknown as Obj });
  }
  return cambios;
}

/** Revierte en `actual` sólo los campos que siguen valiendo lo que escribió el lote. */
export function revertirCampos(antes: Obj, despues: Obj, actual: Obj): { ficha: Obj; conservados: string[] } {
  const ficha: Obj = { ...actual };
  const conservados: string[] = [];
  for (const k of new Set([...Object.keys(antes), ...Object.keys(despues)])) {
    if (igual(antes[k], despues[k])) continue; // el lote no tocó este campo
    if (k === 'extra' && isObj(antes.extra ?? {}) && isObj(despues.extra ?? {}) && isObj(actual.extra ?? {})) {
      const r = revertirCampos((antes.extra ?? {}) as Obj, (despues.extra ?? {}) as Obj, (actual.extra ?? {}) as Obj);
      if (Object.keys(r.ficha).length) ficha.extra = r.ficha; else delete ficha.extra;
      conservados.push(...r.conservados.map((c) => `extra.${c}`));
      continue;
    }
    if (!igual(actual[k], despues[k])) { conservados.push(k); continue; } // otro proceso lo cambió después
    if (antes[k] === undefined) delete ficha[k];
    else ficha[k] = structuredClone(antes[k]);
  }
  return { ficha, conservados };
}
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export interface ResultadoReversion {
  ok: boolean;
  mensaje: string;
  revertidos: string[];
  conservados: Array<{ productId: string; motivo: string }>;
}

/** Revierte un lote aplicado (una única escritura atómica del catálogo). Idempotente. */
export function revertirLote(clave: string, actor = 'sistema'): ResultadoReversion {
  const lote = leerLote(clave);
  if (!lote) return { ok: false, mensaje: 'El lote no existe.', revertidos: [], conservados: [] };
  if (lote.estado === 'revertido' || lote.estado === 'revertido_parcial') {
    return { ok: true, mensaje: 'El lote ya estaba revertido.', revertidos: lote.reversion?.revertidos ?? [], conservados: lote.reversion?.conservados ?? [] };
  }
  const revertidos: string[] = [];
  const conservados: Array<{ productId: string; motivo: string }> = [];
  const { written } = updateCatalog<void>((productos) => {
    let cambiado = false;
    for (const c of lote.cambios) {
      const i = productos.findIndex((p) => p.id === c.productId);
      if (c.antes === null) {
        if (i < 0) { revertidos.push(c.productId); continue; } // ya no existe
        if (igual(productos[i], c.despues)) {
          productos.splice(i, 1);
          revertidos.push(c.productId);
          cambiado = true;
        } else {
          conservados.push({ productId: c.productId, motivo: 'modificada_despues_del_lote' });
        }
        continue;
      }
      if (i < 0) { conservados.push({ productId: c.productId, motivo: 'eliminada_despues_del_lote' }); continue; }
      const r = revertirCampos(c.antes, c.despues, productos[i] as unknown as Obj);
      productos[i] = r.ficha as unknown as Product;
      cambiado = true;
      revertidos.push(c.productId);
      if (r.conservados.length) conservados.push({ productId: c.productId, motivo: `campos_cambiados_despues:${r.conservados.join(',')}` });
    }
    return { changed: cambiado, result: undefined };
  });
  if (written) invalidateCatalogCache();
  const ahora = new Date().toISOString();
  lote.estado = conservados.length ? 'revertido_parcial' : 'revertido';
  lote.actualizadoEn = ahora;
  lote.reversion = { en: ahora, revertidos, conservados };
  lote.auditoria.push({ en: ahora, accion: 'revertir', detalle: `${actor}: ${revertidos.length} revertida(s), ${conservados.length} conservada(s) por cambios posteriores` });
  guardarLote(lote);
  return { ok: true, mensaje: lote.estado === 'revertido' ? 'Lote revertido.' : 'Lote revertido en parte: se conservaron cambios posteriores legítimos.', revertidos, conservados };
}
