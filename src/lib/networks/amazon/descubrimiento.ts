/**
 * TREIDILOR — AMAZON CREATORS API · BÚSQUEDA AUTOMÁTICA POR SUBCATEGORÍAS (permiso `descubrimiento`, cerrado por defecto)
 *
 * Una vez por ciclo nocturno busca unos pocos términos ya preparados, empezando por las subcategorías con menos productos, y cada noche sigue
 * por la página siguiente (misma rotación que las demás redes, `abastecimiento/rotacion.ts`). En `amazon-descubrimiento.json` sólo se guarda
 * el ASIN, su subcategoría y la fecha: título, precio y foto se usan al vuelo y se olvidan (Licencia §2(h)). No crea fichas ni borradores:
 * los ASIN salen como propuesta cuando una persona busca esa subcategoría en el Catálogo de Afiliados.
 */
import { escribirJson, leerJson } from '../../abastecimiento/almacen';
import { disponible, paginaSiguiente, trasPagina, type EstadoConsulta } from '../../abastecimiento/rotacion';
import { getCategories } from '../../categories';
import { idEnCatalogo } from '../../categoriasComerciales';
import { loadDeletedSnapshot, matchDeletedProduct } from '../../deletedIdentity';
import { asinDe } from '../../imagenesAmazon';
import { readProductsFromFile } from '../../productStore';
import { nodoPorId } from '../../taxonomia/arbol';
import { PLAN_BUSQUEDAS, terminosPara } from '../../taxonomia/busquedas';
import { clasificarProducto } from '../../taxonomia/clasificar';
import { departamentoAmazon } from './categorias';
import { MAX_PAGINA, searchItems } from './cliente';
import { resolverCredencialesAmazon } from './credenciales';
import { AmazonCreatorsError } from './errores';
import { RECURSOS, type ItemAmazon } from './items';
import { puertaAmazon } from './puertas';

export const ARCHIVO = 'amazon-descubrimiento.json';
const DIA = 86_400_000, POR_PAGINA = 10, DESCANSO_DIAS = 7, MAXIMO = 1_000, CADUCA_DIAS = 90;
export const CONSULTAS_POR_RONDA = 5;

interface Propuesto { sub: string; en: string }
export interface EstadoDescubrimientoAmazon { version: 1; consultas: Record<string, EstadoConsulta>; asins: Record<string, Propuesto> }
export const leerDescubrimiento = (): EstadoDescubrimientoAmazon => ({ version: 1, consultas: {}, asins: {}, ...leerJson<Partial<EstadoDescubrimientoAmazon>>(ARCHIVO, {}) });

export interface ConsultaAmazon { clave: string; sub: string; termino: string }
const enCatalogo = (): Set<string> => new Set(readProductsFromFile().map(asinDe).filter((a): a is string => Boolean(a)));

/**
 * Una búsqueda por subcategoría existente: antes las que menos productos tienen y las que hace más que no se buscan.
 * `aMano`: la pide una persona desde el panel. Primero las subcategorías que hace más que no se exploran, de categorías distintas, y sin
 * los días de espera entre rondas nocturnas: cada pulsación sigue por donde se quedó la anterior. `ambito` la limita a esas subcategorías.
 */
export function planificar(e: EstadoDescubrimientoAmazon, maximo: number, ahora: Date, o: { aMano?: boolean; ambito?: ReadonlySet<string> } = {}): ConsultaAmazon[] {
  const existen = new Set(getCategories().filter((c) => c.parentId).map((c) => c.id)), cuantos: Record<string, number> = {}, tiene = (sub: string) => (cuantos[idEnCatalogo(sub)] ?? 0) + (propuestos[sub] ?? 0);
  const propuestos: Record<string, number> = {};
  for (const p of readProductsFromFile() as Array<{ subcategory_id?: string; retirado?: unknown }>) if (p.subcategory_id && !p.retirado) cuantos[p.subcategory_id] = (cuantos[p.subcategory_id] ?? 0) + 1;
  for (const p of Object.values(e.asins)) propuestos[p.sub] = (propuestos[p.sub] ?? 0) + 1;
  const ultima = (c: ConsultaAmazon) => e.consultas[c.clave]?.ultima ?? '', explorada: Record<string, string> = {};
  const porSub = [...new Set(PLAN_BUSQUEDAS.map((x) => x.sub))].filter((s) => existen.has(idEnCatalogo(s)) && (!o.ambito || o.ambito.has(s))).flatMap((sub) => {
    const todos = terminosPara('amazon', sub).map((termino) => ({ clave: `amazon|ES|${sub}|${termino}`, sub, termino }));
    explorada[sub] = todos.map(ultima).sort().at(-1) ?? '';
    return todos.filter((c) => disponible(e.consultas[c.clave], o.aMano ? 0 : DESCANSO_DIAS, ahora)).sort((a, b) => ultima(a).localeCompare(ultima(b)) || a.clave.localeCompare(b.clave)).slice(0, 1);
  });
  if (o.aMano) {
    const padre = (sub: string) => nodoPorId(sub)?.padre ?? sub, categoria: Record<string, string> = {}, elegidas: ConsultaAmazon[] = [];
    for (const [sub, en] of Object.entries(explorada)) if (en > (categoria[padre(sub)] ?? '')) categoria[padre(sub)] = en;
    while (elegidas.length < maximo && porSub.length) {
      const usada = (c: ConsultaAmazon) => (elegidas.some((x) => padre(x.sub) === padre(c.sub)) ? 1 : 0);
      porSub.sort((a, b) => explorada[a.sub].localeCompare(explorada[b.sub]) || usada(a) - usada(b) || (categoria[padre(a.sub)] ?? '').localeCompare(categoria[padre(b.sub)] ?? '') || tiene(a.sub) - tiene(b.sub) || a.clave.localeCompare(b.clave));
      elegidas.push(porSub.shift()!);
    }
    return elegidas;
  }
  return porSub.sort((a, b) => tiene(a.sub) - tiene(b.sub) || ultima(a).localeCompare(ultima(b)) || a.clave.localeCompare(b.clave)).slice(0, maximo);
}

/** ¿Sirve? Nuevo, no agotado y de la subcategoría buscada según el clasificador propio. */
function sirve(i: ItemAmazon, sub: string): boolean {
  if (i.disponibilidad === 'out_of_stock' || (i.condicion !== undefined && i.condicion !== 'New')) return false;
  return clasificarProducto({ titulo: i.titulo }).subcategoriaId === sub;
}

export interface RondaAmazon { estado: 'ok' | 'sin_permiso' | 'sin_credenciales' | 'no_elegible' | 'error'; mensaje: string; consultas: number; nuevos: number }

/** `gastar` se llama antes de cada búsqueda: false = no queda presupuesto. */
export async function rondaAmazon(o: { ahora?: Date; fetchImpl?: typeof fetch; maximo?: number; gastar?: () => boolean } = {}): Promise<RondaAmazon> {
  const ahora = o.ahora ?? new Date(), r: RondaAmazon = { estado: 'ok', mensaje: '', consultas: 0, nuevos: 0 };
  const puerta = puertaAmazon('descubrimiento');
  if (!puerta.abierta) return { ...r, estado: 'sin_permiso', mensaje: puerta.motivos.join('; ') };
  const { credenciales, motivo } = resolverCredencialesAmazon();
  if (!credenciales) return { ...r, estado: 'sin_credenciales', mensaje: motivo };
  const e = leerDescubrimiento(), publicados = enCatalogo(), eliminados = loadDeletedSnapshot();
  for (const [a, p] of Object.entries(e.asins)) if (publicados.has(a) || ahora.getTime() - Date.parse(p.en) > CADUCA_DIAS * DIA) delete e.asins[a];
  let sinCupo = false;
  for (const c of planificar(e, o.maximo ?? CONSULTAS_POR_RONDA, ahora)) {
    if (o.gastar && !o.gastar()) { sinCupo = true; break; }
    const { pagina } = paginaSiguiente(e.consultas[c.clave], 'amazon', POR_PAGINA, ahora);
    try {
      const x = await searchItems({ palabras: c.termino, pagina, indice: departamentoAmazon(c.sub), recursos: RECURSOS.descubrimiento }, { credenciales, fetchImpl: o.fetchImpl, agente: 'TreidilorDescubrimiento' });
      const nuevos = x.items.filter((i) => !publicados.has(i.asin) && !e.asins[i.asin] && !matchDeletedProduct({ id: `amazon-${i.asin.toLowerCase()}`, platform: 'amazon', sourceId: i.asin, urls: [] }, { includeGtin: false, snapshot: eliminados }) && sirve(i, c.sub));
      for (const i of nuevos) e.asins[i.asin] = { sub: c.sub, en: ahora.toISOString() };
      e.consultas[c.clave] = trasPagina(e.consultas[c.clave], { pagina, tamano: POR_PAGINA, recibidos: x.items.length, nuevos: nuevos.length, total: x.total }, 'amazon', MAX_PAGINA, ahora);
      r.consultas += 1; r.nuevos += nuevos.length;
    } catch (error) {
      if (!(error instanceof AmazonCreatorsError)) throw error;
      // Un fallo no avanza la rotación. El motor reconoce «AssociateNotEligible» y no vuelve a preguntar hasta dentro de una semana.
      r.estado = error.codigo === 'no_elegible' ? 'no_elegible' : 'error';
      r.mensaje = error.codigo === 'no_elegible' ? 'AssociateNotEligible: la Creators API exige 10 ventas cualificadas en los últimos 30 días.' : error.message;
      break;
    }
  }
  e.asins = Object.fromEntries(Object.entries(e.asins).sort(([, a], [, b]) => b.en.localeCompare(a.en)).slice(0, MAXIMO));
  escribirJson(ARCHIVO, e);
  if (r.estado === 'ok') r.mensaje = `${r.consultas} búsqueda(s), ${r.nuevos} ASIN nuevo(s) para revisar${sinCupo ? '; se paró al agotar el presupuesto' : ''}.`;
  return r;
}

export const BUSQUEDAS_POR_PULSACION = 3;
export interface Exploracion { hechas: Array<ConsultaAmazon & { pagina: number; recibidos: number }>; hayMas: boolean }

/**
 * «Sincronizar» Amazon sin escribir nada, pedido por una persona (permiso `consulta_manual`): unas pocas búsquedas repartidas entre las
 * subcategorías, que cada pulsación continúa. Es una SELECCIÓN; Amazon no permite recorrer su catálogo. Aquí sólo se guarda por qué página va
 * cada término: ni un ASIN ni un dato de producto. `buscar` devuelve los ASIN recibidos, o null si la consulta no ha salido bien.
 */
export async function explorarAMano(buscar: (c: ConsultaAmazon, pagina: number) => Promise<string[] | null>, o: { ambito?: ReadonlySet<string>; ahora?: Date; maximo?: number } = {}): Promise<Exploracion> {
  const ahora = o.ahora ?? new Date(), publicados = enCatalogo(), vistos = new Set<string>(), hechas: Exploracion['hechas'] = [];
  for (const c of planificar(leerDescubrimiento(), o.maximo ?? BUSQUEDAS_POR_PULSACION, ahora, { aMano: true, ambito: o.ambito })) {
    const { pagina } = paginaSiguiente(leerDescubrimiento().consultas[c.clave], 'amazon', POR_PAGINA, ahora);
    const asins = await buscar(c, pagina);
    if (!asins) break; // un fallo no avanza: la próxima vez se repite
    const nuevos = asins.filter((a) => !publicados.has(a) && !vistos.has(a)).length;
    asins.forEach((a) => vistos.add(a));
    const e = leerDescubrimiento(); // se relee: la búsqueda ha tardado y otra pulsación pudo avanzar
    e.consultas[c.clave] = trasPagina(e.consultas[c.clave], { pagina, tamano: POR_PAGINA, recibidos: asins.length, nuevos }, 'amazon', MAX_PAGINA, ahora);
    escribirJson(ARCHIVO, e);
    hechas.push({ ...c, pagina, recibidos: asins.length });
  }
  return { hechas, hayMas: planificar(leerDescubrimiento(), 1, ahora, { aMano: true, ambito: o.ambito }).length > 0 };
}

/** ASIN propuestos para una subcategoría que aún no están en el catálogo (los más recientes antes). */
export function propuestosPara(sub: string, maximo = 10): string[] {
  if (!puertaAmazon('descubrimiento').abierta) return [];
  const publicados = enCatalogo();
  return Object.entries(leerDescubrimiento().asins).filter(([a, p]) => p.sub === sub && !publicados.has(a)).sort(([, a], [, b]) => b.en.localeCompare(a.en)).slice(0, maximo).map(([a]) => a);
}
