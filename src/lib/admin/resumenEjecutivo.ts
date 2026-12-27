/**
 * ==============================================================================
 * TREIDILOR — RESUMEN EJECUTIVO DEL PANEL (solo lectura)
 * ==============================================================================
 * Agrega lo que ya registran los módulos existentes; no guarda nada, no lanza ciclos, no consume llamadas externas y no crea ninguna base
 * paralela. Cada indicador lleva su definición, su fuente y la fecha del dato. Si una fuente falla, esa tarjeta dice «No disponible» y el resto
 * sigue. Las cifras de registros DISTINTOS nunca se suman entre sí:
 *   · «En la tienda»: fichas de products.json servidas al público (getCatalogProducts).
 *   · «Registro del motor comercial» (comercio-productos.json): estados DISCOVERED/RESEARCHED/SELECTED/DRAFT/READY/PUBLISHED/REJECTED/ERROR.
 *     PUBLISHED = publicadas por el motor; es un subconjunto de la tienda, no su total.
 *   · «Borradores del motor» (comercio-borradores.json): descubiertos admisibles a los que aún les faltan datos para publicarse; viven FUERA de
 *     products.json y no son los DRAFT del registro anterior (esos son fichas del registro con campos pendientes).
 *   · «Candidatos del abastecimiento» (abastecimiento-candidatos.json): válido / revisión / descartado / publicado, de la última generación.
 * ==============================================================================
 */
import { estadoComercial } from '../comercial/seleccion';
import { leerAjustes } from '../comercial/ajustes';
import { buildPublicHome } from '../homeLayout/public';
import { getCatalogProducts } from '../catalog';
import { getAnalyticsEvents } from '../analytics';
import { leerBorradores, leerEstadoMotor, leerProductosComerciales, proximaEjecucion, type EstadoComercial } from '../comercio/motor';
import { vistaMantenimiento } from '../comercio/mantenimiento';
import { listaDeFuentes } from '../comercio/fuentes';
import { ANUNCIANTES } from '../comercio/anunciantes';
import { anuncianteActivo } from '../comercio/autorizaciones';
import { cargarPolitica } from '../abastecimiento/politica';
import { leerEstado } from '../abastecimiento/estado';
import { leerCandidatosGuardados } from '../abastecimiento/almacen';
import { resumirCandidatos } from '../abastecimiento/candidatos';
import { leerLotes } from '../abastecimiento/registroLotes';
import { leerAlmacen } from '../ventasAfiliados/store';
import { calcularRendimiento } from '../campanas/rendimiento';
import { leerCampanas } from '../campanas/campanas';
import { leerDocumento } from '../editorial/articulos';
import { resolverCatalogo } from '../editorial/resolver';

export type Disponibilidad = 'ok' | 'sin_datos' | 'no_disponible';
export interface Dato { etiqueta: string; valor: number | string | null; definicion: string; fuente: string; actualizadoEn?: string | null; nota?: string }
export interface Bloque { id: string; titulo: string; estado: Disponibilidad; enlace?: { href: string; texto: string }; datos: Dato[]; listas?: Array<{ titulo: string; filas: Array<[string, number | string]> }>; aviso?: string }

const seguro = (id: string, titulo: string, fn: () => Omit<Bloque, 'id' | 'titulo' | 'estado'> & { estado?: Disponibilidad }): Bloque => {
  try { const b = fn(); return { id, titulo, estado: b.estado ?? 'ok', ...b }; }
  catch { return { id, titulo, estado: 'no_disponible', datos: [], aviso: 'No disponible: la fuente no respondió. El resto del resumen no se ve afectado.' }; }
};
const contar = <T,>(xs: T[], clave: (x: T) => string): Record<string, number> => xs.reduce<Record<string, number>>((o, x) => { const k = clave(x); o[k] = (o[k] ?? 0) + 1; return o; }, {});
const filas = (o: Record<string, number>): Array<[string, number]> => Object.entries(o).sort((a, b) => b[1] - a[1]);
const maxIso = (xs: Array<string | null | undefined>): string | null => { const v = xs.filter((x): x is string => Boolean(x) && Number.isFinite(Date.parse(String(x)))).sort(); return v.at(-1) ?? null; };

export const ESTADOS_REGISTRO: Record<EstadoComercial, string> = {
  DISCOVERED: 'Descubierto', RESEARCHED: 'Investigado (completo, aún no seleccionado)', SELECTED: 'Seleccionado', DRAFT: 'Registro con datos pendientes', READY: 'Listo para publicar', PUBLISHED: 'Publicado por el motor', REJECTED: 'Descartado', ERROR: 'Con error',
};

export interface ResumenEjecutivo { generadoEn: string; bloques: Bloque[]; incidencias: Array<{ origen: string; texto: string; enlace?: string }> }

export function construirResumen(ahora = new Date()): ResumenEjecutivo {
  const incidencias: ResumenEjecutivo['incidencias'] = [];
  const bloques: Bloque[] = [];

  bloques.push(seguro('portada-comercial', 'Portada y ranking comercial', () => {
    const e = estadoComercial();
    const aj = leerAjustes();
    let enPortada: number | string = 'Portada anterior (sin diseño activo)', historias = 0;
    try {
      const h = buildPublicHome();
      if (h.mode === 'layout') { enPortada = new Set([...h.top, ...h.bottom].flatMap((b) => b.productIds)).size; historias = h.stories.length; }
    } catch { /* se informa como no disponible */ }
    const motivos = Object.entries(e.exclusiones).sort((a, b) => b[1] - a[1]);
    const ETQ: Record<string, string> = { precio_sin_verificar: 'Precio sin verificar', precio_caducado: 'Verificación de más de 14 días', oferta_en_duda: 'Oferta en duda (incidencia abierta)', sin_precio: 'Sin precio', descripcion_corta: 'Descripción corta', descripcion_no_espanol: 'Descripción no está en español', sin_imagen: 'Sin imagen', agotado: 'Agotado', sin_vendedor: 'Sin vendedor', enlace_no_afiliado: 'Enlace sin afiliación reconocible', enlace_atribucion_incompleta: 'Enlace de eBay con la atribución incompleta', enlace_no_corresponde: 'El enlace no lleva al anuncio de la ficha', enlace_inactivo: 'Enlace no activo', sin_categoria: 'Sin categoría', retirado: 'Retirado', sin_titulo: 'Sin título', duplicado: 'Duplicado' };
    return {
      enlace: { href: '/upayp1b4/resumen#ajustes-comerciales', texto: 'Ajustes de portada y ranking' },
      datos: [
        { etiqueta: 'Productos comerciales válidos (PCV)', valor: e.elegibles, definicion: 'Productos que cumplen TODO el criterio único: imagen, descripción en español, precio verificado en los últimos 14 días, stock no negativo, enlace de afiliación activo, vendedor y categoría, sin duplicado. Es el único filtro de portada, historias y ranking.', fuente: 'comercial/elegibilidad.ts', actualizadoEn: e.generadoEn },
        { etiqueta: 'Productos distintos en la portada', valor: enPortada, definicion: 'Productos distintos que la portada pública pinta ahora (suma de bloques y relleno por ranking). Objetivo configurado: ' + aj.objetivoPortada + '. Nunca se rellena con productos no válidos.', fuente: 'homeLayout/public.ts · composeHome' },
        { etiqueta: 'Historias activas', valor: historias, definicion: 'Historias que se muestran (editor + automáticas por categoría con al menos ' + aj.minimoHistoria + ' PCV).', fuente: 'home-stories.json + ranking' },
        { etiqueta: 'Productos con señal de demanda', valor: e.demanda.size, definicion: 'Productos con sesiones independientes (vistas de ficha o salidas al vendedor) en los últimos ' + aj.ventanaDias + ' días; excluye panel, servidor y duplicados.', fuente: 'analytics.json' },
      ],
      listas: [
        { titulo: 'PCV por categoría raíz', filas: filas(e.porRaiz) },
        { titulo: 'Por qué se excluyen (un producto puede sumar en varios motivos)', filas: motivos.map(([k, v]) => [ETQ[k] ?? k, v] as [string, number]) },
      ],
    };
  }));

  bloques.push(seguro('catalogo', 'Catálogo', () => {
    const tienda = getCatalogProducts().length;
    const registro = Object.values(leerProductosComerciales());
    const porEstado = contar(registro, (r) => r.estado);
    const borradores = Object.values(leerBorradores());
    const guardados = leerCandidatosGuardados();
    const cand = guardados ? resumirCandidatos(guardados.candidatos) : null;
    const importados = leerLotes().filter((l) => l.origen === 'abastecimiento' && l.estado === 'aplicado').reduce((n, l) => n + l.cambios.filter((c) => c.antes === null).length, 0);
    return {
      enlace: { href: '/upayp1b4?section=products', texto: 'Abrir el catálogo' },
      datos: [
        { etiqueta: 'Productos en la tienda', valor: tienda, definicion: 'Fichas públicas del catálogo (sin retiradas ni duplicados ocultos).', fuente: 'products.json · getCatalogProducts', actualizadoEn: ahora.toISOString() },
        { etiqueta: 'Publicados por el motor comercial', valor: porEstado.PUBLISHED ?? 0, definicion: 'Registros del motor en estado PUBLISHED. Son un subconjunto de la tienda: el resto entró por otras vías (importaciones, altas manuales o el abastecimiento).', fuente: 'comercio-productos.json', actualizadoEn: leerEstadoMotor().ejecuciones.at(-1)?.terminada ?? null },
        { etiqueta: 'Importados por el abastecimiento', valor: importados, definicion: 'Fichas nuevas creadas por lotes aplicados del abastecimiento.', fuente: 'abastecimiento-lotes.json' },
        { etiqueta: 'Borradores del motor', valor: borradores.length, definicion: 'Descubiertos admisibles a los que aún les faltan datos obligatorios; están fuera de products.json. No se suman a los demás registros.', fuente: 'comercio-borradores.json', actualizadoEn: maxIso(borradores.map((b) => b.actualizadoEn)) },
      ],
      listas: [
        { titulo: 'Registro del motor comercial por estado (cada estado por separado)', filas: filas(porEstado).map(([k, v]) => [`${ESTADOS_REGISTRO[k as EstadoComercial] ?? k} (${k})`, v] as [string, number]) },
        { titulo: 'Borradores del motor por red', filas: filas(contar(borradores, (b) => b.red || 'sin red')) },
        ...(cand ? [{ titulo: `Candidatos del abastecimiento (generados ${guardados?.generadoEn?.slice(0, 16).replace('T', ' ') ?? '—'} UTC)`, filas: filas(cand.porEstado) }] : []),
      ],
      aviso: 'Pendientes de validación: no existe un único contador. Son tres cosas distintas — registros del motor «RESEARCHED/DRAFT», borradores del motor y candidatos en «revisión» del abastecimiento — y se muestran por separado. La clasificación unificada queda pendiente.',
    };
  }));

  bloques.push(seguro('comercial', 'Actividad comercial', () => {
    const ult = leerEstadoMotor().ejecuciones.at(-1) ?? null;
    const prox = proximaEjecucion(ahora);
    const motor = leerEstado().estado;
    if (ult?.errores?.length) incidencias.push({ origen: 'Ciclo comercial', texto: `El último ciclo (${ult.clave}) registró ${ult.errores.length} error(es): ${String(ult.errores[0]).slice(0, 120)}`, enlace: '/upayp1b4/abastecimiento' });
    if (motor.parada?.activa) incidencias.push({ origen: 'Motor', texto: 'El motor está en parada de emergencia.', enlace: '/upayp1b4/abastecimiento' });
    const m = ult?.metricas;
    return {
      estado: ult ? 'ok' : 'sin_datos',
      enlace: { href: '/upayp1b4/abastecimiento', texto: 'Abrir Abastecimiento' },
      datos: [
        { etiqueta: 'Último ciclo', valor: ult ? `${ult.clave} · ${ult.actor} · ${ult.modo}` : null, definicion: 'Última ejecución del motor comercial registrada.', fuente: 'comercio-estado.json', actualizadoEn: ult?.terminada ?? ult?.empezada ?? null },
        { etiqueta: 'Estado de la última ejecución', valor: ult ? (ult.terminada ? (ult.errores.length ? 'Terminó con errores' : 'Terminó correctamente') : 'En curso o interrumpida') : null, definicion: 'Terminada = tiene fecha de fin; los errores son los registrados por el propio ciclo.', fuente: 'comercio-estado.json' },
        { etiqueta: 'Próximo ciclo programado', valor: prox ?? 'Sin programar (motor desactivado)', definicion: 'Hora calculada por el programador con la política vigente.', fuente: 'programador · política' },
        ...(m ? [
          { etiqueta: 'Consultas / filas leídas', valor: `${m.consultas} / ${m.filas}`, definicion: 'Búsquedas y filas de ofertas procesadas en el último ciclo.', fuente: 'comercio-estado.json' },
          { etiqueta: 'Descubiertos · investigados · seleccionados', valor: `${m.descubiertos} · ${m.enriquecidos} · ${m.seleccionados}`, definicion: 'Embudo del último ciclo.', fuente: 'comercio-estado.json' },
          { etiqueta: 'Borradores · listos · publicados', valor: `${m.borradores} · ${m.listos} · ${m.publicados}`, definicion: 'Resultado del último ciclo (publicados = fichas nuevas publicadas en esa ejecución).', fuente: 'comercio-estado.json' },
        ] : []),
      ],
      ...(ult?.publicacion?.mensaje ? { aviso: `Resultado: ${ult.publicacion.mensaje}` } : {}),
    };
  }));

  bloques.push(seguro('mantenimiento', 'Mantenimiento', () => {
    const v = vistaMantenimiento(ahora); const u = v.ultima;
    const humanas = u?.totales?.humano ?? 0;
    if (humanas > 0) incidencias.push({ origen: 'Mantenimiento', texto: `${humanas} hallazgo(s) requieren intervención humana (${u?.clave}).`, enlace: '/upayp1b4/abastecimiento' });
    return {
      estado: u ? 'ok' : 'sin_datos',
      enlace: { href: '/upayp1b4/abastecimiento', texto: 'Ver el detalle en Abastecimiento' },
      datos: [
        { etiqueta: 'Última ejecución', valor: u ? `${u.clave} · ${u.actor}` : null, definicion: 'Última pasada de mantenimiento no omitida.', fuente: 'comercio-mantenimiento.json', actualizadoEn: u?.terminada ?? u?.empezada ?? null },
        { etiqueta: 'Estado', valor: u?.estado ?? null, definicion: 'completa, parcial (alguna tarea falló) o interrumpida.', fuente: 'comercio-mantenimiento.json' },
        { etiqueta: 'Incidencias detectadas', valor: u ? Object.values(u.totales).reduce((a: number, b) => a + Number(b), 0) : null, definicion: 'Suma de hallazgos de todas las clases (detectado, corrección segura, investigar, humano).', fuente: 'comercio-mantenimiento.json' },
        { etiqueta: 'Requieren intervención humana', valor: u ? humanas : null, definicion: 'Hallazgos de clase «humano»: el sistema no los corrige solo.', fuente: 'comercio-mantenimiento.json' },
        { etiqueta: 'Próxima ejecución', valor: v.proxima, definicion: 'Hora diaria del mantenimiento.', fuente: 'programador' },
      ],
    };
  }));

  bloques.push(seguro('fuentes', 'Fuentes', () => {
    const { fuentes } = listaDeFuentes(); const { politica } = cargarPolitica();
    for (const f of fuentes) if (f.estado !== 'OPERATIVA' && f.incidencia && f.estado !== 'DESACTIVADA') incidencias.push({ origen: `Fuente ${f.nombre}`, texto: `${f.estado}: ${f.incidencia.slice(0, 140)}`, enlace: '/upayp1b4/abastecimiento' });
    return {
      enlace: { href: '/upayp1b4/abastecimiento', texto: 'Abrir Abastecimiento' },
      datos: [
        { etiqueta: 'Fuentes operativas', valor: fuentes.filter((f) => f.estado === 'OPERATIVA').length, definicion: 'Estado OPERATIVA: conectadas y sin incidencia. Una fuente desactivada o pendiente de configuración o adhesión no cuenta.', fuente: 'comercio-fuentes.json · fuentes.ts' },
        { etiqueta: 'Fuentes registradas', valor: fuentes.length, definicion: 'Todas las conocidas por el motor.', fuente: 'fuentes.ts' },
      ],
      listas: [
        { titulo: 'Estado de cada fuente', filas: fuentes.map((f) => [f.nombre, f.estado + (f.incidencia ? ` — ${f.incidencia.slice(0, 90)}` : '')] as [string, string]) },
        { titulo: 'Anunciantes de Awin: participación en el motor', filas: ANUNCIANTES.map((a) => [a.nombre, a.requiereAutorizacion ? (anuncianteActivo(a, politica) ? 'Activo (adhesión y permiso registrados)' : 'INACTIVO — pendiente de adhesión o permiso de contenido') : 'Activo'] as [string, string]) },
      ],
    };
  }));

  bloques.push(seguro('trafico', 'Tráfico y actividad (últimos 30 días)', () => {
    const r = calcularRendimiento(getAnalyticsEvents(), resolverCatalogo(ahora), { desde: new Date(ahora.getTime() - 30 * 86_400_000), ahora });
    const imp = r.campanas.reduce((n, c) => n + c.impresiones, 0); const clk = r.campanas.reduce((n, c) => n + c.clics, 0);
    const gv = r.guias.reduce((n, g) => n + g.visitas, 0); const gc = r.guias.reduce((n, g) => n + g.clicsEnTienda, 0);
    return {
      enlace: { href: '/upayp1b4/trafico-ventas/', texto: 'Abrir Tráfico y ventas' },
      datos: [
        { etiqueta: 'Visitas a fichas', valor: r.fichas.visitas, definicion: 'Vistas de fichas hechas en navegador, sin panel, sin rastreadores y sin recargas de la misma sesión en 30 min.', fuente: 'analytics.json' },
        { etiqueta: 'Clics de afiliación', valor: r.fichas.clicsAfiliados, definicion: 'Salidas hacia la tienda (válidas). Un clic no es una venta.', fuente: 'analytics.json · /api/redirect' },
        { etiqueta: 'CTR de afiliación', valor: r.fichas.ctr === null ? 'Sin visitas' : `${r.fichas.ctr} %`, definicion: 'Clics afiliados válidos / visitas a fichas × 100.', fuente: 'calculado' },
        { etiqueta: 'Banners: impresiones · clics', valor: `${imp} · ${clk}`, definicion: 'Eventos de campaña, distintos de los clics afiliados.', fuente: 'analytics.json' },
        { etiqueta: 'Guías: visitas · clics a tienda', valor: `${gv} · ${gc}`, definicion: 'Visitas a /guias/* y clics en enlaces de tienda dentro de guías.', fuente: 'analytics.json' },
      ],
      aviso: 'Son métricas de actividad, no de ventas: las ventas y comisiones solo existen cuando se importan de las redes.',
    };
  }));

  bloques.push(seguro('comisiones', 'Comisiones', () => {
    const { estado, almacen } = leerAlmacen();
    if (estado === 'danado') return { estado: 'no_disponible' as const, datos: [], aviso: 'No disponible: el archivo de ventas de afiliados está dañado.' };
    if (!almacen.operaciones.length) return { estado: 'sin_datos' as const, enlace: { href: '/upayp1b4/trafico-ventas/', texto: 'Importar informes de ventas' }, datos: [{ etiqueta: 'Comisiones confirmadas', valor: 'Sin datos importados', definicion: 'No hay informes de ventas de afiliados importados; esto NO significa que no haya habido comisiones.', fuente: 'ventas-afiliados.json' }] };
    const conf = almacen.operaciones.filter((o) => (o.estado === 'aprobada' || o.estado === 'pagada') && typeof o.comision === 'number');
    const porMoneda = conf.reduce<Record<string, number>>((o, x) => { o[x.moneda] = Math.round(((o[x.moneda] ?? 0) + (x.comision ?? 0)) * 100) / 100; return o; }, {});
    return {
      enlace: { href: '/upayp1b4/trafico-ventas/', texto: 'Ver ventas de afiliados' },
      datos: [
        { etiqueta: 'Comisiones confirmadas (aprobadas o pagadas)', valor: Object.keys(porMoneda).length ? Object.entries(porMoneda).map(([m, v]) => `${v.toFixed(2)} ${m}`).join(' · ') : 'Ninguna confirmada en lo importado', definicion: 'Suma de comisiones con estado aprobada o pagada, por moneda, solo de lo importado.', fuente: 'ventas-afiliados.json', actualizadoEn: maxIso(almacen.importaciones.map((i) => i.fecha)) },
        { etiqueta: 'Operaciones importadas', valor: almacen.operaciones.length, definicion: 'Operaciones de los informes importados (cualquier estado).', fuente: 'ventas-afiliados.json' },
      ],
    };
  }));

  // Contenido editorial y campañas: incidencias que requieren a una persona.
  try {
    const rev = leerDocumento().articulos.filter((a) => a.estado === 'revision' && (a.avisos?.length ?? 0) > 0);
    if (rev.length) incidencias.push({ origen: 'Guías', texto: `${rev.length} guía(s) devuelta(s) a revisión por el mantenimiento.`, enlace: '/upayp1b4/editorial' });
    const pau = leerCampanas().campanas.filter((c) => c.estado === 'pausada').length;
    if (pau) incidencias.push({ origen: 'Campañas', texto: `${pau} campaña(s) pausada(s).`, enlace: '/upayp1b4/campanas' });
  } catch { /* sin editorial ni campañas */ }

  return { generadoEn: ahora.toISOString(), bloques, incidencias };
}
