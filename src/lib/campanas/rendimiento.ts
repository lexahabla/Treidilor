/**
 * TREIDILOR — RENDIMIENTO COMERCIAL Y EDITORIAL (solo lectura sobre la analítica existente)
 * Reutiliza los filtros de `analyticsFiltros.ts` (panel, rastreadores, clics de prueba y vistas duplicadas del servidor no cuentan) y añade el
 * descarte de recargas: el mismo evento de la misma sesión anónima y campaña en 30 minutos cuenta una vez.
 *   CTR de afiliación = clics afiliados válidos / visitas a fichas × 100.
 *   CTR de banner     = clics del banner / impresiones × 100 (NO son clics afiliados).
 * Se distinguen visitas, clics y (cuando existan) conversiones comunicadas por la red: aquí NO hay ventas ni comisiones, y no se estiman.
 */
import { cuentaParaTrafico, esVistaContable } from '../analyticsFiltros';
import type { AnalyticsEvent } from '../analytics';
import type { ProductoResuelto } from '../editorial/resolver';

const VENTANA_MS = 30 * 60 * 1000;
export interface Fila { visitas: number; clicsAfiliados: number; ctr: number | null }
const ctr = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

function sinRecargas(eventos: AnalyticsEvent[], tipos: string[]): AnalyticsEvent[] {
  const visto = new Map<string, number>(); const out: AnalyticsEvent[] = [];
  for (const e of [...eventos].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
    if (!tipos.includes(e.type)) continue;
    if (e.sessionId) { const k = `${e.sessionId}|${e.type}|${e.campaignId ?? ''}|${e.path ?? ''}|${e.productId ?? ''}`; const t = Date.parse(e.createdAt); const prev = visto.get(k); if (prev !== undefined && t - prev < VENTANA_MS) continue; visto.set(k, t); }
    out.push(e);
  }
  return out;
}

export interface Rendimiento {
  periodo: { desde: string | null; hasta: string };
  fichas: Fila & { nota: string };
  porCategoria: Array<{ id: string } & Fila>;
  porComercio: Array<{ comercio: string } & Fila>;
  campanas: Array<{ id: string; impresiones: number; clics: number; ctr: number | null }>;
  guias: Array<{ slug: string; visitas: number; clicsEnTienda: number }>;
  conversiones: { disponibles: false; nota: string };
}

export function calcularRendimiento(eventos: AnalyticsEvent[], catalogo: Map<string, ProductoResuelto>, opciones: { desde?: Date; ahora?: Date } = {}): Rendimiento {
  const ahora = opciones.ahora ?? new Date(); const desde = opciones.desde;
  const dentro = (e: AnalyticsEvent) => (!desde || Date.parse(e.createdAt) >= desde.getTime()) && Date.parse(e.createdAt) <= ahora.getTime();
  const base = eventos.filter(dentro);
  const porClave = new Map<string, ProductoResuelto>(); for (const p of catalogo.values()) { porClave.set(p.id, p); porClave.set(p.clave, p); }
  const producto = (e: AnalyticsEvent): ProductoResuelto | undefined => (e.productId ? porClave.get(e.productId) : undefined) ?? (e.path?.startsWith('/producto/') ? porClave.get(decodeURIComponent(e.path.split('/')[2]?.split('?')[0] ?? '')) : undefined);

  const visitas = sinRecargas(base.filter((e) => e.type === 'page_view' && esVistaContable(e) && String(e.path ?? '').startsWith('/producto/')), ['page_view']);
  const clics = sinRecargas(base.filter((e) => e.type === 'outbound_click' && cuentaParaTrafico(e)), ['outbound_click']);
  const cat = new Map<string, { v: number; c: number }>(); const com = new Map<string, { v: number; c: number }>();
  const suma = (m: Map<string, { v: number; c: number }>, k: string, campo: 'v' | 'c') => { const x = m.get(k) ?? { v: 0, c: 0 }; x[campo]++; m.set(k, x); };
  for (const e of visitas) { const p = producto(e); if (p) { if (p.categoriaId) suma(cat, p.categoriaId, 'v'); suma(com, p.comercio || p.red || 'Sin comercio', 'v'); } }
  for (const e of clics) { const p = producto(e); if (p) { if (p.categoriaId) suma(cat, p.categoriaId, 'c'); suma(com, p.comercio || p.red || 'Sin comercio', 'c'); } }
  const fila = (v: number, c: number): Fila => ({ visitas: v, clicsAfiliados: c, ctr: ctr(c, v) });

  const imp = sinRecargas(base.filter((e) => e.type === 'banner_impression' && cuentaParaTrafico(e)), ['banner_impression']);
  const clk = sinRecargas(base.filter((e) => e.type === 'banner_click' && cuentaParaTrafico(e)), ['banner_click']);
  const camp = new Map<string, { i: number; c: number }>();
  for (const e of imp) if (e.campaignId) camp.set(e.campaignId, { i: (camp.get(e.campaignId)?.i ?? 0) + 1, c: camp.get(e.campaignId)?.c ?? 0 });
  for (const e of clk) if (e.campaignId) camp.set(e.campaignId, { i: camp.get(e.campaignId)?.i ?? 0, c: (camp.get(e.campaignId)?.c ?? 0) + 1 });

  const slugDe = (path?: string) => decodeURIComponent((path ?? '').split('?')[0].split('/')[2] ?? '');
  const gv = sinRecargas(base.filter((e) => e.type === 'page_view' && esVistaContable(e) && String(e.path ?? '').startsWith('/guias/')), ['page_view']);
  const gc = sinRecargas(base.filter((e) => e.type === 'guide_click' && cuentaParaTrafico(e)), ['guide_click']);
  const guias = new Map<string, { v: number; c: number }>();
  for (const e of gv) { const s = slugDe(e.path); if (s) guias.set(s, { v: (guias.get(s)?.v ?? 0) + 1, c: guias.get(s)?.c ?? 0 }); }
  for (const e of gc) { const s = slugDe(e.path); if (s) guias.set(s, { v: guias.get(s)?.v ?? 0, c: (guias.get(s)?.c ?? 0) + 1 }); }

  return {
    periodo: { desde: desde?.toISOString() ?? null, hasta: ahora.toISOString() },
    fichas: { ...fila(visitas.length, clics.length), nota: 'CTR = clics afiliados válidos / visitas a fichas × 100. Un clic es una salida hacia la tienda, no una venta.' },
    porCategoria: [...cat].map(([id, x]) => ({ id, ...fila(x.v, x.c) })).sort((a, b) => b.visitas - a.visitas),
    porComercio: [...com].map(([comercio, x]) => ({ comercio, ...fila(x.v, x.c) })).sort((a, b) => b.visitas - a.visitas),
    campanas: [...camp].map(([id, x]) => ({ id, impresiones: x.i, clics: x.c, ctr: ctr(x.c, x.i) })),
    guias: [...guias].map(([slug, x]) => ({ slug, visitas: x.v, clicsEnTienda: x.c })).sort((a, b) => b.visitas - a.visitas),
    conversiones: { disponibles: false, nota: 'Las redes no comunican conversiones a esta web: no se muestran ventas ni comisiones, y no se estiman a partir de los clics.' },
  };
}
