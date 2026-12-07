/**
 * TREIDILOR — identidad de anuncio y de vendedor de una ficha. La usan la cobertura y la visibilidad de subcategorías.
 * La ficha sólo guarda la plataforma como comercio: la tienda real es la del candidato con el mismo anuncio, si se conoce.
 */
import fs from 'node:fs';
import { dataFile } from '../paths';
import { normalizeSourceId } from '../offerIdentity';

type Any = Record<string, any>;

export const anuncioDe = (sourceId: unknown): string => normalizeSourceId(String(sourceId ?? '').replace(/^AE-/i, ''));

export function tiendasDe(candidatos: Array<Any>): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of candidatos) if (c.comercio || c.anunciante) m.set(anuncioDe(c.sourceId), String(c.comercio || c.anunciante).trim().toLowerCase());
  return m;
}

let cache: { sello: string; tiendas: Map<string, string> } | null = null;
/** Tiendas de los candidatos guardados. Se relee sólo cuando cambia el archivo (lo consulta cada página pública). */
export function tiendasConocidas(): Map<string, string> {
  const ruta = dataFile('abastecimiento-candidatos.json');
  try {
    const st = fs.statSync(ruta);
    const sello = `${st.mtimeMs}:${st.size}`;
    if (cache?.sello !== sello) cache = { sello, tiendas: tiendasDe(JSON.parse(fs.readFileSync(ruta, 'utf-8')).candidatos ?? []) };
    return cache!.tiendas;
  } catch {
    return new Map();
  }
}

export function vendedorDe(p: Any, tiendas: Map<string, string>): string {
  return tiendas.get(anuncioDe(p.sourceId)) ?? String(p.merchant ?? p.network ?? '').trim().toLowerCase();
}
