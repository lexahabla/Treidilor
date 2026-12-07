/** TREIDILOR — veredicto de un candidato según la política. Separado para que lo usen el descubrimiento y la cobertura. PURO. */
import { evaluarCandidato } from './politica';
import type { Candidato, Politica } from './tipos';

export type Veredicto = 'admisible' | 'publicado' | 'revision' | 'caducado' | 'rechazado';

export function veredictoDe(c: Candidato, politica: Politica, ahora = new Date()): { veredicto: Veredicto; motivos: string[] } {
  if (c.estado === 'publicado') return { veredicto: 'publicado', motivos: [] };
  const ev = evaluarCandidato(politica, c, ahora);
  if (ev.admitido) return { veredicto: 'admisible', motivos: [] };
  const motivos = [...new Set([...c.motivos.filter((m) => !m.startsWith('aviso:')), ...ev.motivos.filter((m) => !m.startsWith('estado_'))])];
  const fuera = c.clasificacion?.motivo?.startsWith('fuera_de_taxonomia');
  if (c.estado === 'descartado' || fuera || motivos.includes('precio_bajo_minimo')) return { veredicto: 'rechazado', motivos: fuera ? ['fuera_de_taxonomia', ...motivos] : motivos };
  // Un dato caducado no pide una decisión: la próxima búsqueda lo refresca (o lo retira).
  if (motivos.includes('sincronizacion_antigua')) return { veredicto: 'caducado', motivos };
  return { veredicto: 'revision', motivos };
}
