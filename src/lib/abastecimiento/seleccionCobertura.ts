/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · SELECCIÓN PARA ABRIR SUBCATEGORÍAS (CATALOGO-UNIFICADO-03)
 * ==============================================================================
 * Qué candidatos conviene comprobar primero para que el mayor número de subcategorías alcance la regla de visibilidad de la web
 * (3 productos válidos de 2 vendedores). Sólo ORDENA el trabajo de verificación: no publica, no importa y no salta ninguna puerta.
 * Primero las subcategorías a las que menos les falta y las vacías con más prioridad en el plan de búsquedas. Sin cuotas por proveedor.
 * La puntuación usa los pesos del motor comercial (`PESOS`) con lo que da la fuente; tendencia y competitividad no se conocen y no puntúan.
 * ==============================================================================
 */
import { MINIMO_SUBCATEGORIA_VISIBLE, MINIMO_VENDEDORES_VISIBLE } from '../categoriasComerciales';
import { PESOS } from '../comercio/puntuacion';
import { rutaDe } from '../taxonomia/arbol';
import { PLAN_BUSQUEDAS } from '../taxonomia/busquedas';
import type { Candidato } from './tipos';

export interface Senales { ventas: number | null; valoracion: number | null; comision: number | null }
export interface FilaCobertura { id: string; nombre: string; existe: boolean; visible: boolean; validos: number; vendedores: number; nombresVendedores: string[] }
export interface Elegido { clave: string; subcategoriaId: string; puesto: number; puntos: number; titular: boolean }
export interface Apertura { id: string; nombre: string; validos: number; vendedores: number; faltan: number; elegidos: string[]; suplentes: string[]; abre: boolean; motivo: string | null }

const puntuarDemanda = (v: number | null) => (v && v > 0 ? Math.min(1, Math.log10(v + 1) / 4) : 0); // 10.000 ventas = máximo
/** 0-65: demanda (ventas declaradas), rentabilidad (comisión estimada en €) y calidad (valoración y clasificación segura). */
export function puntosDe(c: Candidato, s: Senales | undefined): number {
  const comision = s?.comision && c.precio ? (c.precio * s.comision) / 100 : 0;
  const calidad = (c.clasificacion?.confianza === 'segura' ? 0.5 : 0) + (s?.valoracion && s.valoracion >= 4 ? (Math.min(5, s.valoracion) - 4) / 2 : 0);
  return Math.round((PESOS.demanda * puntuarDemanda(s?.ventas ?? null) + PESOS.rentabilidad * Math.min(1, comision / 5) + PESOS.calidad * calidad) * 10) / 10;
}

export function seleccionarParaCobertura(e: {
  filas: FilaCobertura[]; candidatos: Candidato[]; /** Sin dudas abiertas que impidan publicarlo tras verificarlo (`soloFaltaVerificar`). */ apto: (c: Candidato) => boolean; grupo: Map<string, string>; senales: Map<string, Senales>;
  suplentes?: number; maximo?: number;
}): { aperturas: Apertura[]; elegidos: Elegido[]; abre: number; necesarios: number } {
  const prioridad = (id: string) => Math.min(9, ...PLAN_BUSQUEDAS.filter((x) => x.sub === id).map((x) => x.prioridad));
  const porSub = new Map<string, Candidato[]>();
  for (const c of e.candidatos) {
    const sub = rutaDe(c.clasificacion?.subcategoriaId ?? '')[1]?.id;
    if (sub && e.apto(c)) (porSub.get(sub) ?? porSub.set(sub, []).get(sub)!).push(c);
  }
  const puntos = new Map(e.candidatos.map((c) => [c.clave, puntosDe(c, e.senales.get(c.clave))]));
  const faltan = (f: FilaCobertura) => Math.max(0, MINIMO_SUBCATEGORIA_VISIBLE - f.validos, MINIMO_VENDEDORES_VISIBLE - f.vendedores);
  const objetivo = e.filas.filter((f) => f.existe && !f.visible).sort((a, b) => faltan(a) - faltan(b) || prioridad(a.id) - prioridad(b.id) || a.id.localeCompare(b.id));
  const usadosPorVendedor = new Map<string, number>(); const gruposUsados = new Set<string>();
  const aperturas: Apertura[] = []; const elegidos: Elegido[] = [];
  const vendedor = (c: Candidato) => c.comercio.toLowerCase();
  for (const f of objetivo) {
    const n = faltan(f);
    const disponibles = porSub.get(f.id) ?? [];
    const cogidos: Candidato[] = []; const yaVenden = new Set(f.nombresVendedores);
    const elegir = (cuantos: number, titular: boolean) => {
      const nuevos: Candidato[] = [];
      while (nuevos.length < cuantos) {
        const aqui = new Set([...yaVenden, ...cogidos.map(vendedor)]); const marcas = new Set(cogidos.map((c) => c.atributos?.marca).filter(Boolean));
        // Un vendedor nuevo en la subcategoría va primero (la regla pide 2); después, vendedor poco usado, marca nueva y puntos.
        const mejor = disponibles.filter((c) => !cogidos.includes(c) && !gruposUsados.has(e.grupo.get(c.clave) ?? c.clave))
          .sort((a, b) => Number(aqui.has(vendedor(a))) - Number(aqui.has(vendedor(b))) || Number(marcas.has(a.atributos?.marca)) - Number(marcas.has(b.atributos?.marca))
            || (puntos.get(b.clave)! - 5 * (usadosPorVendedor.get(vendedor(b)) ?? 0)) - (puntos.get(a.clave)! - 5 * (usadosPorVendedor.get(vendedor(a)) ?? 0)) || a.clave.localeCompare(b.clave))[0];
        if (!mejor) break;
        nuevos.push(mejor); cogidos.push(mejor); gruposUsados.add(e.grupo.get(mejor.clave) ?? mejor.clave);
        if (titular) usadosPorVendedor.set(vendedor(mejor), (usadosPorVendedor.get(vendedor(mejor)) ?? 0) + 1);
      }
      return nuevos;
    };
    const titulares = elegir(n, true);
    const abre = titulares.length >= n && new Set([...yaVenden, ...titulares.map(vendedor)]).size >= MINIMO_VENDEDORES_VISIBLE;
    const suplentes = elegir(e.suplentes ?? 2, false);
    aperturas.push({ id: f.id, nombre: f.nombre, validos: f.validos, vendedores: f.vendedores, faltan: n, elegidos: titulares.map((c) => c.clave), suplentes: suplentes.map((c) => c.clave), abre,
      motivo: abre ? null : titulares.length < n ? `sólo ${titulares.length} de ${n} candidatos aptos` : 'sólo un vendedor' });
    if (abre) for (const [i, c] of [...titulares, ...suplentes].entries()) elegidos.push({ clave: c.clave, subcategoriaId: f.id, puesto: 0, puntos: puntos.get(c.clave)!, titular: i < titulares.length });
  }
  const titulares = elegidos.filter((x) => x.titular);
  const lista = [...titulares, ...elegidos.filter((x) => !x.titular)].map((x, i) => ({ ...x, puesto: i + 1 }));
  return { aperturas, elegidos: e.maximo ? lista.slice(0, e.maximo) : lista, abre: aperturas.filter((a) => a.abre).length, necesarios: titulares.length };
}
