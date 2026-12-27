/**
 * TREIDILOR — eBay · sus incidencias, con los mismos tipos que el resto de tiendas (CATALOGO-UNIFICADO-05). Sólo LEE el registro de
 * `vigilancia.ts` para que el panel enseñe todas juntas: decidir y volver a consultar se sigue haciendo en el panel de eBay, que tiene sus plazos.
 */
import type { TipoIncidencia } from '../comercio/incidencias';
import type { FilaIncidencia } from '../comercio/reverificacion';
import { INCIDENCIAS } from '../comercio/incidencias';
import { readProductsFromFile } from '../productStore';
import { caducidadActiva, refreshActivo } from './config';
import { vigenciaDe } from './caducidad';
import { leerVigilancia, type Item } from './estado';

const DE_REVISION: Record<string, TipoIncidencia> = {
  cambio_de_variante: 'variante_distinta', anuncio_reutilizado: 'otro_producto', cambio_de_vendedor: 'informacion_contradictoria', cambio_de_estado: 'informacion_contradictoria',
  variacion_de_precio: 'informacion_contradictoria', precio_bloqueado: 'informacion_contradictoria', moneda_inesperada: 'precio_no_verificable',
};
const DE_RETIRADA: Record<string, TipoIncidencia> = { agotado: 'producto_agotado', anuncio_no_encontrado: 'producto_eliminado', anuncio_finalizado: 'producto_eliminado', sin_verificar: 'precio_caducado' };

/** Lo más grave primero. null = al día, o todavía sin ninguna lectura (no es una incidencia: aún no se ha empezado a vigilar). */
export function tipoDeEbay(i: Item, ahora: Date): { tipo: TipoIncidencia; detalle: string; desde: string } | null {
  if (i.retirado) return { tipo: DE_RETIRADA[i.retirado.motivo] ?? 'precio_no_verificable', detalle: i.retirado.motivo.replace(/_/g, ' '), desde: i.retirado.en };
  if (i.revision) return { tipo: DE_REVISION[i.revision.motivo] ?? 'informacion_contradictoria', detalle: `${i.revision.motivo.replace(/_/g, ' ')}: ${i.revision.detalle}`, desde: i.revision.en };
  if (i.noEncontrado > 0 && i.ultimaConsulta) return { tipo: 'ausente_en_grupo', detalle: 'eBay no encuentra el anuncio; falta confirmarlo', desde: i.ultimaConsulta };
  if (i.ultimaConsultaOk && vigenciaDe(i.ultimaConsultaOk, ahora.getTime()) !== 'vigente') return { tipo: 'precio_caducado', detalle: i.ultimoError ?? 'Sin lectura reciente', desde: i.ultimaConsultaOk };
  return null;
}

export function filasEbay(ahora = new Date()): FilaIncidencia[] {
  if (!refreshActivo() && !caducidadActiva()) return []; // sin vigilancia en marcha no hay nada que contar
  const porId = new Map((readProductsFromFile() as Array<Record<string, any>>).map((p) => [String(p.id), p]));
  return Object.values(leerVigilancia().items).flatMap((i): FilaIncidencia[] => {
    const p = porId.get(i.productId), x = p && tipoDeEbay(i, ahora); if (!p || !x) return [];
    const d = INCIDENCIAS[x.tipo], id = i.base?.itemId ?? i.sourceId, anuncio = /(\d{9,15})/.exec(id)?.[1];
    return [{ productId: i.productId, titulo: String(p.title ?? i.productId), red: 'ebay', tipo: x.tipo, etiqueta: d.etiqueta, explicacion: x.detalle, desde: x.desde, veces: Math.max(1, i.fallos, i.noEncontrado),
      dias: Math.max(1, Math.ceil((ahora.getTime() - Date.parse(x.desde)) / 86_400_000)), proxima: i.proxima ?? '', persona: Boolean(i.revision) && !i.retirado,
      precioOculto: caducidadActiva() && vigenciaDe(i.ultimaConsultaOk, ahora.getTime()) !== 'vigente', retirada: p.retirado?.motivo ?? null, ultimaCorrecta: i.ultimaConsultaOk, precio: Number(p.price) || null,
      lectura: i.revision ? { precio: i.revision.precio, en: i.revision.en } : null, aceptable: false, url: anuncio ? `https://www.ebay.es/itm/${anuncio}` : null, evidencias: [{ en: i.ultimaConsulta ?? x.desde, fuente: 'ebay:browse.getItem', detalle: x.detalle }] }];
  });
}
