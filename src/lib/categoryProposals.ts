/**
 * ==============================================================================
 * TREIDILOR — PROPUESTAS DE CATEGORÍA PARA FICHAS SIN CATEGORÍA (C1 del Agente 04)
 * ==============================================================================
 * Función PURA y de solo lectura: dadas las fichas y las categorías (raíz + subcategorías) propone, para cada ficha SIN categoría, una categoría existente con un nivel de
 * confianza y las evidencias que la respaldan. NO inventa categorías, NO escribe nada y NO decide: aplicar una propuesta es un cambio de catálogo que aprueba el propietario.
 *
 * Evidencias (de más a menos fuerte): rutas/migas de categoría guardadas en `extra` (claves con «categor», «crumb», «path»), título/marca/etiquetas, descripción corta y las
 * FICHAS VECINAS ya categorizadas de la misma marca (corrobora o contradice). Las palabras clave son las de las propias categorías (mismas reglas que el importador:
 * palabras de ≥3 caracteres, aquí con límites de palabra para no acertar por sílabas, p. ej. «tw» dentro de «network»).
 *
 * Confianza: `alta` (ruta de categoría inequívoca, o puntuación alta con margen claro), `media` (ganadora clara), `baja` (una sola señal débil),
 * `ambigua` (empate o evidencias contradictorias → se listan los candidatos), `sin_evidencia` (ninguna palabra clave: no se propone nada).
 * ==============================================================================
 */

import type { Category } from './categories';

type Any = Record<string, any>;
export type Confidence = 'alta' | 'media' | 'baja' | 'ambigua' | 'sin_evidencia';

export interface CategoryCandidate { categoryId: string; name: string; score: number }
export interface CategoryProposal {
  id: string;
  title: string;
  confidence: Confidence;
  proposal: { categoryId: string; name: string; subcategoryId: string | null; subcategoryName: string | null } | null;
  score: number;
  candidates: CategoryCandidate[];
  evidence: string[];
}

const fold = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const W_PATH = 4; const W_TITLE = 2; const W_DESC = 1;

/**
 * Palabras GENÉRICAS de accesorio: nunca bastan por sí solas para decidir una categoría (un «adaptador» o un «cable» no es un portátil ni un reloj). Se ignoran como evidencia.
 */
const GENERIC_WORDS = new Set(['adaptador', 'cable', 'cargador', 'otg', 'usb', 'conector', 'hub']);
/** Sustantivo principal de ACCESORIO en el título: en estas fichas los dispositivos nombrados tras «para / compatible con» indican compatibilidad, no el tipo de producto. */
const ACCESSORY_HEAD = /(?<![a-z0-9])(adaptador|cable|cargador|otg|hub|funda|protector|soporte|correa|base de carga|dock|repuesto|conector)(?:s|es)?(?![a-z0-9])/;
export const isAccessoryTitle = (title: unknown): boolean => ACCESSORY_HEAD.test(fold(title));

const hasCategory = (p: Any): boolean => String(p.category ?? '').trim() !== '' || String(p.category_id ?? '').trim() !== '';

/** Textos de categoría guardados dentro de `extra` (claves «categor*», «crumb*», «path*»), con profundidad y longitud acotadas. */
function pathTexts(extra: unknown, depth = 0, key = '', out: string[] = []): string[] {
  if (out.length >= 12 || depth > 3 || extra === null || extra === undefined) return out;
  if (typeof extra === 'string') { if (/categor|crumb|path/i.test(key) && extra.trim()) out.push(extra.slice(0, 300)); return out; }
  if (Array.isArray(extra)) { for (const v of extra.slice(0, 12)) pathTexts(v, depth + 1, key, out); return out; }
  if (typeof extra === 'object') for (const [k, v] of Object.entries(extra as Any).slice(0, 60)) pathTexts(v, depth + 1, /categor|crumb|path/i.test(k) ? k : key, out);
  return out;
}

const keywordsOf = (c: Category): string[] => [...new Set((c.keywords ?? []).map((k) => fold(k).trim()).filter((k) => k.length >= 3))];

/** Palabras clave distintas que aciertan en el texto; dos palabras clave que cubren la MISMA zona del texto (p. ej. «auricular» y «auriculares») cuentan una vez. */
function distinctMatches(text: string, keywords: string[]): string[] {
  const hay = ` ${fold(text)} `;
  const taken: Array<[number, number]> = []; const out: string[] = [];
  for (const k of [...keywords].sort((x, y) => y.length - x.length || (x < y ? -1 : 1))) {
    const m = new RegExp(`(?<![a-z0-9])${esc(k)}(?:s|es)?(?![a-z0-9])`).exec(hay);
    if (!m) continue;
    const span: [number, number] = [m.index, m.index + m[0].length];
    if (taken.some(([x, y]) => span[0] < y && x < span[1])) continue;
    taken.push(span); out.push(k);
  }
  return out;
}

interface Scored { category: Category; score: number; path: number; hits: string[] }

function scoreRoots(roots: Category[], texts: { path: string; title: string; desc: string }): Scored[] {
  return roots.map((category) => {
    const kws = keywordsOf(category);
    const strong = (text: string) => distinctMatches(text, kws).filter((k) => !GENERIC_WORDS.has(k));
    const p = strong(texts.path); const t = strong(texts.title); const d = strong(texts.desc);
    return { category, score: p.length * W_PATH + t.length * W_TITLE + d.length * W_DESC, path: p.length, hits: [...new Set([...p, ...t, ...d])].slice(0, 4) };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || (a.category.id < b.category.id ? -1 : 1));
}

export interface ProposalOptions { minNeighbours?: number; neighbourShare?: number }

export function proposeCategories(products: Any[], categories: Category[], opts: ProposalOptions = {}): CategoryProposal[] {
  const roots = categories.filter((c) => !c.parentId);
  const rootById = new Map(roots.map((c) => [c.id, c]));
  const minN = opts.minNeighbours ?? 2; const share = opts.neighbourShare ?? 0.8;

  // Vecinas: fichas categorizadas por marca (para corroborar o contradecir).
  const byBrand = new Map<string, Map<string, number>>();
  for (const p of products) {
    if (!p || !hasCategory(p)) continue;
    const brand = fold(p.brand).trim(); if (!brand) continue;
    const id = String(p.category_id ?? '').trim() || roots.find((c) => fold(c.name) === fold(p.category))?.id || ''; if (!id || !rootById.has(id)) continue;
    const m = byBrand.get(brand) ?? new Map<string, number>(); m.set(id, (m.get(id) ?? 0) + 1); byBrand.set(brand, m);
  }

  const out: CategoryProposal[] = [];
  for (const p of products) {
    if (!p || typeof p !== 'object' || hasCategory(p)) continue;
    const id = String(p.id ?? ''); const title = String(p.title ?? p.title_short ?? '').slice(0, 120);
    // El campo real del modelo es `normalized_tags` (`tags` solo existe en datos antiguos): se leen ambos.
    const tags = [p.tags, p.normalized_tags].filter(Array.isArray).flat().filter((t: unknown) => typeof t === 'string').join(' ');
    const accessory = isAccessoryTitle(p.title ?? p.title_short);
    const texts = { path: pathTexts(p.extra).join(' | '), title: `${p.title ?? ''} ${p.title_short ?? ''} ${p.brand ?? ''} ${tags}`, desc: String(p.description ?? '').slice(0, 400) };
    const scored = scoreRoots(roots, texts);
    const evidence: string[] = [];
    if (accessory) evidence.push('ficha de accesorio: las palabras genéricas (adaptador, cable, cargador…) no cuentan y los dispositivos nombrados indican compatibilidad: sin ruta de categoría, como mucho confianza baja y nunca subcategoría de dispositivo');
    const top = scored[0]; const second = scored[1];
    const candidates = scored.slice(0, 3).map((s) => ({ categoryId: s.category.id, name: s.category.name, score: s.score }));
    if (top) evidence.push(`${top.path ? 'ruta de categoría y ' : ''}palabras clave de «${top.category.name}»: ${top.hits.join(', ')}`);

    // Vecinas de la misma marca.
    let neighbour: { id: string; n: number; total: number } | null = null;
    const brandCounts = byBrand.get(fold(p.brand).trim());
    if (brandCounts) { const total = [...brandCounts.values()].reduce((a, b) => a + b, 0); const [bid, bn] = [...brandCounts.entries()].sort((a, b) => b[1] - a[1])[0]; if (total >= minN && bn / total >= share) { neighbour = { id: bid, n: bn, total }; evidence.push(`marca «${p.brand}»: ${bn} de ${total} fichas categorizadas están en «${rootById.get(bid)!.name}»`); } }

    const result = (confidence: Confidence, root: Category | null, score: number): CategoryProposal => {
      let sub: Category | undefined;
      if (root) { const kids = categories.filter((c) => c.parentId === root.id); const subs = accessory ? [] : scoreSubs(kids, texts); if (subs.length && (subs.length === 1 || subs[0].score > subs[1].score)) sub = subs[0].category; }
      return { id, title, confidence, score, candidates, evidence, proposal: root ? { categoryId: root.id, name: root.name, subcategoryId: sub?.id ?? null, subcategoryName: sub?.name ?? null } : null };
    };

    if (!top) {
      if (neighbour && neighbour.total >= Math.max(3, minN)) { evidence.push('solo hay evidencia de marca (señal débil)'); out.push(result('baja', rootById.get(neighbour.id)!, 0)); continue; }
      out.push(result('sin_evidencia', null, 0)); continue;
    }
    const tied = scored.filter((x) => x.score === top.score);
    const tie = tied.length > 1;
    // Desempate por marca: si las fichas vecinas coinciden con UNA de las categorías empatadas, se elige esa con confianza media (no alta).
    if (tie && neighbour && tied.some((x) => x.category.id === neighbour!.id)) { evidence.push('desempate por la marca (las vecinas de la misma marca están en esa categoría)'); out.push(result('media', rootById.get(neighbour.id)!, top.score)); continue; }
    const contradicts = Boolean(neighbour && neighbour.id !== top.category.id);
    if (tie || contradicts) { if (contradicts && neighbour) { evidence.push(`contradicción: las palabras clave apuntan a «${top.category.name}» y la marca a «${rootById.get(neighbour.id)!.name}»`); if (!candidates.some((c) => c.categoryId === neighbour!.id)) candidates.push({ categoryId: neighbour.id, name: rootById.get(neighbour.id)!.name, score: 0 }); } out.push(result('ambigua', null, top.score)); continue; }
    const margin = top.score - (second?.score ?? 0);
    const corroborated = Boolean(neighbour && neighbour.id === top.category.id);
    let level: Confidence = top.path > 0 && margin >= W_PATH ? 'alta' : top.score >= 6 && margin >= 3 ? 'alta' : top.score >= 3 && margin >= 1 ? 'media' : 'baja';
    // Un accesorio con solo evidencia de compatibilidad (sin ruta de categoría) no pasa de «baja»: «macbook» o «laptop» en un adaptador OTG no lo convierten en un portátil.
    if (accessory && top.path === 0 && level !== 'baja') level = 'baja';
    if (corroborated && level === 'baja') level = 'media'; else if (corroborated && level === 'media') level = 'alta';
    out.push(result(level, top.category, top.score));
  }
  return out;
}

function scoreSubs(kids: Category[], texts: { path: string; title: string; desc: string }): Scored[] { return scoreRoots(kids, texts); }

export function summarizeProposals(list: CategoryProposal[]): Record<Confidence, number> {
  const out: Record<Confidence, number> = { alta: 0, media: 0, baja: 0, ambigua: 0, sin_evidencia: 0 };
  for (const p of list) out[p.confidence] += 1;
  return out;
}
