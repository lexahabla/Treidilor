/**
 * TREIDILOR — API DE AUTOMATIZACIÓN · RESULTADO DEL MOTOR COMERCIAL (alcance `comercio:read`, SOLO LECTURA)
 * Lo que el Director necesita para consolidar un ciclo: identificador y fecha, estado, métricas del embudo, motivos de exclusión, publicados, incidencias, fuentes
 * y última pasada de mantenimiento. Solo LEE archivos de estado ya escritos por el motor (`comercio-estado.json`, `comercio-productos.json`, mantenimiento, fuentes):
 * NO importa `ejecutarCiclo` ni ninguna función que escriba, no llama a la red y no devuelve credenciales, enlaces de afiliado, precios de competidores ni datos personales.
 * Un archivo ilegible se declara (`estado: 'no_disponible'`), nunca se rellena.
 */
import { leerEstadoMotor, leerProductosComerciales, type Ejecucion } from './comercio/motor';
import { vistaMantenimiento } from './comercio/mantenimiento';
import { listaDeFuentes } from './comercio/fuentes';
import { cargarPolitica } from './abastecimiento/politica';

export const COMERCIO_SCHEMA = 'automation-comercio/1';
export const COMERCIO_LIMITS = { defaultCiclos: 3, maxCiclos: 10 } as const;
const txt = (v: unknown, n = 160): string => String(v ?? '').replace(/https?:\/\/\S+/gi, '[enlace]').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function resumenCiclo(e: Ejecucion) {
  const m = (e.metricas ?? {}) as Record<string, unknown>;
  return {
    id: txt(e.clave, 40), empezada: txt(e.empezada, 40), terminada: e.terminada ? txt(e.terminada, 40) : null, actor: txt(e.actor, 30), modo: e.modo === 'auto' ? 'auto' : 'dry',
    estado: !e.terminada ? 'en_curso_o_interrumpido' : (e.errores ?? []).length ? 'terminado_con_errores' : 'terminado',
    metricas: { consultas: num(m.consultas), filas: num(m.filas), descubiertos: num(m.descubiertos), investigados: num(m.enriquecidos), seleccionados: num(m.seleccionados), descartados: num(m.descartados), borradores: num(m.borradores), listos: num(m.listos), publicados: num(m.publicados), retirados: num(m.retirados), borradoresImportados: num(m.borradoresImportados) },
    publicacion: e.publicacion ? { mensaje: txt(e.publicacion.mensaje, 200), seleccionados: (e.publicacion.seleccion ?? []).length, motivosDeExclusion: Object.fromEntries(Object.entries(e.publicacion.excluidos ?? {}).slice(0, 30).map(([k, v]) => [txt(k, 80), num(v)])), publicados: (e.publicacion.productos ?? []).slice(0, 10).map((x) => txt(x, 80)) } : null,
    errores: (e.errores ?? []).slice(0, 10).map((x) => txt(x, 160)),
  };
}

export function readComercio(ciclos: number = COMERCIO_LIMITS.defaultCiclos, ahora = new Date()) {
  const faltas: string[] = [];
  let ejecuciones: Ejecucion[] = []; try { ejecuciones = leerEstadoMotor().ejecuciones; } catch { faltas.push('estado_del_motor'); }
  const registro = (() => { try { return Object.values(leerProductosComerciales()); } catch { faltas.push('registro_de_productos'); return []; } })();
  const porEstado: Record<string, number> = {}; for (const r of registro) porEstado[r.estado] = (porEstado[r.estado] ?? 0) + 1;
  const mant = (() => { try { return vistaMantenimiento(ahora); } catch { faltas.push('mantenimiento'); return null; } })();
  const fuentes = (() => { try { return listaDeFuentes().fuentes.map((f) => ({ id: txt(f.id, 40), nombre: txt(f.nombre, 80), estado: txt(f.estado, 40), incidencia: txt(f.incidencia, 140) })); } catch { faltas.push('fuentes'); return []; } })();
  const modo = (() => { try { return cargarPolitica().politica.comercio.modo; } catch { return null; } })();
  const u = mant?.ultima ?? null;
  return {
    modoDelMotor: modo,
    ciclos: ejecuciones.slice(-ciclos).reverse().map(resumenCiclo),
    registroPorEstado: porEstado,
    mantenimiento: u ? { id: txt(u.clave, 40), estado: txt(u.estado, 30), terminada: u.terminada ? txt(u.terminada, 40) : null, actor: txt(u.actor, 30), totales: u.totales, proxima: mant?.proxima ?? null } : null,
    fuentes,
    ...(faltas.length ? { noDisponible: faltas } : {}),
  };
}
