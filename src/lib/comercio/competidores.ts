/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · PRECIOS PUBLICADOS POR OTRAS TIENDAS
 * ==============================================================================
 * Los extractos del buscador no traen precios. Aquí se leen los que las propias
 * páginas devueltas por la búsqueda publican en datos estructurados
 * (schema.org/Product):
 *  - sólo https, respetando robots.txt; nada de marketplaces con condiciones que
 *    prohíben el acceso automático, ni de la tienda propia;
 *  - sólo si es EL MISMO producto: mismo GTIN o marca y modelo exactos (un
 *    accesorio o una versión «Pro», «Ti»… no valen);
 *  - una sola oferta en euros, con existencias no negadas y precio del mismo
 *    orden de magnitud. Ante la duda, no se cuenta.
 * No sustituye ni relaja ningún control: sólo aporta una observación que faltaba.
 * ==============================================================================
 */
import { AGENTE } from './fichaComercio';
import type { Fuente } from './investigacion';

export interface PrecioObservado { url: string; dominio: string; precio: number; nombre: string; identidad: 'gtin' | 'modelo'; consultadoEn: string }
/** Registro de una comparación. `directa`: leído en los datos estructurados de la tienda; `extracto`: citado por el buscador. */
export interface Comparacion { url: string; comercio: string; modelo: string; variante: string; precio: number; observadoEn: string | null; metodo: 'directa' | 'extracto' }
/** Texto que sigue al primer separador del título («… - Black»): la variante tal como se anuncia; vacío si no la declara. */
export const varianteDe = (titulo: string) => titulo.split(/\s[-–]\s/).slice(1).join(' - ').slice(0, 80);
export interface ProductoBuscado { marca: string; titulo: string; gtin: string; precio: number }
export interface ResultadoCompetencia { precios: PrecioObservado[]; revisadas: Array<{ dominio: string; resultado: string }> }

const EXCLUIDOS = /(^|\.)(amazon\.[a-z.]+|aliexpress\.[a-z.]+|ebay\.[a-z.]+|wallapop\.com|milanuncios\.com|temu\.com|tavily\.com|youtube\.com|reddit\.com|facebook\.com|instagram\.com|tiktok\.com)$/;
const ACCESORIO = /\b(correa|cargador|protector|funda|cable|repuesto|recambio|compatible|soporte|pulsera)\b/;
const VERSION = new Set(['ti', 'pro', 'lite', 'max', 'plus', 'mini', 'ultra', 'se', 's', '2', '3', '4', '5', '6', 'neo', 'active', 'kids', 'titanium', 'titan', 'titanio', 'premium', 'elite', 'sport', 'classic', 'solar', 'air', 'fe', 'xl', 'x', 'r', 'lte', 'cellular', 'nfc', 'v2', 'v3', 'gen']);
/** Variantes que cambian el producto aunque el nombre las ponga lejos del modelo. */
const VARIANTE_MAYOR = ['titanium', 'titanio', 'pro', 'ultra', 'lite'];
const normal = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sinCeros = (g: string) => g.replace(/^0+/, '');

/** Palabras del modelo: el título sin la marca y sin el sufijo de color o presentación (« - Black»). */
export function modeloDe(titulo: string, marca: string): string[] {
  const m = normal(marca).split(' ');
  return normal(titulo.split(/\s[-–]\s/)[0]).split(' ').filter((t) => t && !m.includes(t));
}

export function mismoProducto(p: ProductoBuscado, nombre: string, gtin: string | null): 'gtin' | 'modelo' | null {
  if (gtin && /^\d{8,14}$/.test(gtin)) return sinCeros(gtin) === sinCeros(p.gtin) ? 'gtin' : null; // un GTIN distinto descarta
  const n = ` ${normal(nombre)} `;
  const marca = normal(p.marca);
  const modelo = modeloDe(p.titulo, p.marca);
  // Un modelo de una sola palabra es demasiado genérico para identificarlo sin GTIN.
  if (!marca || modelo.length < 2 || !n.includes(` ${marca} `)) return null;
  const secuencia = ` ${modelo.join(' ')} `;
  const i = n.indexOf(secuencia);
  if (i < 0) return null;
  const siguiente = n.slice(i + secuencia.length).split(' ')[0];
  // Un accesorio se anuncia ANTES del modelo («Correa para …») o justo detrás («… correa»). «… doble correa» es el propio reloj.
  if (!ACCESORIO.test(` ${normal(p.titulo)} `) && (ACCESORIO.test(n.slice(0, i + 1)) || ACCESORIO.test(siguiente) || / (para|compatible) $/.test(n.slice(0, n.indexOf(` ${marca} `) + 1)))) return null;
  const propio = ` ${normal(p.titulo)} `;
  if (VARIANTE_MAYOR.some((v) => n.includes(` ${v} `) && !propio.includes(` ${v} `))) return null;
  return VERSION.has(siguiente) ? null : 'modelo';
}

/** robots.txt: reglas del grupo propio o, si no lo hay, de `*`; gana la coincidencia más larga. */
export function permitidoPorRobots(robots: string, ruta: string): boolean {
  const grupos: Array<{ agentes: string[]; reglas: Array<[boolean, string]> }> = [];
  let actual: (typeof grupos)[number] | null = null, cerrado = true;
  for (const linea of robots.split(/\r?\n/)) {
    const m = linea.replace(/#.*/, '').trim().match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const clave = m[1].toLowerCase(), valor = m[2].trim();
    if (clave === 'user-agent') { if (cerrado || !actual) { actual = { agentes: [], reglas: [] }; grupos.push(actual); cerrado = false; } actual.agentes.push(valor.toLowerCase()); }
    else if (clave === 'allow' || clave === 'disallow') { cerrado = true; if (actual && valor) actual.reglas.push([clave === 'allow', valor]); }
  }
  const propio = grupos.filter((g) => g.agentes.some((a) => a.includes('treidilorbot')));
  const reglas = (propio.length ? propio : grupos.filter((g) => g.agentes.includes('*'))).flatMap((g) => g.reglas);
  let mejor: [boolean, number] = [true, -1];
  for (const [permite, patron] of reglas) {
    const re = new RegExp(`^${patron.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$$/, '$')}`);
    if (re.test(ruta) && (patron.length > mejor[1] || (patron.length === mejor[1] && permite))) mejor = [permite, patron.length];
  }
  return mejor[0];
}

type Any = Record<string, any>;
const lista = (v: unknown): any[] => (Array.isArray(v) ? v : v == null ? [] : [v]);

/** El producto único de la página y su oferta única en euros; si hay ambigüedad, null. */
export function precioPublicado(html: string): { nombre: string; gtin: string | null; precio: number } | null {
  const productos: Any[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { for (const j of lista(JSON.parse(m[1]))) for (const n of lista(j?.['@graph'] ?? j)) if (lista(n?.['@type']).includes('Product')) productos.push(n); } catch { /* bloque ilegible */ }
  }
  if (productos.length !== 1) return null;
  const p = productos[0];
  let ofertas = lista(p.offers);
  if (ofertas.length === 1 && ofertas[0]?.['@type'] === 'AggregateOffer') ofertas = lista(ofertas[0].offers);
  const precios = new Set<number>();
  for (const o of ofertas) {
    const precio = Number(String(o?.price ?? '').replace(',', '.'));
    if (String(o?.priceCurrency ?? '').toUpperCase() !== 'EUR' || !(precio > 0) || /OutOfStock|SoldOut|Discontinued/i.test(String(o?.availability ?? ''))) continue;
    precios.add(precio);
  }
  if (precios.size !== 1) return null; // varios precios: no se sabe cuál es el de este producto
  const gtin = String(p.gtin13 ?? p.gtin ?? p.gtin14 ?? p.gtin8 ?? '').trim();
  return { nombre: String(p.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), gtin: gtin || null, precio: [...precios][0] };
}

export async function preciosDeCompetidores(p: ProductoBuscado, fuentes: Fuente[], propio: string, opts: { fetchImpl?: typeof fetch; ahora?: Date; maximo?: number; permitir?: () => boolean; anotar?: () => void } = {}): Promise<ResultadoCompetencia> {
  const f = opts.fetchImpl ?? fetch;
  const out: ResultadoCompetencia = { precios: [], revisadas: [] };
  const vistos = new Set<string>();
  let leidas = 0;
  for (const fuente of fuentes) {
    let u: URL;
    try { u = new URL(fuente.url); } catch { continue; }
    const dominio = u.hostname.toLowerCase().replace(/^www\./, '');
    if (u.protocol !== 'https:' || u.username || u.port || vistos.has(dominio)) continue;
    const anota = (resultado: string) => out.revisadas.push({ dominio, resultado });
    if (dominio === propio || dominio.endsWith(`.${propio}`) || EXCLUIDOS.test(dominio) || !dominio.includes('.') || /^[\d.]+$|^localhost/.test(dominio)) { anota('excluido'); continue; }
    if (leidas >= (opts.maximo ?? 5) || (opts.permitir && !opts.permitir())) break;
    vistos.add(dominio);
    try {
      const rob = await f(`${u.origin}/robots.txt`, { headers: { 'user-agent': AGENTE }, signal: AbortSignal.timeout(10_000) });
      if (rob.status >= 500 || rob.status === 401 || rob.status === 403) { anota('robots_no_accesible'); continue; }
      if (rob.ok && !permitidoPorRobots((await rob.text()).slice(0, 200_000), `${u.pathname}${u.search}`)) { anota('robots_lo_prohibe'); continue; }
      leidas += 1; opts.anotar?.();
      const r = await f(u.toString(), { headers: { 'user-agent': AGENTE, accept: 'text/html' }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) { anota(`http_${r.status}`); continue; }
      const dato = precioPublicado((await r.text()).slice(0, 2_000_000));
      if (!dato) { anota('sin_precio_estructurado_inequivoco'); continue; }
      const identidad = mismoProducto(p, dato.nombre, dato.gtin);
      if (!identidad) { anota('no_es_el_mismo_producto'); continue; }
      if (dato.precio < p.precio * 0.5 || dato.precio > p.precio * 2) { anota('precio_de_otro_orden'); continue; }
      out.precios.push({ url: u.toString(), dominio, precio: dato.precio, nombre: dato.nombre, identidad, consultadoEn: (opts.ahora ?? new Date()).toISOString() });
      anota('precio_leido');
    } catch (error) { anota(`red:${String((error as Error).message).slice(0, 40)}`); }
  }
  return out;
}
