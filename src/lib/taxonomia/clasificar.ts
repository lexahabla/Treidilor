/**
 * ==============================================================================
 * TREIDILOR - CLASIFICADOR DETERMINISTA DE LA TAXONOMÍA · Grupo 1
 * ==============================================================================
 * `clasificarProducto()` coloca un producto en UNA categoría principal (y, si se puede, subcategoría y
 * familia) de `arbol.ts`. PURA y determinista: sin disco, sin red y sin IA. Nunca fuerza: si las señales
 * se contradicen devuelve `dudosa` (cola de revisión) y si no hay ninguna, `sin_clasificar`.
 *
 * Señales (las mismas ideas que ya usa la web, unificadas sobre el árbol nuevo):
 *   T · título: sinónimos con límites de palabra (como `suggestCategoryStrictIn` de categories.ts), se
 *       queda la coincidencia MÁS LARGA cuando se solapan («cámara de seguridad» gana a «cámara») y la
 *       PRIMERA del título (el sustantivo principal: «Funda para iPhone» es una funda) pesa más.
 *   O · categoría/subcategoría de ORIGEN de la red (es/en/de/fr/it); se ignoran los cajones de sastre
 *       (`ORIGENES_GENERICOS`: «Otros», «Awin», «Accesorios»…).
 *   L · `category_id` actual (ids de producción vía `legado`, o ya un id del árbol nuevo).
 * Confianza:
 *   segura   → al menos dos señales distintas apuntan a la misma raíz y ninguna otra raíz compite;
 *   probable → una sola señal clara (título u origen, o un legado de subcategoría);
 *   dudosa   → raíces en competencia (la 2.ª ≥ 60 % de la 1.ª) o solo un legado de raíz genérico;
 *   sin_clasificar → ninguna señal, o el producto es de un tema FUERA de las 7 categorías.
 * ==============================================================================
 */

import { reglaDeTitulo } from './reglasTitulo';
import { EXCLUSIONES_EXPLICITAS, FRASES_QUE_NO_EXCLUYEN, FUERA_DE_TAXONOMIA, ORIGENES_GENERICOS, SINONIMOS_SOLO_ORIGEN, TAXONOMIA, nodoPorId, nodoPorLegado, rutaDe, type NodoTaxonomia } from './arbol';

export type Confianza = 'segura' | 'probable' | 'dudosa' | 'sin_clasificar';

export interface EntradaClasificacion {
  titulo: string;
  categoriaOrigen?: string | null;
  subcategoriaOrigen?: string | null;
  categoryId?: string | null;
  red?: string | null;
  marca?: string | null;
  atributos?: Record<string, string>;
}

export interface ResultadoClasificacion {
  categoriaId: string | null;
  subcategoriaId: string | null;
  familiaId: string | null;
  confianza: Confianza;
  motivo: string;
}

/** Umbrales (exportados para pruebas y para documentar el criterio). */
export const UMBRALES_CLASIFICACION = Object.freeze({
  /** la segunda raíz compite si alcanza esta fracción de la primera → dudosa */
  conflicto: 0.6,
  pesoTituloPrincipal: 5,
  pesoTituloSecundario: 1,
  topeTituloSecundario: 2,
  pesoOrigen: 4,
  pesoLegadoSub: 3,
  pesoLegadoRaiz: 2,
});

/* ───────────────────────────── normalización ───────────────────────────── */
export function normalizarTexto(texto: unknown): string {
  return String(texto ?? '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Conjunciones que no cuentan al comparar («Hogar & Cocina» = «Hogar y cocina»). No se quita la «e» italiana: rompería «e-bike». */
const VACIAS = new Set(['y', 'and', 'und', 'et']);
/** Palabras significativas de un texto, ya normalizadas. */
export const tokenizar = (texto: unknown): string[] => normalizarTexto(texto).split(' ').filter((t) => t && !VACIAS.has(t));

/* ───────────────────────────── índice de sinónimos ───────────────────────────── */
const FUERA = '__fuera__';
interface Destino { raiz: string; nodo: NodoTaxonomia | null; tema: string | null }
interface Sinonimo { tokens: string[]; texto: string; destinos: Destino[] }

function construirIndice(conSoloOrigen: boolean): Map<string, Sinonimo[]> {
  const porTexto = new Map<string, Sinonimo>();
  const anadir = (texto: string, destino: Destino) => {
    const tokens = tokenizar(texto);
    if (!tokens.length) return;
    const t = tokens.join(' ');
    let s = porTexto.get(t);
    if (!s) { s = { tokens, texto: t, destinos: [] }; porTexto.set(t, s); }
    // un mismo término en varios niveles de la MISMA rama: se queda el nodo más profundo
    const previo = s.destinos.find((d) => d.raiz === destino.raiz && d.tema === destino.tema);
    if (!previo) s.destinos.push(destino);
    else if (previo.nodo && destino.nodo && destino.nodo.nivel > previo.nodo.nivel && rutaDe(destino.nodo.id).some((n) => n.id === previo.nodo!.id)) previo.nodo = destino.nodo;
  };
  for (const n of TAXONOMIA) {
    const raiz = rutaDe(n.id)[0].id;
    anadir(n.nombre, { raiz, nodo: n, tema: null });
    for (const s of n.sinonimos ?? []) anadir(s, { raiz, nodo: n, tema: null });
  }
  if (conSoloOrigen) {
    for (const [id, lista] of Object.entries(SINONIMOS_SOLO_ORIGEN)) {
      const n = nodoPorId(id);
      if (!n) continue;
      const raiz = rutaDe(n.id)[0].id;
      for (const s of lista) anadir(s, { raiz, nodo: n, tema: null });
    }
  }
  for (const t of FUERA_DE_TAXONOMIA) {
    anadir(t.nombre, { raiz: FUERA, nodo: null, tema: t.id });
    for (const s of t.sinonimos) anadir(s, { raiz: FUERA, nodo: null, tema: t.id });
  }
  const indice = new Map<string, Sinonimo[]>();
  for (const s of porTexto.values()) {
    const lista = indice.get(s.tokens[0]) ?? [];
    lista.push(s);
    indice.set(s.tokens[0], lista);
  }
  return indice;
}

/** Índice para títulos y, aparte, para categorías de origen (este añade `SINONIMOS_SOLO_ORIGEN`). */
const INDICE_TITULO = construirIndice(false);
const INDICE_ORIGEN = construirIndice(true);
const GENERICOS = new Set(ORIGENES_GENERICOS.map((g) => tokenizar(g).join(' ')));

/** Un token del texto vale por el del sinónimo si es igual o su plural simple (-s / -es). */
const tokenCoincide = (texto: string | undefined, sin: string): boolean =>
  texto !== undefined && (texto === sin || texto === `${sin}s` || texto === `${sin}es`);

interface Coincidencia { inicio: number; largo: number; exacta: boolean; sin: Sinonimo }

/**
 * Coincidencias por palabras completas, sin solapes, prefiriendo la más larga; a igual longitud, la exacta
 * frente a la que solo coincide en plural («audífonos» es «audífonos», no «audífono»+s), y luego la primera.
 */
export function buscarCoincidencias(texto: string, origen = false): Coincidencia[] {
  const INDICE = origen ? INDICE_ORIGEN : INDICE_TITULO;
  const tokens = tokenizar(texto);
  const todas: Coincidencia[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const claves = new Set([t, t.endsWith('es') ? t.slice(0, -2) : t, t.endsWith('s') ? t.slice(0, -1) : t]);
    for (const clave of claves) {
      for (const sin of INDICE.get(clave) ?? []) {
        if (sin.tokens.every((st, j) => tokenCoincide(tokens[i + j], st))) todas.push({ inicio: i, largo: sin.tokens.length, exacta: sin.tokens.every((st, j) => tokens[i + j] === st), sin });
      }
    }
  }
  todas.sort((a, b) => b.largo - a.largo || Number(b.exacta) - Number(a.exacta) || a.inicio - b.inicio || (a.sin.texto < b.sin.texto ? -1 : a.sin.texto > b.sin.texto ? 1 : 0));
  const usados = new Set<number>();
  const elegidas: Coincidencia[] = [];
  for (const c of todas) {
    let libre = true;
    for (let k = c.inicio; k < c.inicio + c.largo; k += 1) if (usados.has(k)) { libre = false; break; }
    if (!libre) continue;
    for (let k = c.inicio; k < c.inicio + c.largo; k += 1) usados.add(k);
    elegidas.push(c);
  }
  return elegidas.sort((a, b) => a.inicio - b.inicio);
}

/* ───────────────────────────── clasificación ───────────────────────────── */
interface Evidencia {
  puntos: number;
  tipos: Set<'T' | 'O' | 'L'>;
  /** candidatos a nodo concreto, en orden de preferencia (título → origen → legado) */
  /** D = coincidencia del título DESPUÉS de «para/for/für/pour/per/compatible» (el aparato al que sirve, no el producto) */
  nodos: Array<{ nodo: NodoTaxonomia; fuente: 'T' | 'D' | 'O' | 'L' }>;
  pistas: string[];
  temas: Set<string>;
}

const CONECTORES = new Set(['para', 'for', 'fur', 'pour', 'per', 'compatible', 'compatibles']);

const nuevaEvidencia = (): Evidencia => ({ puntos: 0, tipos: new Set(), nodos: [], pistas: [], temas: new Set() });

/** Primera exclusión explícita presente en el título o en el origen (frases completas), o null. */
export function exclusionExplicita(p: Pick<EntradaClasificacion, 'titulo' | 'categoriaOrigen' | 'subcategoriaOrigen'>): { tema: string; frase: string } | null {
  for (const texto of [p.titulo, p.categoriaOrigen, p.subcategoriaOrigen]) {
    let t = ` ${tokenizar(texto).join(' ')} `;
    if (t.length < 3) continue;
    for (const n of FRASES_QUE_NO_EXCLUYEN) t = t.split(` ${tokenizar(n).join(' ')} `).join(' ');
    for (const { tema, frases } of EXCLUSIONES_EXPLICITAS) {
      const frase = frases.find((f) => t.includes(` ${tokenizar(f).join(' ')} `));
      if (frase) return { tema, frase };
    }
  }
  return null;
}

export function clasificarProducto(p: EntradaClasificacion): ResultadoClasificacion {
  const U = UMBRALES_CLASIFICACION;
  const excluido = exclusionExplicita(p);
  if (excluido) return { categoriaId: null, subcategoriaId: null, familiaId: null, confianza: 'sin_clasificar', motivo: `fuera_de_taxonomia: ${excluido.tema} [exclusión explícita «${excluido.frase}»]` };
  const porRaiz = new Map<string, Evidencia>();
  const ev = (raiz: string) => { let e = porRaiz.get(raiz); if (!e) { e = nuevaEvidencia(); porRaiz.set(raiz, e); } return e; };

  /* T · título */
  const enTitulo = buscarCoincidencias(p.titulo ?? '');
  // «Funda para iPhone», «Correa for Apple Watch», «Filtro für Staubsauger»: lo que va tras el conector es el destino.
  const tokensTitulo = tokenizar(p.titulo ?? '');
  const posConector = tokensTitulo.findIndex((t, i) => i > 0 && CONECTORES.has(t));
  const secundarios = new Map<string, number>();
  enTitulo.forEach((c, i) => {
    for (const d of c.sin.destinos) {
      const e = ev(d.raiz);
      if (i === 0) e.puntos += U.pesoTituloPrincipal;
      else {
        const ya = secundarios.get(d.raiz) ?? 0;
        const suma = Math.min(U.pesoTituloSecundario, U.topeTituloSecundario - ya);
        if (suma > 0) { e.puntos += suma; secundarios.set(d.raiz, ya + suma); }
      }
      e.tipos.add('T');
      if (d.nodo) e.nodos.push({ nodo: d.nodo, fuente: posConector >= 0 && c.inicio > posConector ? 'D' : 'T' });
      if (d.tema) e.temas.add(d.tema);
      e.pistas.push(`título «${c.sin.texto}»`);
    }
  });

  /* O · categoría y subcategoría de origen (la subcategoría de Awin viene como «A > B > C») */
  const partesOrigen = [p.subcategoriaOrigen, p.categoriaOrigen]
    .flatMap((x) => String(x ?? '').split(/>|\/|\|/))
    .map((x) => x.trim())
    .filter(Boolean);
  const vistasOrigen = new Set<string>();
  for (const parte of partesOrigen) {
    const norm = tokenizar(parte).join(' ');
    if (!norm || GENERICOS.has(norm) || vistasOrigen.has(norm)) continue;
    vistasOrigen.add(norm);
    const raicesEnParte = new Set<string>();
    for (const c of buscarCoincidencias(parte, true)) {
      for (const d of c.sin.destinos) {
        const e = ev(d.raiz);
        if (!raicesEnParte.has(d.raiz)) { e.puntos += U.pesoOrigen; raicesEnParte.add(d.raiz); }
        e.tipos.add('O');
        if (d.nodo) e.nodos.push({ nodo: d.nodo, fuente: 'O' });
        if (d.tema) e.temas.add(d.tema);
        e.pistas.push(`origen «${parte}»`);
      }
    }
  }

  /* L · categoría actual (id de producción o ya del árbol nuevo) */
  const idActual = String(p.categoryId ?? '').trim();
  if (idActual) {
    const nodo = nodoPorId(idActual) ?? nodoPorLegado(idActual);
    if (nodo) {
      const raiz = rutaDe(nodo.id)[0].id;
      const e = ev(raiz);
      e.puntos += nodo.nivel > 1 ? U.pesoLegadoSub : U.pesoLegadoRaiz;
      e.tipos.add('L');
      e.nodos.push({ nodo, fuente: 'L' });
      e.pistas.push(`categoría actual «${idActual}»`);
    }
  }

  const orden = [...porRaiz.entries()].sort((a, b) => b[1].puntos - a[1].puntos || (a[0] < b[0] ? -1 : 1));
  if (!orden.length) return { categoriaId: null, subcategoriaId: null, familiaId: null, confianza: 'sin_clasificar', motivo: 'sin_coincidencias: ni el título ni el origen ni la categoría actual coinciden con la taxonomía' };

  const [raizTop, evTop] = orden[0];
  const segunda = orden[1];
  const resumen = (raiz: string, e: Evidencia) => `${raiz === FUERA ? `fuera_de_taxonomia(${[...e.temas].join(',')})` : raiz} [${[...new Set(e.pistas)].slice(0, 3).join('; ')}]`;

  // Elegir el nodo más concreto dentro de la raíz ganadora: título (antes del conector), origen, título tras el conector, legado.
  const elegirNodos = (e: Evidencia) => {
    const prioridad = { T: 0, O: 1, D: 2, L: 3 } as const;
    const candidatos = [...e.nodos].sort((a, b) => prioridad[a.fuente] - prioridad[b.fuente]);
    const base = candidatos.find((c) => c.nodo.nivel >= 2)?.nodo ?? null;
    if (!base) return { sub: null as string | null, familia: null as string | null };
    if (base.nivel === 3) return { sub: base.padre, familia: base.id };
    // subcategoría elegida: ¿alguna señal concreta una familia suya?
    const familia = candidatos.find((c) => c.nodo.nivel === 3 && c.nodo.padre === base.id)?.nodo.id ?? null;
    return { sub: base.id, familia };
  };

  if (segunda && segunda[1].puntos >= U.conflicto * evTop.puntos) {
    const tentativa = raizTop === FUERA ? null : raizTop;
    const { sub, familia } = tentativa ? elegirNodos(evTop) : { sub: null, familia: null };
    return {
      categoriaId: tentativa, subcategoriaId: sub, familiaId: familia, confianza: 'dudosa',
      motivo: `conflicto: ${resumen(raizTop, evTop)} (${evTop.puntos}) frente a ${resumen(segunda[0], segunda[1])} (${segunda[1].puntos})`,
    };
  }

  if (raizTop === FUERA) {
    return { categoriaId: null, subcategoriaId: null, familiaId: null, confianza: 'sin_clasificar', motivo: `fuera_de_taxonomia: ${[...evTop.temas].join(',')} [${[...new Set(evTop.pistas)].slice(0, 3).join('; ')}]` };
  }

  let { sub, familia } = elegirNodos(evTop);
  let raizFinal = raizTop;
  // Título que nombra sin ambigüedad otra subcategoría («Secador de uñas» no es un secador de pelo).
  const regla = reglaDeTitulo(normalizarTexto(p.titulo), sub);
  if (regla?.destino && nodoPorId(regla.destino)) { sub = regla.destino; familia = null; raizFinal = rutaDe(regla.destino)[0].id; }
  const tipos = evTop.tipos;
  let confianza: Confianza;
  if (tipos.size >= 2) confianza = 'segura';
  else if (tipos.has('L')) confianza = evTop.nodos.some((n) => n.fuente === 'L' && n.nodo.nivel >= 2) ? 'probable' : 'dudosa';
  else confianza = 'probable';

  if (regla?.destino && raizFinal !== raizTop && confianza === 'segura') confianza = 'probable'; // las otras señales apuntaban a otra categoría
  const motivo = `${regla?.destino ? `destino_por_titulo:${regla.id}; ` : ''}${confianza === 'dudosa' ? 'solo_categoria_actual_generica' : `señales ${[...tipos].sort().join('+')}`}: ${resumen(raizTop, evTop)}${segunda ? `; alternativa ${segunda[0] === FUERA ? 'fuera_de_taxonomia' : segunda[0]} (${segunda[1].puntos} de ${evTop.puntos})` : ''}`;
  const aviso = avisoDeCalidad(p.titulo ?? '', sub, regla?.destino ? undefined : evTop) ?? regla?.aviso ?? null;
  if (aviso && confianza !== 'dudosa') return { categoriaId: raizFinal, subcategoriaId: sub, familiaId: familia, confianza: 'dudosa', motivo: `revision_calidad:${aviso}; ${motivo}` };
  return { categoriaId: raizFinal, subcategoriaId: sub, familiaId: familia, confianza, motivo };
}

/* ───────────────────────────── avisos de calidad (10/12/2026) ─────────────────────────────
 * Casos reales del 10/12 que el clasificador daba por «seguros»: rejillas y termostatos en Freidoras de aire, placas base y baterías
 * en Robots de limpieza, amasadoras de 20-130 L en Robots de cocina, desbrozadoras con el título en cirílico. No cambian la
 * subcategoría (el resto de usos sigue igual): sólo bajan la confianza a `dudosa` para que una persona lo revise antes de publicar. */

/** Subcategorías cuyo producto es el APARATO: ahí un recambio o accesorio no debe contar como el aparato. */
const SUBCATEGORIAS_DE_APARATO = (id: string) => id.startsWith('electrodomesticos--') || [
  'belleza-salud-cuidado-personal--afeitado-y-depilacion', 'belleza-salud-cuidado-personal--secadores-y-planchas',
  'belleza-salud-cuidado-personal--salud-bucodental', 'belleza-salud-cuidado-personal--masaje-y-bienestar',
].includes(id);
/** Sustantivos que, como palabra principal del título, indican una pieza o un accesorio. */
const PIEZAS = new Set(['rejilla', 'cesta', 'bandeja', 'termostato', 'sensor', 'sonda', 'cuchilla', 'filtro', 'placa', 'tablero', 'bateria', 'rollo', 'tubo', 'punta', 'boquilla', 'junta', 'capsula', 'bolsa', 'almohadilla', 'pano', 'mopa', 'rodillo', 'rueda', 'adaptador', 'soporte', 'tapa', 'jarra', 'accesorio', 'pieza', 'recambio', 'repuesto', 'motor', 'engranaje', 'correa', 'manguera', 'mango', 'cargador', 'cable', 'adecuado', 'compatible', 'apto', 'para']);
/** Palabras que no cuentan al buscar la palabra principal («20 unidades de tubos…», «Nueva rejilla…»). */
const RELLENO = new Set(['de', 'uds', 'ud', 'unidad', 'unidades', 'pcs', 'pc', 'x', 'set', 'juego', 'lote', 'pack', 'nuevo', 'nueva', 'original', 'originales', 'el', 'la', 'los', 'las', 'un', 'una']);
const SUBCATEGORIAS_DE_COCINA_DOMESTICA = new Set(['electrodomesticos--robots-de-cocina', 'electrodomesticos--pequenos-electrodomesticos']);
const OTRO_ALFABETO = /[Ͱ-ϿЀ-ӿ֐-׿؀-ۿ฀-๿぀-ヿ㐀-鿿가-힯]/;

/** Singular simple de una palabra normalizada («cuchillas» → «cuchilla», «filtros» → «filtro»). */
const singular = (t: string) => (PIEZAS.has(t) ? t : t.endsWith('es') && PIEZAS.has(t.slice(0, -2)) ? t.slice(0, -2) : t.endsWith('s') ? t.slice(0, -1) : t);

/** Motivo por el que este título debe revisarlo una persona aunque las señales coincidan, o null. */
export function avisoDeCalidad(titulo: string, sub: string | null, ev?: { nodos: Array<{ nodo: NodoTaxonomia; fuente: string }> }): string | null {
  if (OTRO_ALFABETO.test(titulo)) return 'titulo_en_otro_alfabeto';
  if (!sub) return null;
  if (SUBCATEGORIAS_DE_APARATO(sub)) {
    const principal = tokenizar(titulo).find((t) => !RELLENO.has(t) && !/^\d/.test(t));
    if (principal && PIEZAS.has(singular(principal)) && !/\bplacas? de induccion\b/.test(normalizarTexto(titulo))) return `recambio_o_accesorio(${principal})`;
    // El aparato sólo aparece DESPUÉS de «para/compatible»: es el destino de la pieza, no el producto.
    const deSub = ev?.nodos.filter((n) => n.nodo.nivel >= 2 && (n.nodo.id === sub || n.nodo.padre === sub)) ?? [];
    if (deSub.length && deSub.every((n) => n.fuente === 'D')) return 'recambio_o_accesorio(destino_tras_para)';
  }
  if (SUBCATEGORIAS_DE_COCINA_DOMESTICA.has(sub)) {
    const t = normalizarTexto(titulo);
    if (/\b(industrial|industriales|comercial|comerciales|hosteleria)\b/.test(t)) return 'uso_industrial';
    const capacidades = [...String(titulo).toLowerCase().matchAll(/(\d+(?:[.,]\d+)?)\s*(l|litros?|kg)\b/g)].map((m) => ({ n: Number(m[1].replace(',', '.')), u: m[2] }));
    if (capacidades.some((c) => (c.u === 'kg' ? c.n >= 3 : c.n >= 8))) return 'capacidad_industrial';
  }
  return null;
}
