/**
 * ==============================================================================
 * TREIDILOR — VENTAS Y COMISIONES VERIFICADAS: PERSISTENCIA (SERVIDOR)
 * ==============================================================================
 * Archivo `ventas-afiliados.json` en el directorio de datos (volumen en
 * producción; nunca en git). Escritura atómica (temporal + rename) con copia
 * `.bak` de la versión anterior. Si el archivo existe pero está dañado NO se
 * sobrescribe (estado «danado»): el panel lo avisa y la importación se niega.
 *
 * La lectura/fusión/escritura de una importación es SÍNCRONA (sin `await`
 * entre leer y escribir), así dos importaciones simultáneas no se pisan.
 * ==============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { dataFile } from '../paths';
import { getCatalogProductsInterno } from '../catalog';
import { getOffers, type P } from '../catalogOffers';
import {
  MAX_IMPORTACIONES,
  almacenVacio,
  claveIdPlataforma,
  fusionarOperaciones,
  plataformaDeRed,
  type AlmacenVentas,
  type Importacion,
  type IndiceCatalogo,
} from './modelo';
import { analizarInforme, type OpcionesImportacion, type ResultadoAnalisis } from './importCsv';

export const ARCHIVO_VENTAS = 'ventas-afiliados.json';

export type EstadoArchivo = 'ok' | 'vacio' | 'danado';

export function rutaAlmacen(): string {
  return dataFile(ARCHIVO_VENTAS);
}

function esAlmacen(v: unknown): v is AlmacenVentas {
  const a = v as AlmacenVentas;
  return !!a && typeof a === 'object' && a.version === 1 && Array.isArray(a.operaciones) && Array.isArray(a.importaciones);
}

export function leerAlmacen(): { estado: EstadoArchivo; almacen: AlmacenVentas } {
  const ruta = rutaAlmacen();
  if (!fs.existsSync(ruta)) return { estado: 'vacio', almacen: almacenVacio() };
  try {
    const parsed = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    if (esAlmacen(parsed)) return { estado: 'ok', almacen: parsed };
  } catch {
    // cae a «danado»
  }
  return { estado: 'danado', almacen: almacenVacio() };
}

export function escribirAlmacen(almacen: AlmacenVentas): boolean {
  const ruta = rutaAlmacen();
  try {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    if (fs.existsSync(ruta)) fs.copyFileSync(ruta, `${ruta}.bak`);
    const tmp = `${ruta}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(almacen), 'utf8');
    fs.renameSync(tmp, ruta);
    return true;
  } catch (error) {
    console.error('[VentasAfiliados] No se pudo guardar el almacén:', error instanceof Error ? error.message : 'error');
    return false;
  }
}

/** Índice del catálogo para vincular ventas a fichas sólo por ids inequívocos. */
export function construirIndiceCatalogo(productos: P[] = getCatalogProductsInterno() as P[]): IndiceCatalogo {
  const porIdPlataforma = new Map<string, Set<string>>();
  const fichas = new Map<string, { id: string; titulo: string; categoria: string }>();
  const anadir = (plataforma: string, id: string | undefined, fichaId: string) => {
    if (!id) return;
    const k = claveIdPlataforma(plataformaDeRed(plataforma), id);
    const set = porIdPlataforma.get(k) ?? new Set<string>();
    set.add(fichaId);
    porIdPlataforma.set(k, set);
  };
  for (const p of productos) {
    fichas.set(p.id, { id: p.id, titulo: p.title, categoria: p.category ?? '' });
    if (p.asin) anadir('amazon', p.asin, p.id);
    try {
      for (const o of getOffers(p)) anadir(o.platform, o.externalId, p.id);
    } catch {
      // Una ficha con ofertas mal formadas no impide indexar las demás.
    }
  }
  return { porIdPlataforma, fichas };
}

export const huellaContenido = (texto: string) => createHash('sha256').update(texto, 'utf8').digest('hex');

export interface PlanImportacion {
  analisis: ResultadoAnalisis;
  huella: string;
  yaImportado: boolean;
  /** Importaciones previas sin ids que se solapan (riesgo de doble recuento). */
  solapes: Pick<Importacion, 'id' | 'nombreArchivo' | 'periodoDesde' | 'periodoHasta' | 'fecha'>[];
  nuevas: number;
  actualizadas: number;
  sinCambios: number;
  obsoletas: number;
  almacenResultante: AlmacenVentas | null;
  importacion: Importacion | null;
}

/** Calcula el efecto de importar sin escribir nada (vista previa y paso previo a guardar). */
export function planificarImportacion(
  almacen: AlmacenVentas,
  texto: string,
  opciones: OpcionesImportacion,
  meta: { nombreArchivo: string; usuario: string },
  ahora: Date,
): PlanImportacion {
  const ahoraISO = ahora.toISOString();
  const analisis = analizarInforme(texto, opciones, ahoraISO);
  const huella = huellaContenido(texto);
  const yaImportado = almacen.importaciones.some((i) => i.huella === huella && i.plataforma === opciones.plataforma);
  const vacio: PlanImportacion = { analisis, huella, yaImportado, solapes: [], nuevas: 0, actualizadas: 0, sinCambios: 0, obsoletas: 0, almacenResultante: null, importacion: null };
  if (!analisis.ok) return vacio;

  const solapes = analisis.sinIdTransaccion > 0 && analisis.periodoDesde && analisis.periodoHasta
    ? almacen.importaciones
      .filter((i) => i.plataforma === opciones.plataforma && i.origenInforme === opciones.presetId && i.huella !== huella && i.sinIdTransaccion > 0
        && i.periodoDesde && i.periodoHasta && i.periodoDesde <= analisis.periodoHasta! && i.periodoHasta >= analisis.periodoDesde!)
      .map(({ id, nombreArchivo, periodoDesde, periodoHasta, fecha }) => ({ id, nombreArchivo, periodoDesde, periodoHasta, fecha }))
    : [];

  const id = `imp-${ahora.getTime().toString(36)}-${huella.slice(0, 8)}`;
  const fusion = fusionarOperaciones(almacen.operaciones, analisis.operaciones, id, ahoraISO);
  const importacion: Importacion = {
    id,
    plataforma: opciones.plataforma,
    origenInforme: opciones.presetId,
    nombreArchivo: meta.nombreArchivo.slice(0, 160),
    huella,
    fecha: ahoraISO,
    usuario: meta.usuario.slice(0, 80),
    ...(analisis.periodoDesde ? { periodoDesde: analisis.periodoDesde } : {}),
    ...(analisis.periodoHasta ? { periodoHasta: analisis.periodoHasta } : {}),
    filas: analisis.filasDatos,
    nuevas: fusion.nuevas,
    actualizadas: fusion.actualizadas,
    sinCambios: fusion.sinCambios,
    obsoletas: fusion.obsoletas,
    rechazadas: analisis.rechazadas.length,
    duplicadasEnArchivo: analisis.duplicadasEnArchivo,
    sinIdTransaccion: analisis.sinIdTransaccion,
  };
  // El mismo informe otra vez no añade otra entrada al registro de importaciones.
  const importaciones = yaImportado && fusion.nuevas === 0 && fusion.actualizadas === 0
    ? almacen.importaciones
    : [...almacen.importaciones, importacion].slice(-MAX_IMPORTACIONES);
  return {
    analisis,
    huella,
    yaImportado,
    solapes,
    nuevas: fusion.nuevas,
    actualizadas: fusion.actualizadas,
    sinCambios: fusion.sinCambios,
    obsoletas: fusion.obsoletas,
    almacenResultante: { version: 1, operaciones: fusion.operaciones, importaciones },
    importacion,
  };
}
