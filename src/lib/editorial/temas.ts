/**
 * TREIDILOR — EDITORIAL · PROPUESTA DE TEMAS
 * Propone temas a partir de lo que el catálogo ya tiene: categorías con suficientes productos vigentes y SIN cobertura editorial. Solo propone:
 * no redacta ni publica nada (la redacción y la revisión son humanas o del Director IA con los mismos controles). No consume llamadas externas.
 */
import { getCategories } from '../categories';
import { leerDocumento, guardarDocumento } from './articulos';
import { resolverCatalogo, type ProductoResuelto } from './resolver';
import type { PropuestaTema } from './tipos';

const MINIMO_PRODUCTOS = 6;
const MAX_PENDIENTES = 12;

export function proponerTemas(ahora = new Date(), guardar = true): { nuevas: PropuestaTema[]; pendientes: number } {
  const doc = leerDocumento(); const catalogo = resolverCatalogo(ahora);
  const porCategoria = new Map<string, ProductoResuelto[]>();
  for (const p of catalogo.values()) if (p.vigente && p.categoriaId && p.imagen && p.precio !== null) porCategoria.set(p.categoriaId, [...(porCategoria.get(p.categoriaId) ?? []), p]);
  const cubiertas = new Set(doc.articulos.filter((a) => a.estado !== 'archivado').map((a) => a.categoriaId).filter(Boolean));
  const yaPropuestas = new Set(doc.propuestas.filter((p) => p.estado !== 'descartada' || Date.parse(p.creadaEn) > ahora.getTime() - 30 * 86_400_000).map((p) => p.categoriaId));
  const nombre = new Map(getCategories().map((c) => [c.id, c.name]));
  const nuevas: PropuestaTema[] = [];
  const pendientes = doc.propuestas.filter((p) => p.estado === 'pendiente').length;
  for (const [cat, lista] of [...porCategoria].sort((a, b) => b[1].length - a[1].length)) {
    if (pendientes + nuevas.length >= MAX_PENDIENTES) break;
    if (lista.length < MINIMO_PRODUCTOS || cubiertas.has(cat) || yaPropuestas.has(cat) || !nombre.get(cat)) continue;
    const top = [...lista].sort((a, b) => (b.descuentoVerificado?.pct ?? 0) - (a.descuentoVerificado?.pct ?? 0) || a.titulo.localeCompare(b.titulo)).slice(0, 5);
    nuevas.push({
      id: `tema-${cat}-${ahora.getTime().toString(36)}`, creadaEn: ahora.toISOString(), tipo: 'guia',
      titulo: `Guía de compra: cómo elegir en ${nombre.get(cat)}`,
      motivo: `La categoría tiene ${lista.length} productos vigentes con precio comprobado y ninguna guía publicada ni en preparación.`,
      categoriaId: cat, productos: top.map((p) => p.id), estado: 'pendiente',
    });
  }
  if (guardar && nuevas.length) { doc.propuestas = [...doc.propuestas, ...nuevas].slice(-60); guardarDocumento(doc); }
  return { nuevas, pendientes: pendientes + nuevas.length };
}
