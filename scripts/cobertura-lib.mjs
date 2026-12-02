/**
 * ==============================================================================
 * TREIDILOR — COBERTURA COMERCIAL POR CATEGORÍA (Equipo C · ronda 2)
 * ==============================================================================
 * Funciones PURAS (sin disco, sin red, sin IA) que usa `scripts/cobertura-analizar.mjs`
 * y que prueban `scripts/tests/cobertura-*.test.mjs`:
 *
 *   - analizarCatalogo()      fichas publicadas por categoría/subcategoría (asignada y clasificada);
 *   - analizarDescubiertos()  caché de afiliación por categoría/subcategoría, red, confianza y
 *                             «listo para el mercado» (fresco ≤ 14 días, mercado ES, envío verificado);
 *   - analizarInvestigacion() lo que ven los agentes 01/02/07/09 (research-sources.director.jsonl):
 *                             categoría de cada consulta y relevancia de cada fuente (producto de la
 *                             categoría, otra categoría, servicio que no es producto, sin señal);
 *   - matrizCobertura()       matriz final con estado por subcategoría (cubierta/escasa/hueco…);
 *   - PLAN_DESCUBRIMIENTO     búsquedas dirigidas por hueco (AliExpress y eBay ES), PREPARADAS y
 *                             NO ejecutadas, con estimarLlamadas() y validarPlan() (cada palabra clave
 *                             debe clasificarse en su subcategoría: nunca se rellena con productos ajenos).
 *
 * Reutiliza la taxonomía real (`src/lib/taxonomia/**`): no hay un segundo clasificador.
 * ==============================================================================
 */
import { TAXONOMIA, RAICES_APROBADAS, nodoPorId, rutaDe } from '../src/lib/taxonomia/arbol.ts';
import { clasificarProducto } from '../src/lib/taxonomia/clasificar.ts';

export const DIAS_FRESCURA = 14;
export const MERCADO_OBJETIVO = 'ES';
/** Umbrales de estado por subcategoría (fichas publicadas / descubiertos listos). */
export const UMBRALES_COBERTURA = Object.freeze({ cubierta: 5, ofertaSuficiente: 5 });

/** Subcategorías que el propietario ha señalado como huecos prioritarios (ids reales del árbol). */
export const HUECOS_FOCO = Object.freeze([
  'motor-movilidad--motociclismo',
  'motor-movilidad--cascos-y-equipamiento-motorista',
  'motor-movilidad--trail-adventure-y-touring',
  'motor-movilidad--accesorios-y-equipaje-moto',
  'motor-movilidad--navegacion-y-seguridad',
  'motor-movilidad--bicicletas-electricas',
  'motor-movilidad--patinetes-electricos',
  'deportes-outdoor--ciclismo-y-btt',
  'deportes-outdoor--camping',
  'deportes-outdoor--montana-y-escalada',
  'deportes-outdoor--trekking',
  'deportes-outdoor--senderismo',
  'jardin-bricolaje-herramientas--herramientas-electricas',
  'jardin-bricolaje-herramientas--herramientas-manuales',
  'jardin-bricolaje-herramientas--jardineria',
  'jardin-bricolaje-herramientas--riego',
  'belleza-salud-cuidado-personal--afeitado-y-depilacion',
  'belleza-salud-cuidado-personal--secadores-y-planchas',
  'belleza-salud-cuidado-personal--salud-bucodental',
  'belleza-salud-cuidado-personal--masaje-y-bienestar',
]);

/* ───────────────────────────── utilidades ───────────────────────────── */
const sumar = (obj, clave, n = 1) => { obj[clave] = (obj[clave] ?? 0) + n; return obj; };
const subDe = (r) => r.subcategoriaId ?? null;
export const nombreNodo = (id) => (id ? nodoPorId(id)?.nombre ?? id : null);

/** Esqueleto vacío de la matriz: las 7 raíces y todas sus subcategorías (nivel 2), también las vacías. */
export function esqueleto() {
  const m = {};
  for (const raiz of RAICES_APROBADAS) {
    m[raiz] = { id: raiz, nombre: nombreNodo(raiz), subcategorias: {} };
    for (const n of TAXONOMIA) if (n.padre === raiz) m[raiz].subcategorias[n.id] = { id: n.id, nombre: n.nombre };
  }
  return m;
}

/** ¿Producto «listo para el mercado»? (mismos criterios de la política por defecto que dependen del DATO, no del enlace). */
export function listoParaMercado(p, r, ahora = new Date(), dias = DIAS_FRESCURA, mercado = MERCADO_OBJETIVO) {
  const t = Date.parse(p.syncedAt ?? '');
  const fresco = Number.isFinite(t) && (ahora.getTime() - t) / 86_400_000 <= dias;
  const enMercado = String(p.mercado ?? '').toUpperCase() === mercado && p.envioAMercado === true;
  const clasificado = r.confianza === 'segura' || r.confianza === 'probable';
  return { fresco, enMercado, clasificado, listo: fresco && enMercado && clasificado && !p.estimated };
}

/* ───────────────────────────── catálogo publicado ───────────────────────────── */
/**
 * Fichas publicadas: por la categoría ASIGNADA (`category_id`/`subcategory_id`, lo que ve el comprador)
 * y por la clasificación de la taxonomía (dónde DEBERÍAN estar). Una ficha con categoría antigua cuenta
 * como «legado» en su raíz asignada.
 */
export function analizarCatalogo(productos) {
  const asignadas = {}; const clasificadas = {}; const porRed = {}; const legado = {};
  for (const p of productos) {
    const cat = p.category_id ?? null; const sub = p.subcategory_id ?? null;
    if (cat && RAICES_APROBADAS.includes(cat)) sumar(asignadas, sub ?? `${cat}::(sin subcategoría)`);
    else sumar(legado, cat ?? '(sin categoría)');
    if (cat) sumar(asignadas, `raiz:${cat}`);
    const r = clasificarProducto({ titulo: p.title ?? '', categoriaOrigen: p.category ?? null, categoryId: sub || cat || null, red: p.network ?? null });
    sumar(clasificadas, subDe(r) ?? (r.categoriaId ? `${r.categoriaId}::(sin subcategoría)` : `sin_categoria:${r.confianza}`));
    if (r.categoriaId) sumar(clasificadas, `raiz:${r.categoriaId}`);
    sumar(porRed, String(p.network ?? 'desconocida'));
  }
  return { total: productos.length, asignadas, clasificadas, legado, porRed };
}

/* ───────────────────────────── caché de descubiertos ───────────────────────────── */
export function analizarDescubiertos(descubiertos, { ahora = new Date(), dias = DIAS_FRESCURA, mercado = MERCADO_OBJETIVO } = {}) {
  const porSub = {}; const porRaiz = {}; const fuera = {}; const porRedMercado = {}; const sinCategoria = { dudosa: 0, sin_clasificar: 0 };
  const ejemplosFuera = {};
  for (const p of descubiertos) {
    const red = String(p.network ?? 'desconocida');
    const r = clasificarProducto({ titulo: p.title ?? '', categoriaOrigen: p.category ?? null, subcategoriaOrigen: p.subCategory ?? null, red });
    const estado = listoParaMercado(p, r, ahora, dias, mercado);
    sumar(porRedMercado, `${red}:${p.mercado ?? 'sin_mercado'}:${estado.fresco ? 'fresco' : 'antiguo'}`);
    const tema = /fuera_de_taxonomia: ([a-z,-]+)/.exec(r.motivo)?.[1];
    if (!r.categoriaId) {
      if (tema) { sumar(fuera, tema); (ejemplosFuera[tema] ??= []).length < 3 && ejemplosFuera[tema].push(String(p.title ?? '').slice(0, 90)); }
      else sumar(sinCategoria, r.confianza);
      continue;
    }
    const clave = subDe(r) ?? `${r.categoriaId}::(sin subcategoría)`;
    for (const [k, acc] of [[clave, porSub], [r.categoriaId, porRaiz]]) {
      const e = (acc[k] ??= { total: 0, listos: 0, porRed: {}, listosPorRed: {}, porConfianza: {} });
      e.total += 1; sumar(e.porRed, red); sumar(e.porConfianza, r.confianza);
      if (estado.listo) { e.listos += 1; sumar(e.listosPorRed, red); }
    }
  }
  return { total: descubiertos.length, porSub, porRaiz, fuera, ejemplosFuera, sinCategoria, porRedMercado };
}

/* ───────────────────────────── investigación (agentes 01/02/07/09) ───────────────────────────── */
/** Categoría raíz de una CONSULTA de investigación (se lee como una categoría de origen: «hogar» → hogar-cocina). */
export function categoriaDeConsulta(consulta) {
  const r = clasificarProducto({ titulo: consulta ?? '', categoriaOrigen: consulta ?? '' });
  return r.categoriaId ?? null;
}

/**
 * Relevancia de una fuente para el abastecimiento:
 *   servicio_no_producto  seguros, empleo doméstico, inmobiliaria… (tema `servicios-no-producto`);
 *   fuera_de_taxonomia    otro tema excluido (software, moda…);
 *   producto_categoria    apunta a la misma raíz que la consulta;
 *   otra_categoria        apunta a otra raíz de las 7;
 *   sin_senal             el título no dice nada de productos (blogs genéricos, portales…).
 */
export function relevanciaFuente(fuente, raizConsulta) {
  const r = clasificarProducto({ titulo: fuente?.titulo ?? '' });
  const tema = /fuera_de_taxonomia: ([a-z,-]+)/.exec(r.motivo)?.[1] ?? null;
  if (tema) return { tipo: tema.includes('servicios-no-producto') ? 'servicio_no_producto' : 'fuera_de_taxonomia', tema, categoriaId: null, subcategoriaId: null };
  if (!r.categoriaId) return { tipo: 'sin_senal', tema: null, categoriaId: null, subcategoriaId: null };
  return { tipo: raizConsulta && r.categoriaId === raizConsulta ? 'producto_categoria' : 'otra_categoria', tema: null, categoriaId: r.categoriaId, subcategoriaId: r.subcategoriaId };
}

export function analizarInvestigacion(registros) {
  const consultas = []; const porRaiz = {}; const porTipo = {}; const porSub = {}; const ruidoServicios = [];
  let fuentes = 0;
  for (const reg of registros) {
    const raiz = categoriaDeConsulta(reg.consulta);
    const tipos = {};
    for (const f of reg.fuentes ?? []) {
      fuentes += 1;
      const rel = relevanciaFuente(f, raiz);
      sumar(tipos, rel.tipo); sumar(porTipo, rel.tipo);
      if (rel.subcategoriaId) sumar(porSub, rel.subcategoriaId);
      if (rel.tipo === 'servicio_no_producto' && ruidoServicios.length < 40) ruidoServicios.push({ consulta: reg.consulta, titulo: String(f.titulo ?? '').slice(0, 100), dominio: dominioDe(f.url) });
    }
    sumar(porRaiz, raiz ?? 'generica');
    consultas.push({ en: reg.en ?? null, via: reg.via ?? 'director', pais: reg.pais ?? null, consulta: reg.consulta, categoria: raiz ?? 'generica', fuentes: (reg.fuentes ?? []).length, tipos });
  }
  const raicesSinInvestigar = RAICES_APROBADAS.filter((r) => !porRaiz[r]);
  return { registros: registros.length, fuentes, porRaiz, porTipo, porSub, raicesSinInvestigar, consultas, ruidoServicios };
}

const dominioDe = (url) => { try { return new URL(String(url)).hostname.replace(/^www\./, ''); } catch { return null; } };

/** Lee un JSONL tolerando líneas corruptas (se cuentan, no rompen el análisis). */
export function leerJsonl(texto) {
  const registros = []; let corruptas = 0;
  for (const linea of String(texto ?? '').split(/\r?\n/)) {
    if (!linea.trim()) continue;
    try { registros.push(JSON.parse(linea)); } catch { corruptas += 1; }
  }
  return { registros, corruptas };
}

/* ───────────────────────────── matriz de cobertura ───────────────────────────── */
/**
 * Estado por subcategoría:
 *   cubierta         ≥ 5 fichas publicadas;
 *   escasa           1-4 fichas publicadas;
 *   vacia_con_oferta 0 fichas, pero ≥ 5 descubiertos listos para ES (basta con importar);
 *   hueco            0 fichas y < 5 listos: hace falta DESCUBRIR (o proveedor nuevo).
 */
export function estadoSubcategoria(publicadas, listos, U = UMBRALES_COBERTURA) {
  if (publicadas >= U.cubierta) return 'cubierta';
  if (publicadas > 0) return 'escasa';
  return listos >= U.ofertaSuficiente ? 'vacia_con_oferta' : 'hueco';
}

export function matrizCobertura({ catalogo, descubiertos, investigacion = null, admitidos = null }) {
  const m = esqueleto();
  const filas = [];
  for (const raiz of RAICES_APROBADAS) {
    const nodo = m[raiz];
    nodo.publicadas = catalogo.asignadas[`raiz:${raiz}`] ?? 0;
    nodo.descubiertos = descubiertos.porRaiz[raiz]?.total ?? 0;
    nodo.listos = descubiertos.porRaiz[raiz]?.listos ?? 0;
    nodo.investigacion = investigacion?.porRaiz?.[raiz] ?? 0;
    for (const sub of Object.values(nodo.subcategorias)) {
      const d = descubiertos.porSub[sub.id];
      sub.publicadas = catalogo.asignadas[sub.id] ?? 0;
      sub.publicadasSegunTaxonomia = catalogo.clasificadas[sub.id] ?? 0;
      sub.descubiertos = d?.total ?? 0;
      sub.listos = d?.listos ?? 0;
      sub.listosPorRed = d?.listosPorRed ?? {};
      sub.porRed = d?.porRed ?? {};
      sub.admitidosPolitica = admitidos?.porSub?.[sub.id] ?? null;
      sub.senalesInvestigacion = investigacion?.porSub?.[sub.id] ?? 0;
      sub.estado = estadoSubcategoria(sub.publicadas, sub.listos);
      sub.foco = HUECOS_FOCO.includes(sub.id);
      filas.push({ raiz, ...sub });
    }
  }
  const huecos = filas.filter((f) => f.estado === 'hueco');
  return { matriz: m, filas, huecos: huecos.map((f) => f.id), huecosFoco: huecos.filter((f) => f.foco).map((f) => f.id) };
}

/* ───────────────────────────── plan de descubrimiento dirigido ───────────────────────────── */
/**
 * Búsquedas PREPARADAS (no ejecutadas) para los huecos. Mecanismos existentes:
 *   - AliExpress: lista de palabras clave como `CATALOG_KEYWORDS` (aliexpress.affiliate.product.query,
 *     ship_to_country=ES, 20 por consulta, enlace `s.click` incluido en la respuesta: 1 llamada/consulta);
 *   - eBay: `searchCatalogBatch(connector, { query, limit: 20, mercado: 'ES' })` (EBAY_ES + deliveryCountry:ES;
 *     HOY el conector pide un token OAuth en CADA búsqueda: 2 llamadas/consulta).
 * Cada palabra clave está escrita para que la taxonomía la clasifique en SU subcategoría (validarPlan lo
 * comprueba): un término ambiguo se descarta en lugar de rellenar la categoría con productos ajenos.
 */
export const PLAN_DESCUBRIMIENTO = Object.freeze([
  // ── Motor y movilidad ──
  { sub: 'motor-movilidad--cascos-y-equipamiento-motorista', prioridad: 1, aliexpress: ['casco moto integral', 'guantes moto', 'intercomunicador moto'], ebay: ['casco moto integral', 'chaqueta moto', 'guantes moto', 'botas de moto'] },
  { sub: 'motor-movilidad--accesorios-y-equipaje-moto', prioridad: 1, aliexpress: ['alforjas moto', 'bolsa de deposito', 'soporte movil moto'], ebay: ['baul moto', 'alforjas moto', 'maletas laterales'] },
  { sub: 'motor-movilidad--navegacion-y-seguridad', prioridad: 1, aliexpress: ['dashcam', 'baliza v16', 'gps moto'], ebay: ['navegador gps', 'baliza v16', 'camara salpicadero'] },
  { sub: 'motor-movilidad--patinetes-electricos', prioridad: 1, aliexpress: ['rueda patinete', 'neumatico patinete'], ebay: ['patinete electrico', 'segway ninebot'] },
  { sub: 'motor-movilidad--bicicletas-electricas', prioridad: 2, aliexpress: ['kit bicicleta electrica', 'bateria bicicleta electrica'], ebay: ['bicicleta electrica', 'e mtb'] },
  { sub: 'motor-movilidad--recambios-y-mantenimiento-moto', prioridad: 2, aliexpress: ['kit de arrastre', 'caballete moto'], ebay: ['bateria moto', 'pastillas de freno moto'] },
  { sub: 'motor-movilidad--trail-adventure-y-touring', prioridad: 3, aliexpress: [], ebay: ['moto trail'], nota: 'Sin términos de producto propios: lo trail se cubre con equipaje y equipamiento. «moto trail» en eBay ES trae sobre todo motos completas (fuera de afiliación útil); revisar antes de ampliarlo.' },
  // ── Deportes y outdoor ──
  { sub: 'deportes-outdoor--ciclismo-y-btt', prioridad: 1, aliexpress: ['luz bicicleta', 'casco bici', 'ciclocomputador', 'candado bicicleta'], ebay: ['casco ciclismo', 'rodillo bicicleta', 'pedales'] },
  { sub: 'deportes-outdoor--camping', prioridad: 1, aliexpress: ['linterna frontal', 'hornillo de gas', 'saco de dormir'], ebay: ['tienda de campana', 'saco de dormir', 'esterilla camping'] },
  { sub: 'deportes-outdoor--trekking', prioridad: 1, aliexpress: ['mochila de hidratacion', 'polainas'], ebay: ['mochila trekking', 'chaqueta softshell'] },
  { sub: 'deportes-outdoor--senderismo', prioridad: 2, aliexpress: ['bastones de senderismo', 'botella termica'], ebay: ['botas de senderismo', 'bastones de senderismo'] },
  { sub: 'deportes-outdoor--montana-y-escalada', prioridad: 2, aliexpress: ['mosqueton', 'arnes de escalada'], ebay: ['pies de gato', 'crampones'] },
  // ── Jardín, bricolaje y herramientas ──
  { sub: 'jardin-bricolaje-herramientas--herramientas-electricas', prioridad: 1, aliexpress: ['taladro atornillador', 'amoladora', 'multiherramienta'], ebay: ['taladro percutor', 'sierra circular', 'lijadora'] },
  { sub: 'jardin-bricolaje-herramientas--herramientas-manuales', prioridad: 1, aliexpress: ['juego de destornilladores', 'medidor laser', 'multimetro'], ebay: ['caja de herramientas', 'juego de llaves', 'nivel laser'] },
  { sub: 'jardin-bricolaje-herramientas--jardineria', prioridad: 1, aliexpress: ['tijeras de podar', 'cortasetos'], ebay: ['cortacesped', 'desbrozadora', 'robot cortacesped'] },
  { sub: 'jardin-bricolaje-herramientas--riego', prioridad: 2, aliexpress: ['programador de riego', 'pistola de riego'], ebay: ['manguera', 'riego por goteo'] },
  // ── Belleza, salud y cuidado personal ──
  { sub: 'belleza-salud-cuidado-personal--afeitado-y-depilacion', prioridad: 1, aliexpress: ['recortadora de barba', 'cortapelos', 'depiladora ipl'], ebay: ['afeitadora electrica', 'recortadora de barba'] },
  { sub: 'belleza-salud-cuidado-personal--secadores-y-planchas', prioridad: 1, aliexpress: ['plancha de pelo', 'cepillo secador'], ebay: ['secador de pelo', 'plancha alisadora'] },
  { sub: 'belleza-salud-cuidado-personal--salud-bucodental', prioridad: 2, aliexpress: ['irrigador dental', 'cepillo de dientes electrico'], ebay: ['cepillo de dientes electrico', 'irrigador dental'] },
  { sub: 'belleza-salud-cuidado-personal--masaje-y-bienestar', prioridad: 2, aliexpress: ['pistola de masaje', 'masajeador cervical'], ebay: ['pistola de masaje', 'masajeador de pies'] },
]);

/** Llamadas por consulta y proveedor (ver comentario de PLAN_DESCUBRIMIENTO). */
export const LLAMADAS_POR_CONSULTA = Object.freeze({ aliexpress: 1, ebay: 2 });
export const RESULTADOS_POR_CONSULTA = 20;

/** Estimación de llamadas y productos brutos (techo) del plan. Coste monetario: 0 € (APIs de afiliado propias de cada red). */
export function estimarLlamadas(plan = PLAN_DESCUBRIMIENTO, { paginas = 1, prioridadMaxima = 3 } = {}) {
  const sel = plan.filter((e) => e.prioridad <= prioridadMaxima);
  const out = { entradas: sel.length, paginas, consultas: { aliexpress: 0, ebay: 0 }, llamadas: { aliexpress: 0, ebay: 0, total: 0 }, productosBrutosMax: 0, costeEuros: 0 };
  for (const e of sel) for (const red of ['aliexpress', 'ebay']) {
    const n = (e[red]?.length ?? 0) * paginas;
    out.consultas[red] += n;
    out.llamadas[red] += n * LLAMADAS_POR_CONSULTA[red];
    out.productosBrutosMax += n * RESULTADOS_POR_CONSULTA;
  }
  out.llamadas.total = out.llamadas.aliexpress + out.llamadas.ebay;
  return out;
}

/**
 * Comprueba que cada palabra clave del plan se clasifica (como título) en la subcategoría objetivo con
 * confianza ≥ probable. Devuelve la lista de términos que NO cumplen (debe estar vacía).
 */
export function validarPlan(plan = PLAN_DESCUBRIMIENTO) {
  const fallos = [];
  for (const e of plan) {
    if (!nodoPorId(e.sub)) { fallos.push({ sub: e.sub, termino: null, motivo: 'subcategoria_inexistente' }); continue; }
    for (const red of ['aliexpress', 'ebay']) for (const termino of e[red] ?? []) {
      const r = clasificarProducto({ titulo: termino });
      const ok = r.subcategoriaId === e.sub && (r.confianza === 'probable' || r.confianza === 'segura');
      if (!ok) fallos.push({ sub: e.sub, red, termino, obtenido: r.subcategoriaId ?? r.categoriaId, confianza: r.confianza });
    }
  }
  return fallos;
}

/** Plan limitado a los huecos detectados (para no gastar llamadas en lo que ya está cubierto). */
export function planParaHuecos(huecos, plan = PLAN_DESCUBRIMIENTO) {
  const set = new Set(huecos);
  return plan.filter((e) => set.has(e.sub));
}

/* ───────────────────────────── resumen legible ───────────────────────────── */
export function resumenTexto(res) {
  const L = [];
  L.push(`COBERTURA COMERCIAL — ${res.generadoEn}`);
  L.push(`Fichas publicadas: ${res.catalogo.total} · Descubiertos en caché: ${res.descubiertos.total} · Registros de investigación: ${res.investigacion?.registros ?? 0}`);
  L.push('');
  for (const raiz of RAICES_APROBADAS) {
    const n = res.cobertura.matriz[raiz];
    L.push(`■ ${n.nombre}: ${n.publicadas} publicadas · ${n.descubiertos} descubiertos · ${n.listos} listos ES · ${n.investigacion} consultas de investigación`);
    for (const s of Object.values(n.subcategorias)) {
      const adm = s.admitidosPolitica === null ? '' : ` · ${s.admitidosPolitica} admitidos política`;
      L.push(`   ${s.foco ? '*' : ' '} ${s.nombre.padEnd(46)} ${String(s.publicadas).padStart(3)} pub · ${String(s.descubiertos).padStart(4)} desc · ${String(s.listos).padStart(3)} listos${adm} → ${s.estado}`);
    }
  }
  L.push('');
  L.push(`Huecos (0 publicadas y < ${UMBRALES_COBERTURA.ofertaSuficiente} listos): ${res.cobertura.huecos.length} · de ellos foco del propietario: ${res.cobertura.huecosFoco.length}`);
  if (res.investigacion) {
    L.push(`Investigación por categoría: ${JSON.stringify(res.investigacion.porRaiz)} · sin investigar: ${res.investigacion.raicesSinInvestigar.join(', ') || 'ninguna'}`);
    L.push(`Relevancia de fuentes: ${JSON.stringify(res.investigacion.porTipo)}`);
  }
  L.push(`Fuera de taxonomía en la caché: ${JSON.stringify(res.descubiertos.fuera)}`);
  const e = res.plan.estimacion;
  L.push(`Plan dirigido (NO ejecutado): ${e.consultas.aliexpress} consultas AliExpress + ${e.consultas.ebay} eBay ES = ${e.llamadas.total} llamadas · ≤ ${e.productosBrutosMax} productos brutos · ${e.costeEuros} €`);
  L.push(`Términos del plan que no clasifican en su subcategoría: ${res.plan.fallosValidacion.length}`);
  return L.join('\n');
}

export { rutaDe };
