/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · ALMACÉN DE ARCHIVOS (escritura atómica + .bak)
 * ==============================================================================
 * Mismo patrón que `jsonStore.ts` (temporal + rename, lectura tolerante) y,
 * además, copia `.bak` del contenido ANTERIOR antes de cada sustitución (lo
 * pide el contrato para los tres archivos nuevos del abastecimiento).
 * Las rutas se resuelven en cada llamada con `dataFile` (TRADYLOR_DATA_DIR).
 * ==============================================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { dataFile } from '../paths';
import type { Candidato } from './tipos';

export const ARCHIVO_CANDIDATOS = 'abastecimiento-candidatos.json';
export const ARCHIVO_LOTES = 'abastecimiento-lotes.json';
export const ARCHIVO_POLITICA = 'abastecimiento-politica.json';

/** Lee un JSON; devuelve `porDefecto` si no existe o está roto (intenta el `.bak`). */
export function leerJson<T>(nombre: string, porDefecto: T): T {
  const ruta = dataFile(nombre);
  for (const candidato of [ruta, `${ruta}.bak`]) {
    try {
      if (!fs.existsSync(candidato)) continue;
      return JSON.parse(fs.readFileSync(candidato, 'utf-8')) as T;
    } catch {
      // JSON truncado: se prueba la copia anterior.
    }
  }
  return porDefecto;
}

/** Escritura atómica con `.bak` del contenido anterior. Lanza si no se pudo escribir. */
export function escribirJson(nombre: string, datos: unknown): void {
  const ruta = dataFile(nombre);
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const tmp = `${ruta}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(datos, null, 2), 'utf-8');
  if (fs.existsSync(ruta)) fs.copyFileSync(ruta, `${ruta}.bak`);
  fs.renameSync(tmp, ruta);
}

/** Candidatos guardados por la última generación (null si no hay archivo). */
export function leerCandidatosGuardados(): { generadoEn: string | null; candidatos: Candidato[] } | null {
  const raw = leerJson<{ generadoEn?: string; candidatos?: Candidato[] } | null>(ARCHIVO_CANDIDATOS, null);
  return raw && Array.isArray(raw.candidatos) ? { generadoEn: raw.generadoEn ?? null, candidatos: raw.candidatos } : null;
}
