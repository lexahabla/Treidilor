/**
 * ==============================================================================
 * TREIDILOR — TAXONOMÍA DINÁMICA
 * ==============================================================================
 * Crea en categories.json, con id ESTABLE y a partir de productos reales:
 *   - las 7 raíces aprobadas que falten;
 *   - las subcategorías de nivel 2 de la taxonomía aprobada que reúnan al menos `minimoCandidatos` candidatos admisibles de
 *     `minimoVendedores` vendedores. Por debajo, el producto se queda en la raíz. No se inventan nombres.
 * Nunca borra, renombra ni mueve fichas. Las categorías sin fichas no se muestran en la web (`categoriasVisibles`).
 * ==============================================================================
 */
import { createCategory, getCategories, type Category } from '../categories';
import { iconoRaizAprobada, idEnCatalogo, idRealDeRaiz } from '../categoriasComerciales';
import { RAICES_APROBADAS, nodoPorId } from '../taxonomia/arbol';
import { evaluarCandidato } from './politica';
import type { Candidato, Politica } from './tipos';

export interface CategoriaPropuesta { id: string; nombre: string; padre: string | null; candidatos: number; vendedores: number }
export interface PlanTaxonomia {
  crear: CategoriaPropuesta[];
  /** Subcategorías con productos pero aún por debajo del umbral. */
  cercanas: CategoriaPropuesta[];
}

/** ¿Admisible si su categoría existiera? (la existencia de la categoría no forma parte de la política). */
function agrupar(candidatos: Candidato[], politica: Politica, ahora: Date) {
  const porRaiz = new Map<string, number>();
  const porSub = new Map<string, { n: number; vendedores: Set<string> }>();
  for (const c of candidatos) {
    if (!evaluarCandidato(politica, c, ahora).admitido) continue;
    const raiz = c.clasificacion?.categoriaId;
    if (!raiz) continue;
    porRaiz.set(raiz, (porRaiz.get(raiz) ?? 0) + 1);
    const sub = c.clasificacion?.subcategoriaId;
    if (!sub) continue;
    const g = porSub.get(sub) ?? { n: 0, vendedores: new Set<string>() };
    g.n += 1;
    g.vendedores.add(`${c.red}:${(c.anunciante || c.comercio || '').toLowerCase()}`);
    porSub.set(sub, g);
  }
  return { porRaiz, porSub };
}

export function planTaxonomia(candidatos: Candidato[], politica: Politica, ahora = new Date(), categorias: Category[] = getCategories()): PlanTaxonomia {
  const existe = new Set(categorias.map((c) => c.id));
  const { porRaiz, porSub } = agrupar(candidatos, politica, ahora);
  const crear: CategoriaPropuesta[] = [];
  const cercanas: CategoriaPropuesta[] = [];
  for (const id of RAICES_APROBADAS) {
    if (!idRealDeRaiz(id, categorias)) crear.push({ id, nombre: nodoPorId(id)!.nombre, padre: null, candidatos: porRaiz.get(id) ?? 0, vendedores: 0 });
  }
  for (const [id, g] of [...porSub].sort((a, b) => a[0].localeCompare(b[0]))) {
    const nodo = nodoPorId(id);
    const real = idEnCatalogo(id, categorias);
    if (!nodo || nodo.nivel !== 2 || existe.has(real) || !(RAICES_APROBADAS as readonly string[]).includes(nodo.padre!)) continue;
    const propuesta = { id: real, nombre: nodo.nombre, padre: idEnCatalogo(nodo.padre!, categorias), candidatos: g.n, vendedores: g.vendedores.size };
    if (g.n >= politica.taxonomia.minimoCandidatos && g.vendedores.size >= politica.taxonomia.minimoVendedores) crear.push(propuesta);
    else cercanas.push(propuesta);
  }
  return { crear, cercanas };
}

/** Aplica el plan (idempotente: lo que ya existe no se toca; un conflicto de nombre se informa y se omite). */
export function aplicarPlanTaxonomia(plan: PlanTaxonomia): { creadas: string[]; omitidas: Array<{ id: string; motivo: string }> } {
  const creadas: string[] = [];
  const omitidas: Array<{ id: string; motivo: string }> = [];
  // Raíces primero: una subcategoría necesita su padre.
  for (const p of [...plan.crear].sort((a, b) => Number(Boolean(a.padre)) - Number(Boolean(b.padre)))) {
    if (getCategories().some((c) => c.id === p.id)) continue;
    const r = createCategory({ id: p.id, name: p.nombre, parentId: p.padre, keywords: [p.nombre], icon: p.padre ? '' : iconoRaizAprobada(p.id) });
    if (r.ok) creadas.push(p.id);
    else omitidas.push({ id: p.id, motivo: r.message });
  }
  return { creadas, omitidas };
}
