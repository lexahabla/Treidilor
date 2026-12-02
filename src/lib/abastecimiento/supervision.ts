/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · SUPERVISIÓN DE PRODUCTOS INCORPORADOS (sólo lectura)
 * ==============================================================================
 * Revisa las fichas CREADAS por los lotes de abastecimiento (no revertidas) y
 * genera ALERTAS en `abastecimiento-estado.json`. NUNCA borra ni modifica
 * fichas: una persona decide qué hacer con cada alerta.
 *   - retirada_del_catalogo (info) — ya no está en products.json (borrada a mano).
 *   - ficha_incompleta (aviso)     — sin título, precio > 0, imagen o enlace.
 *   - atribucion_no_verificada (aviso) — el enlace de salida perdió el seguimiento.
 *   - enlace_no_activo (aviso)     — `link_status` distinto de `active`.
 *   - precio_caducado (aviso)      — última lectura de precio hace más de N días
 *                                    (`politica.diasPrecioCaducado`, 14).
 *   - oferta_no_disponible (aviso) — la caché de la red la marca sin stock.
 *   - no_esta_en_cache (info)      — la red ya no la devuelve en su caché.
 * ==============================================================================
 */
import { readAffiliateCatalog } from '../affiliateCatalog';
import { normalizeSourceId } from '../offerIdentity';
import { readProductsFromFile, type Product } from '../productStore';
import { actualizarEstado, type AlertaSupervision } from './estado';
import { atribucionVerificada, cargarPolitica } from './politica';
import { leerLotes } from './registroLotes';
import type { Lote } from './tipos';

const DIA_MS = 86_400_000;
const https = (v: unknown) => typeof v === 'string' && /^https:\/\/\S+$/i.test(v);

export interface ResultadoSupervision {
  en: string;
  revisados: number;
  alertas: AlertaSupervision[];
}

/** Cálculo PURO de las alertas. */
export function calcularAlertas(
  lotes: Lote[],
  productos: Product[],
  cache: Array<Record<string, any>> | null,
  opciones: { ahora?: Date; diasPrecioCaducado?: number } = {},
): ResultadoSupervision {
  const ahora = opciones.ahora ?? new Date();
  const dias = opciones.diasPrecioCaducado ?? 14;
  const porId = new Map(productos.map((p) => [p.id, p]));
  const enCache = new Map<string, Record<string, any>>();
  for (const c of cache ?? []) enCache.set(`${String(c.network ?? '').toLowerCase()}:${normalizeSourceId(String(c.externalId ?? ''))}`, c);
  const alertas: AlertaSupervision[] = [];
  let revisados = 0;
  for (const l of lotes) {
    if (l.origen !== 'abastecimiento' || l.estado === 'revertido' || l.estado === 'fallido') continue;
    const revertidos = new Set(l.reversion?.revertidos ?? []);
    for (const cambio of l.cambios) {
      if (cambio.antes !== null || revertidos.has(cambio.productId)) continue;
      revisados++;
      const alerta = (tipo: string, gravedad: AlertaSupervision['gravedad'], detalle: string) => alertas.push({ productId: cambio.productId, lote: l.clave, tipo, gravedad, detalle });
      const p = porId.get(cambio.productId);
      if (!p) { alerta('retirada_del_catalogo', 'info', 'La ficha ya no está en el catálogo.'); continue; }
      if (!(String(p.title ?? '').trim() && typeof p.price === 'number' && p.price > 0 && https(p.image) && https(p.affiliateUrl))) alerta('ficha_incompleta', 'aviso', 'Falta título, precio, imagen o enlace.');
      else if (!atribucionVerificada({ red: String(p.network ?? ''), enlaceAfiliado: p.affiliateUrl })) alerta('atribucion_no_verificada', 'aviso', 'El enlace de salida no lleva seguimiento de afiliado reconocible.');
      const linkStatus = (p as unknown as Record<string, unknown>).link_status;
      if (typeof linkStatus === 'string' && linkStatus !== 'active') alerta('enlace_no_activo', 'aviso', `link_status=${linkStatus}`);
      const lectura = (p.extra as Record<string, any> | undefined)?.priceReading?.capturedAt ?? (p.extra as Record<string, any> | undefined)?.importMeta?.importedAt;
      const t = Date.parse(String(lectura ?? ''));
      if (!Number.isFinite(t)) alerta('precio_caducado', 'aviso', 'Sin fecha de lectura del precio.');
      else if ((ahora.getTime() - t) / DIA_MS > dias) alerta('precio_caducado', 'aviso', `Precio leído hace ${Math.floor((ahora.getTime() - t) / DIA_MS)} días (máximo ${dias}).`);
      if (cache) {
        const c = p.sourceId ? enCache.get(`${String(p.network ?? '').toLowerCase()}:${normalizeSourceId(p.sourceId)}`) : undefined;
        if (!c) alerta('no_esta_en_cache', 'info', 'La red ya no devuelve esta oferta en su caché.');
        else if (c.inStock === false || c.availability === 'out_of_stock') alerta('oferta_no_disponible', 'aviso', 'La caché de la red la marca sin stock.');
      }
    }
  }
  return { en: ahora.toISOString(), revisados, alertas };
}

/** Supervisa con los datos reales y guarda las alertas en el estado (no toca el catálogo). */
export function supervisarIncorporados(ahora = new Date()): ResultadoSupervision {
  const { politica } = cargarPolitica();
  const snap = readAffiliateCatalog();
  const r = calcularAlertas(leerLotes(), readProductsFromFile(), snap ? (snap.products as unknown as Array<Record<string, any>>) : null, { ahora, diasPrecioCaducado: politica.diasPrecioCaducado });
  actualizarEstado((e) => { e.supervision = { en: r.en, revisados: r.revisados, alertas: r.alertas }; });
  return r;
}
