/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · FEEDS DE LOS ANUNCIANTES DECLARADOS
 * ==============================================================================
 * A partir del Create-a-Feed ya configurado (misma clave y columnas) se pide el
 * feed COMPLETO de cada anunciante declarado, sin filtro de marcas. Una descarga
 * al día como máximo; la copia se reutiliza. Si falla no se reintenta ese día, y
 * una copia con más de 3 días no se usa. La clave nunca se imprime ni se guarda.
 * ==============================================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { dataFile } from '../paths';
import { getMergedCredentialValues } from '../networks/credentials';
import { parseFeedText } from '../networks/connectors/awin';
import { ANUNCIANTES, type Anunciante } from './anunciantes';

const HORAS_VIGENCIA = 20;
const DIAS_MAXIMOS = 3;
const MAX_FILAS = 8_000;
const MAX_BYTES = 40_000_000;

interface Copia { descargadoEn: string; intentoFallidoEn?: string; filas: Array<Record<string, string>> }

const archivo = (a: Anunciante) => dataFile(path.join('comercio-feeds', `${a.id}.json`));
const leer = (a: Anunciante): Copia | null => { try { const j = JSON.parse(fs.readFileSync(archivo(a), 'utf-8')); return Array.isArray(j?.filas) ? j : null; } catch { return null; } };
function guardar(a: Anunciante, c: Copia): void {
  fs.mkdirSync(path.dirname(archivo(a)), { recursive: true });
  fs.writeFileSync(`${archivo(a)}.tmp`, JSON.stringify(c), 'utf-8');
  fs.renameSync(`${archivo(a)}.tmp`, archivo(a));
}

/** URL del feed de un anunciante derivada del Create-a-Feed configurado: sólo cambian los segmentos `fid` y `bid`. */
export function urlDeAnunciante(base: string, feedId: string): string | null {
  if (!/^https:\/\/productdata\.awin\.com\/datafeed\/download\/apikey\/[^/]+\//.test(base) || !/\/fid\/[^/]+/.test(base) || !/^\d+$/.test(feedId)) return null;
  return base.replace(/\/fid\/[^/]+/, `/fid/${feedId}`).replace(/\/bid\/[^/]+/, '');
}

/** Filas de los feeds YA guardados, sin descargar nada (para revisiones sin consumo de llamadas). */
export function filasEnCopia(anunciantes: Anunciante[] = ANUNCIANTES): Array<Record<string, string>> {
  return anunciantes.flatMap((a) => (a.feedId ? leer(a)?.filas ?? [] : []));
}

export interface ResultadoFeeds { filas: Array<Record<string, string>>; descargas: number; avisos: string[] }

export async function filasDeAnunciantes(opts: { ahora?: Date; fetchImpl?: typeof fetch; urlBase?: string; anunciantes?: Anunciante[] } = {}): Promise<ResultadoFeeds> {
  const ahora = opts.ahora ?? new Date();
  const base = opts.urlBase ?? String(getMergedCredentialValues('awin').feedUrl ?? process.env.AWIN_FEED_URL ?? '');
  const out: ResultadoFeeds = { filas: [], descargas: 0, avisos: [] };
  const hace = (iso: string | undefined) => (iso ? (ahora.getTime() - Date.parse(iso)) / 3_600_000 : Infinity);
  for (const a of opts.anunciantes ?? ANUNCIANTES) {
    if (!a.feedId) { out.avisos.push(`${a.nombre}: sin feed declarado (pendiente de adhesión)`); continue; }
    let copia = leer(a);
    if (hace(copia?.descargadoEn) >= HORAS_VIGENCIA && hace(copia?.intentoFallidoEn) >= HORAS_VIGENCIA) {
      const url = urlDeAnunciante(base, a.feedId);
      try {
        if (!url) throw new Error('no hay un Create-a-Feed configurado del que derivar la URL');
        const r = await (opts.fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(90_000) });
        out.descargas += 1;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        let b = Buffer.from(await r.arrayBuffer());
        if (b[0] === 0x1f && b[1] === 0x8b) b = zlib.gunzipSync(b, { maxOutputLength: MAX_BYTES });
        if (b.length > MAX_BYTES) throw new Error('feed demasiado grande');
        const filas = parseFeedText(b.toString('utf-8')).slice(0, MAX_FILAS);
        if (!filas.length) throw new Error('feed vacío');
        copia = { descargadoEn: ahora.toISOString(), filas };
        guardar(a, copia);
      } catch (error) {
        const motivo = String((error as Error).message).replace(/apikey\/[^/\s]+/g, 'apikey/[oculta]').slice(0, 100);
        out.avisos.push(`${a.nombre}: ${motivo}`);
        copia = { descargadoEn: copia?.descargadoEn ?? '', intentoFallidoEn: ahora.toISOString(), filas: copia?.filas ?? [] };
        guardar(a, copia);
      }
    }
    if (copia && copia.filas.length && hace(copia.descargadoEn) < DIAS_MAXIMOS * 24) out.filas.push(...copia.filas);
    else out.avisos.push(`${a.nombre}: sin feed utilizable`);
  }
  return out;
}
