/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · VERIFICACIÓN DE INTEGRIDAD POSTERIOR AL LOTE
 * ==============================================================================
 * Función PURA: compara el catálogo justo ANTES y justo DESPUÉS de un lote real
 * y decide si el lote es correcto. Comprobaciones:
 *   1. ids_nuevos_del_lote  — las fichas nuevas son exactamente las que creó el
 *                             lote y no desapareció ninguna (recuento exacto).
 *   2. ids_unicos           — sin ids repetidos en el catálogo.
 *   3. originales_intactos  — toda ficha anterior sigue idéntica (JSON estable).
 *   4. sin_duplicados       — ninguna ficha creada repite identidad fuerte
 *                             (red + sourceId normalizado) ni enlace de afiliado
 *                             de otra ficha (los grupos repetidos que YA
 *                             existían antes no cuentan: los vigila el equipo A).
 *   5. fichas_validas       — título, precio > 0, imagen https, enlace y
 *                             categoría presentes (lo que necesita para verse).
 *   6. atribucion_afiliada  — el enlace de salida lleva seguimiento reconocible.
 *   7. precios              — moneda del mercado (EUR en ES) y variación frente
 *                             a la caché verificada ≤ umbral (50 %).
 *   8. revision             — registros que el motor dejó en revisión ≤ umbral
 *                             (no es grave: para, pero no revierte).
 * Las comprobaciones `grave` fallidas obligan a REVERTIR el lote además de
 * parar la automatización (lo hace `circuito.ts` con `revertirLote`).
 * ==============================================================================
 */
import { normalizeSourceId } from '../offerIdentity';
import type { Product } from '../productStore';
import { atribucionVerificada } from './politica';
import { jsonEstable } from './registroLotes';
import type { ComprobacionIntegridad, MotivoParada } from './estado';
import type { SeleccionLote } from './lotes';
import type { Lote, Politica } from './tipos';

const MONEDA_MERCADO: Record<string, string> = { ES: 'EUR', DE: 'EUR', FR: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', IE: 'EUR', PT: 'EUR', GB: 'GBP', US: 'USD' };

export interface EntradaIntegridad {
  antes: Product[];
  despues: Product[];
  lote: Lote;
  politica: Politica;
  /** Selección del plan (precio/moneda de la caché verificada y mercado de cada clave). */
  seleccion: SeleccionLote[];
}

export interface ResultadoIntegridad {
  ok: boolean;
  /** Alguna comprobación grave falló: hay que revertir el lote. */
  requiereReversion: boolean;
  creados: string[];
  duplicadosCreados: number;
  atribucion: { verificadas: number; total: number };
  comprobaciones: ComprobacionIntegridad[];
  motivosParada: Array<Omit<MotivoParada, 'en'>>;
}

/** Comprobación adicional (sólo pruebas y la demostración de la Puerta D: «fallo inyectado»). */
export type ComprobacionExtra = (e: EntradaIntegridad) => ComprobacionIntegridad;

const CODIGO_PARADA: Record<string, string> = {
  ids_nuevos_del_lote: 'integridad',
  ids_unicos: 'integridad',
  originales_intactos: 'integridad',
  sin_duplicados: 'duplicados',
  fichas_validas: 'integridad',
  atribucion_afiliada: 'atribucion',
  precios: 'anomalia_precio',
  revision: 'exceso_revision',
};

const identidad = (p: Product) => (p.sourceId ? `${String(p.network ?? '').toLowerCase()}:${normalizeSourceId(p.sourceId)}` : '');
const https = (v: unknown) => typeof v === 'string' && /^https:\/\/\S+$/i.test(v);

export function verificarIntegridad(e: EntradaIntegridad, extra: ComprobacionExtra[] = []): ResultadoIntegridad {
  const { antes, despues, lote, politica } = e;
  const comprobaciones: ComprobacionIntegridad[] = [];
  const add = (id: string, ok: boolean, detalle: string, grave = true) => comprobaciones.push({ id, ok, detalle, grave });

  const idsAntes = new Set(antes.map((p) => p.id));
  const idsDespues = new Set(despues.map((p) => p.id));
  const creadosLote = lote.cambios.filter((c) => c.antes === null).map((c) => c.productId);
  const nuevos = [...idsDespues].filter((id) => !idsAntes.has(id));
  const desaparecidos = [...idsAntes].filter((id) => !idsDespues.has(id));
  const ajenos = nuevos.filter((id) => !creadosLote.includes(id));
  const recuentoOk = despues.length === antes.length + creadosLote.length && ajenos.length === 0 && desaparecidos.length === 0;
  add('ids_nuevos_del_lote', recuentoOk,
    `${antes.length} → ${despues.length} fichas; creadas por el lote ${creadosLote.length}` +
    (ajenos.length ? `; nuevas ajenas: ${ajenos.slice(0, 5).join(', ')}` : '') + (desaparecidos.length ? `; desaparecidas: ${desaparecidos.slice(0, 5).join(', ')}` : ''));

  const vistos = new Set<string>();
  const repetidos = new Set<string>();
  for (const p of despues) { if (vistos.has(p.id)) repetidos.add(p.id); vistos.add(p.id); }
  add('ids_unicos', repetidos.size === 0, repetidos.size ? `ids repetidos: ${[...repetidos].slice(0, 5).join(', ')}` : `${despues.length} ids únicos`);

  const tocados = new Set(lote.cambios.filter((c) => c.antes !== null).map((c) => c.productId));
  const porIdDespues = new Map(despues.map((p) => [p.id, p]));
  const alterados = antes.filter((p) => !tocados.has(p.id) && porIdDespues.has(p.id) && jsonEstable(p) !== jsonEstable(porIdDespues.get(p.id)));
  add('originales_intactos', alterados.length === 0, alterados.length ? `fichas anteriores alteradas: ${alterados.slice(0, 5).map((p) => p.id).join(', ')}` : `${antes.length - tocados.size} fichas anteriores idénticas`);

  // Duplicados: identidad fuerte o enlace de afiliado repetido que involucre a una ficha CREADA por el lote.
  const creadas = creadosLote.map((id) => porIdDespues.get(id)).filter(Boolean) as Product[];
  const idsCreadas = new Set(creadas.map((p) => p.id));
  let duplicadosCreados = 0;
  const detallesDup: string[] = [];
  for (const c of creadas) {
    const ident = identidad(c);
    const otro = despues.find((p) => p.id !== c.id && ((ident && identidad(p) === ident) || (c.affiliateUrl && p.affiliateUrl === c.affiliateUrl)));
    if (otro) { duplicadosCreados++; detallesDup.push(`${c.id}≡${otro.id}${idsCreadas.has(otro.id) ? ' (ambas del lote)' : ''}`); }
  }
  add('sin_duplicados', duplicadosCreados === 0, duplicadosCreados ? `duplicados creados: ${detallesDup.slice(0, 5).join('; ')}` : 'ninguna ficha creada repite identidad ni enlace');

  const invalidas = creadas.filter((p) => !(String(p.title ?? '').trim().length >= 5 && typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0 && https(p.image) && https(p.affiliateUrl) && String(p.category ?? '').trim()));
  add('fichas_validas', invalidas.length === 0, invalidas.length ? `fichas incompletas: ${invalidas.map((p) => p.id).slice(0, 5).join(', ')}` : `${creadas.length} fichas creadas completas`);

  const sinAtribucion = creadas.filter((p) => !atribucionVerificada({ red: String(p.network ?? ''), enlaceAfiliado: p.affiliateUrl }));
  add('atribucion_afiliada', sinAtribucion.length === 0, sinAtribucion.length ? `sin seguimiento de afiliado: ${sinAtribucion.map((p) => p.id).slice(0, 5).join(', ')}` : `${creadas.length}/${creadas.length} con atribución verificada`);

  // Precios frente a la caché verificada (selección del plan, por clave del candidato).
  const selPorClave = new Map(e.seleccion.map((s) => [s.clave, s]));
  const anomalias: string[] = [];
  for (const r of lote.resultados) {
    if (r.resultado !== 'created' || !r.productId) continue;
    const p = porIdDespues.get(r.productId);
    const s = selPorClave.get(r.clave);
    if (!p) continue;
    const mercado = s?.mercado ?? r.clave.split(':').pop() ?? '';
    const monedaEsperada = MONEDA_MERCADO[mercado];
    const moneda = String(p.currency ?? 'EUR').toUpperCase();
    if (monedaEsperada && moneda !== monedaEsperada) anomalias.push(`${p.id}: moneda ${moneda} en ${mercado}`);
    if (s && typeof s.precio === 'number' && s.precio > 0) {
      const variacion = Math.abs(p.price - s.precio) / s.precio;
      if (variacion > politica.parada.variacionPrecioMaxima) anomalias.push(`${p.id}: ${p.price} frente a ${s.precio} en caché (${Math.round(variacion * 100)} %)`);
    }
  }
  add('precios', anomalias.length === 0, anomalias.length ? anomalias.slice(0, 5).join('; ') : 'moneda del mercado y precios coherentes con la caché');

  const enRevision = lote.resultados.filter((r) => r.resultado === 'review').length;
  add('revision', enRevision <= politica.parada.maxRevisionPorLote, `${enRevision} registro(s) en revisión (máximo ${politica.parada.maxRevisionPorLote})`, false);

  for (const f of extra) comprobaciones.push(f(e));

  const fallidas = comprobaciones.filter((c) => !c.ok);
  return {
    ok: fallidas.length === 0,
    requiereReversion: fallidas.some((c) => c.grave),
    creados: creadosLote,
    duplicadosCreados,
    atribucion: { verificadas: creadas.length - sinAtribucion.length, total: creadas.length },
    comprobaciones,
    motivosParada: fallidas.map((c) => ({ codigo: CODIGO_PARADA[c.id] ?? 'integridad', detalle: `${c.id}: ${c.detalle}`, lote: lote.clave })),
  };
}

/** Tras revertir: las fichas que existían antes del lote siguen todas e idénticas. */
export function originalesIntactos(antes: Product[], actual: Product[]): { ok: boolean; faltan: string[]; alteradas: string[] } {
  const porId = new Map(actual.map((p) => [p.id, p]));
  const faltan = antes.filter((p) => !porId.has(p.id)).map((p) => p.id);
  const alteradas = antes.filter((p) => porId.has(p.id) && jsonEstable(p) !== jsonEstable(porId.get(p.id))).map((p) => p.id);
  return { ok: faltan.length === 0 && alteradas.length === 0, faltan, alteradas };
}
