/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · RESUMEN PARA EL PANEL (sólo lectura)
 * ==============================================================================
 * Contadores descubiertos / válidos / revisión / descartados / importados /
 * publicados por categoría, mercado y proveedor, lotes recientes (sin las
 * fichas completas), errores y estado de «Construir catálogo». No escribe nada.
 * ==============================================================================
 */
import { calcularCandidatos, leerCandidatosGuardados } from './lotes';
import { resumirCandidatos } from './candidatos';
import { cargarPolitica, autoimportacionGlobalActiva } from './politica';
import { leerLotes } from './registroLotes';
import { getBuildCatalogJob } from '../buildCatalog/job';
import type { Candidato } from './tipos';

export async function resumenAbastecimiento(opts: { recalcular?: boolean } = {}) {
  const guardados = opts.recalcular ? null : leerCandidatosGuardados();
  let candidatos: Candidato[];
  let fuente: 'archivo' | 'calculado';
  let generadoEn: string | null;
  let clasificadorDisponible: boolean | null = null;
  if (guardados) {
    candidatos = guardados.candidatos; fuente = 'archivo'; generadoEn = guardados.generadoEn;
  } else {
    const r = await calcularCandidatos();
    candidatos = r.candidatos; fuente = 'calculado'; generadoEn = new Date().toISOString(); clasificadorDisponible = r.clasificadorDisponible;
  }
  const resumen = resumirCandidatos(candidatos);
  const lotes = leerLotes();
  const abast = lotes.filter((l) => l.origen === 'abastecimiento');
  const importados = abast.filter((l) => l.estado === 'aplicado').reduce((n, l) => n + l.cambios.filter((c) => c.antes === null).length, 0);
  const { politica, errores, existe } = cargarPolitica();
  let trabajo: ReturnType<typeof getBuildCatalogJob> = null;
  try { trabajo = getBuildCatalogJob(false); } catch { trabajo = null; }
  const errorPorMotivo: Record<string, number> = {};
  for (const [k, v] of Object.entries(resumen.porMotivo)) if (k.startsWith('descartado:') || k.startsWith('revision:')) errorPorMotivo[k] = v;
  return {
    generadoEn,
    fuente,
    clasificadorDisponible,
    totales: {
      descubiertos: resumen.total,
      validos: resumen.porEstado.valido ?? 0,
      revision: resumen.porEstado.revision ?? 0,
      descartados: resumen.porEstado.descartado ?? 0,
      importados,
      publicados: resumen.porEstado.publicado ?? 0,
    },
    porCategoria: resumen.porCategoria,
    porMercado: resumen.porMercado,
    porProveedor: resumen.porRed,
    motivos: errorPorMotivo,
    politica: { ...politica, interruptorGlobal: autoimportacionGlobalActiva(), errores, existeArchivo: existe },
    lotes: lotes.slice(-20).reverse().map((l) => ({
      clave: l.clave, origen: l.origen, estado: l.estado, dia: l.dia, creadoEn: l.creadoEn,
      creados: l.cambios.filter((c) => c.antes === null).length, actualizados: l.cambios.filter((c) => c.antes !== null).length,
      revision: l.resultados.filter((r) => r.resultado === 'review').length, reversion: l.reversion ?? null,
    })),
    errores: [
      ...lotes.filter((l) => l.estado === 'fallido').map((l) => `lote ${l.clave} fallido`),
      ...(trabajo && (trabajo.status === 'error' || trabajo.status === 'interrupted') ? [`construir catálogo: ${trabajo.message}`] : []),
    ],
    construirCatalogo: trabajo ? { status: trabajo.status, processed: trabajo.processed, confirmedGroups: trabajo.confirmedGroups ?? null, total: trabajo.crossMerchantGroups, resumable: trabajo.resumable ?? false, message: trabajo.message } : null,
  };
}
