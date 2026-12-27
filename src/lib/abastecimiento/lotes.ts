/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · LOTE DIARIO (selección → simulación → importación)
 * ==============================================================================
 * Circuito (sin segundo motor de importación: todo pasa por el motor JSON,
 * `jsonImport/service.processChunk`, con su identidad segura, copia en
 * `import-backups`, informe y cola `import-review.json`):
 *
 *   1. Candidatos desde la caché (`candidatos.ts`) + política (`politica.ts`).
 *   2. Selección: candidatos `valido` admitidos por la política y con destino
 *      existente en categories.json, hasta el límite diario (piloto 5) menos lo
 *      ya importado hoy (y el límite propio de cada ámbito).
 *   3. SIMULACIÓN con el motor (`dryRun:true`, `onlyNew:true`): no escribe nada.
 *   4. Escritura REAL sólo si TODO está encendido: interruptor global de
 *      entorno `CATALOG_AUTOIMPORT_ENABLED=true` + `autoimportacion` y
 *      `autopublicacion` de la política (importar = publicar). Sólo se envían
 *      los registros que la simulación dio como `created` (o `review`, que el
 *      motor deja en la cola de revisión). Nunca se actualizan fichas
 *      existentes (`onlyNew`).
 *   5. Lote idempotente por día (`abast-AAAAMMDD`): repetirlo devuelve el
 *      existente; un lote revertido no se reaplica el mismo día.
 *   6. Atómico: cada destino es UNA escritura (`updateCatalog`); si falla uno,
 *      se revierten los ya escritos del mismo lote (compensación) y el lote
 *      queda `fallido`. Reversión posterior: `revertirLote` (conserva cambios
 *      legítimos posteriores).
 *   7. Ronda 2 (30/11/2026): el cupo es min(límite de la política, límite del
 *      ESCALÓN actual — piloto 5 —); con la PARADA AUTOMÁTICA activa (o el
 *      estado ilegible) no se ejecuta ningún lote real; diversidad por lote
 *      (1 por modelo o título casi idéntico, 1 por vendedor, 2 por
 *      subcategoría) y orden por PRIORIDAD (`ctx.prioridad`, p. ej. pesos de
 *      ventas verificadas; sin ventas, orden neutro por clave).
 * ==============================================================================
 */
import { readAffiliateCatalog } from '../affiliateCatalog';
import { readProductsFromFile, type Product } from '../productStore';
import { getCategories, type Category } from '../categories';
import { loadDeletedSnapshot } from '../deletedIdentity';
import { processChunk } from '../jsonImport/service';
import { resolveImportTarget } from '../jsonImport/categoryResolver';
import { idEnCatalogo } from '../categoriasComerciales';
import { isPipelineJobRunning } from '../pipeline/job';
import { isBuildCatalogJobRunning } from '../buildCatalog/job';
import { ARCHIVO_CANDIDATOS, escribirJson, leerCandidatosGuardados } from './almacen';
import { construirCandidatos, registroDeImportacion, resumirCandidatos, type ResumenCandidatos } from './candidatos';
import { cargarClasificador, type Clasificador } from './clasificacion';
import { autoimportacionGlobalActiva, interruptorComercialActivo, cargarPolitica, evaluarCandidato, motivosPublicacion, limiteDeEscalon, modelosDeTitulo, titulosCasiIdenticos } from './politica';
import { leerEstado } from './estado';
import { leerCorrecciones, leerHistorial, leerRechazados, precioDeReferencia } from './memoria';
import { calcularCambios, guardarLote, leerLote, leerLotes, revertirLote } from './registroLotes';
import type { Candidato, CambioProducto, Lote, Politica } from './tipos';
import type { ImportTarget } from '../jsonImport/types';

type Any = Record<string, any>;

export interface SeleccionLote {
  clave: string;
  titulo: string;
  red: string;
  mercado: string | null;
  categoriaId: string;
  subcategoriaId: string | null;
  /** Precio y moneda del candidato en la caché verificada (para la verificación posterior de anomalías). */
  precio: number | null;
  moneda: string | null;
  /** Resultado de la simulación con el motor: created / review / unchanged / rejected… */
  simulacion?: string;
  motivosSimulacion?: string[];
}

export interface PlanLote {
  clave: string;
  dia: string;
  modo: 'simulacion' | 'real';
  ejecutado: boolean;
  bloqueos: string[];
  politica: { autoimportacion: boolean; autopublicacion: boolean; limiteDiario: number; interruptorGlobal: boolean; errores: string[] };
  /** Escalón aplicado (1 = piloto) y su límite. */
  escalon: { numero: number; id: string; limiteDiario: number };
  /** Límite efectivo del día: min(política, escalón, `ctx.limite`). */
  limiteEfectivo: number;
  importadosHoy: number;
  cupoRestante: number;
  seleccion: SeleccionLote[];
  excluidos: Record<string, number>;
  resumenCandidatos: ResumenCandidatos;
  lote?: Lote;
  mensaje: string;
}

export interface Contexto {
  ahora?: Date;
  limite?: number;
  clasificar?: Clasificador;
  /** Sólo pruebas/scripts: política en memoria en lugar del archivo. */
  politica?: Politica;
  categorias?: Category[];
  /** Prioridad de cada candidato (mayor = antes). Sólo reordena; nunca salta la política. */
  prioridad?: (c: Candidato) => number;
  /** Candidatos de otra procedencia verificada (motor comercial). Pasan por la MISMA política, puerta e importador. */
  fuente?: () => ReturnType<typeof calcularCandidatos>;
  /** Lote del motor comercial: su interruptor es `comercio.modo` + descubrimiento, y `CATALOG_AUTOIMPORT_ENABLED=false` lo detiene. */
  comercial?: boolean;
}

export const claveLoteDia = (ahora: Date) => `abast-${ahora.toISOString().slice(0, 10).replace(/-/g, '')}`;

/** Candidatos actuales (cálculo sin escribir) + el producto de caché de cada uno. */
export async function calcularCandidatos(ctx: Contexto = {}): Promise<{ candidatos: Candidato[]; resumen: ResumenCandidatos; cache: Map<string, Any>; clasificadorDisponible: boolean; sincronizadoEn: string | null }> {
  const snap = readAffiliateCatalog();
  const { clasificar, disponible } = ctx.clasificar ? { clasificar: ctx.clasificar, disponible: true } : await cargarClasificador();
  const productos = snap?.products ?? [];
  const historial = leerHistorial();
  const r = construirCandidatos(productos, readProductsFromFile(), {
    clasificar, sincronizadoEn: snap?.syncedAt ?? null, eliminados: loadDeletedSnapshot(), rechazados: leerRechazados(), correcciones: leerCorrecciones(),
    precioDeReferencia: (clave, precio) => precioDeReferencia(historial[clave], precio, ctx.ahora ?? new Date()),
  });
  const cache = new Map<string, Any>();
  r.candidatos.forEach((c, i) => cache.set(c.clave, productos[i] as Any));
  return { candidatos: r.candidatos, resumen: r.resumen, cache, clasificadorDisponible: disponible, sincronizadoEn: snap?.syncedAt ?? null };
}

/** Guarda los candidatos en `abastecimiento-candidatos.json` (para el panel). */
export function guardarCandidatos(candidatos: Candidato[], extra: Any = {}): void {
  escribirJson(ARCHIVO_CANDIDATOS, { generadoEn: new Date().toISOString(), ...extra, resumen: resumirCandidatos(candidatos), candidatos });
}

export { leerCandidatosGuardados };

/** Productos NUEVOS que han creado los lotes de abastecimiento aplicados en ese día. */
export function importadosEnDia(dia: string): number {
  return leerLotes()
    .filter((l) => l.origen === 'abastecimiento' && l.dia === dia && l.estado === 'aplicado')
    .reduce((n, l) => n + l.cambios.filter((c) => c.antes === null).length, 0);
}

function destinoDe(c: Candidato, categorias: Category[]): ImportTarget | null {
  if (!c.clasificacion?.categoriaId) return null;
  const cat = idEnCatalogo(c.clasificacion.categoriaId, categorias);
  const sub = c.clasificacion.subcategoriaId ? idEnCatalogo(c.clasificacion.subcategoriaId, categorias) : '';
  const conSub = resolveImportTarget({ categoryId: cat, subcategoryId: sub }, categorias);
  if (conSub.target) return conSub.target;
  return resolveImportTarget({ categoryId: cat }, categorias).target ?? null;
}

/**
 * Prepara (y, si TODO lo permite y `modo:'real'`, ejecuta) el lote del día.
 * En `simulacion` nunca escribe nada (ni catálogo, ni lotes, ni candidatos).
 */
export async function ejecutarLote(modo: 'simulacion' | 'real', ctx: Contexto = {}, actor = 'sistema'): Promise<PlanLote> {
  const ahora = ctx.ahora ?? new Date();
  const dia = ahora.toISOString().slice(0, 10);
  const clave = claveLoteDia(ahora);
  const cargada = ctx.politica ? { politica: ctx.politica, errores: [] as string[] } : cargarPolitica();
  const politica = cargada.politica;
  const categorias = ctx.categorias ?? getCategories();
  const { candidatos, resumen, cache } = ctx.fuente ? await ctx.fuente() : await calcularCandidatos(ctx);

  const importadosHoy = importadosEnDia(dia);
  const lecturaEstado = leerEstado();
  const numEscalon = Math.max(1, Math.min(lecturaEstado.estado.escalon.actual, politica.escalonMaximo, politica.escalones.length));
  const limiteEscalon = limiteDeEscalon(politica, numEscalon);
  const limite = Math.max(0, Math.min(ctx.limite ?? politica.limiteDiario, politica.limiteDiario, limiteEscalon));
  const cupoRestante = Math.max(0, limite - importadosHoy);

  // ── Selección ──
  const excluidos: Record<string, number> = {};
  const excluir = (m: string) => { excluidos[m] = (excluidos[m] ?? 0) + 1; };
  const porAmbito = new Map<string, number>();
  const seleccion: Array<SeleccionLote & { destino: ImportTarget; candidato: Candidato }> = [];
  // Determinista: prioridad (ventas verificadas) y, a igualdad, clave.
  const prio = new Map(candidatos.map((c) => [c.clave, ctx.prioridad ? Number(ctx.prioridad(c)) || 0 : 0]));
  const ordenados = [...candidatos].sort((a, b) => (prio.get(b.clave)! - prio.get(a.clave)!) || a.clave.localeCompare(b.clave));
  const diversidad = politica.calidad.porLote;
  const vendedorDe = (c: Candidato) => `${c.red}:${(c.anunciante || c.comercio || '').toLowerCase()}`;
  for (const c of ordenados) {
    const ev = evaluarCandidato(politica, c, ahora);
    if (!ev.admitido) { ev.motivos.forEach(excluir); continue; }
    const publicacion = motivosPublicacion(politica, c, ahora);
    if (publicacion.length) { publicacion.forEach(excluir); continue; }
    const destino = destinoDe(c, categorias);
    if (!destino) { excluir('categoria_no_existe_en_catalogo'); continue; }
    if (seleccion.length >= cupoRestante) { excluir('limite_diario'); continue; }
    const ambitos: Array<[string, number | undefined]> = [
      [`red:${c.red}`, politica.porRed[c.red]?.limiteDiario],
      [`categoria:${destino.categoryId}`, politica.porCategoria[c.clasificacion!.categoriaId!]?.limiteDiario],
      [`mercado:${c.mercado}`, c.mercado ? politica.porMercado[c.mercado]?.limiteDiario : undefined],
    ];
    if (ambitos.some(([k, lim]) => typeof lim === 'number' && (porAmbito.get(k) ?? 0) >= lim)) { excluir('limite_diario_del_ambito'); continue; }
    // Diversidad del lote (controles de calidad del integrador).
    const modelos = modelosDeTitulo(c.titulo);
    const mismoModelo = seleccion.filter((s) => titulosCasiIdenticos(s.titulo, c.titulo) || modelosDeTitulo(s.titulo).some((m) => modelos.includes(m))).length;
    if (mismoModelo >= diversidad.maxPorModelo) { excluir('lote_mismo_modelo_o_titulo'); continue; }
    if (seleccion.filter((s) => vendedorDe(s.candidato) === vendedorDe(c)).length >= diversidad.maxPorVendedor) { excluir('lote_mismo_vendedor'); continue; }
    const sub = destino.subcategoryId || destino.categoryId;
    if (seleccion.filter((s) => (s.destino.subcategoryId || s.destino.categoryId) === sub).length >= diversidad.maxPorSubcategoria) { excluir('lote_maximo_por_subcategoria'); continue; }
    ambitos.forEach(([k]) => porAmbito.set(k, (porAmbito.get(k) ?? 0) + 1));
    seleccion.push({ clave: c.clave, titulo: c.titulo, red: c.red, mercado: c.mercado, categoriaId: destino.categoryId, subcategoriaId: destino.subcategoryId ?? null, precio: c.precio, moneda: c.moneda, destino, candidato: c });
  }

  // ── Simulación con el motor (nunca escribe) ──
  const grupos = new Map<string, typeof seleccion>();
  for (const s of seleccion) {
    const k = `${s.destino.categoryId}|${s.destino.subcategoryId ?? ''}`;
    (grupos.get(k) ?? grupos.set(k, []).get(k)!).push(s);
  }
  let indice = 0;
  for (const grupo of grupos.values()) {
    const sim = processChunk({
      batchId: `${clave}-sim`, records: grupo.map((s) => registroDeImportacion(s.candidato, cache.get(s.clave) ?? {})),
      defaults: {}, dryRun: true, indexOffset: indice, target: grupo[0].destino, onlyNew: true,
    });
    sim.results.forEach((r, i) => { grupo[i].simulacion = r.outcome; grupo[i].motivosSimulacion = r.reasons; });
    indice += grupo.length;
  }

  const interruptorGlobal = ctx.comercial ? interruptorComercialActivo() : autoimportacionGlobalActiva();
  const bloqueos: string[] = [];
  if (!interruptorGlobal) bloqueos.push('interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED');
  if (!politica.autoimportacion) bloqueos.push('autoimportacion_desactivada_en_politica');
  if (!politica.autopublicacion) bloqueos.push('autopublicacion_desactivada_en_politica');
  if (cargada.errores.length) bloqueos.push('politica_con_errores');
  if (lecturaEstado.estado.parada.activa) bloqueos.push(lecturaEstado.legible ? 'parada_automatica_activa' : 'estado_ilegible');
  const plan: PlanLote = {
    clave, dia, modo, ejecutado: false, bloqueos,
    politica: { autoimportacion: politica.autoimportacion, autopublicacion: politica.autopublicacion, limiteDiario: politica.limiteDiario, interruptorGlobal, errores: cargada.errores },
    escalon: { numero: numEscalon, id: politica.escalones[numEscalon - 1]?.id ?? 'piloto', limiteDiario: limiteEscalon },
    limiteEfectivo: limite,
    importadosHoy, cupoRestante,
    seleccion: seleccion.map(({ destino: _d, candidato: _c, ...s }) => s),
    excluidos, resumenCandidatos: resumen,
    mensaje: '',
  };
  if (modo === 'simulacion') {
    plan.mensaje = `Simulación: ${seleccion.filter((s) => s.simulacion === 'created').length} producto(s) se crearían (cupo ${cupoRestante} de ${limite}). No se ha escrito nada.`;
    return plan;
  }

  // ── Ejecución real ──
  const existente = leerLote(clave);
  if (existente) {
    plan.lote = existente;
    plan.mensaje = existente.estado === 'aplicado' ? 'El lote de hoy ya se aplicó (idempotente): no se repite.' : `El lote de hoy está «${existente.estado}»: no se reaplica el mismo día.`;
    if (existente.estado !== 'aplicado') plan.bloqueos.push(`lote_del_dia_${existente.estado}`);
    return plan;
  }
  if (isBuildCatalogJobRunning() || isPipelineJobRunning()) bloqueos.push('otro_proceso_de_catalogo_en_marcha');
  if (bloqueos.length) {
    plan.mensaje = `No se importa nada: ${bloqueos.join(', ')}.`;
    return plan;
  }
  const enviar = seleccion.filter((s) => s.simulacion === 'created' || s.simulacion === 'review');
  const ts = ahora.toISOString();
  const lote: Lote = {
    clave, origen: 'abastecimiento', estado: 'aplicado', creadoEn: ts, actualizadoEn: ts, dia,
    candidatos: enviar.map((s) => s.clave), resultados: [], cambios: [], copias: [],
    auditoria: [{ en: ts, accion: 'aplicar', detalle: `${actor}: ${enviar.length} registro(s) enviados al motor (límite ${limite}, ya importados hoy ${importadosHoy})` }],
  };
  let n = 0;
  try {
    for (const [k, grupo] of grupos) {
      const registros = grupo.filter((s) => enviar.includes(s));
      if (!registros.length) continue;
      const antes = readProductsFromFile();
      const out = processChunk({
        batchId: `${clave}-${(n++).toString().padStart(2, '0')}`,
        records: registros.map((s) => registroDeImportacion(s.candidato, cache.get(s.clave) ?? {})),
        defaults: {}, dryRun: false, indexOffset: 0, target: registros[0].destino, onlyNew: true,
      });
      const ids = new Set(out.results.map((r) => r.productId).filter(Boolean) as string[]);
      lote.cambios.push(...calcularCambios(antes, readProductsFromFile(), (p: Product) => ids.has(p.id)));
      if (out.backup) lote.copias.push(out.backup);
      out.results.forEach((r, i) => lote.resultados.push({ clave: registros[i].clave, resultado: r.outcome, productId: r.productId, motivos: r.reasons }));
      lote.auditoria.push({ en: new Date().toISOString(), accion: 'escribir', detalle: `destino ${k}: ${out.results.map((r) => r.outcome).join(',')}` });
      // Registro tras CADA escritura: si el proceso muere aquí, lo escrito queda registrado y es reversible.
      guardarLote(lote);
    }
  } catch (error) {
    // Compensación: se deshace lo ya escrito por ESTE lote y se registra como fallido.
    lote.auditoria.push({ en: new Date().toISOString(), accion: 'error', detalle: String((error as Error)?.message ?? error) });
    guardarLote(lote);
    const rev = lote.cambios.length ? revertirLote(clave, 'compensacion') : null;
    const final = leerLote(clave) ?? lote;
    final.estado = 'fallido';
    guardarLote(final);
    plan.lote = final;
    plan.mensaje = `El lote falló y se deshizo lo escrito (${rev?.revertidos.length ?? 0} ficha(s)).`;
    return plan;
  }
  guardarLote(lote);
  plan.ejecutado = true;
  plan.lote = lote;
  plan.mensaje = `Lote aplicado: ${lote.cambios.filter((c: CambioProducto) => c.antes === null).length} ficha(s) nueva(s); ${lote.resultados.filter((r) => r.resultado === 'review').length} a la cola de revisión.`;
  return plan;
}
