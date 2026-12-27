/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · DIRECTOR DE FUENTES
 * ==============================================================================
 * Registro único de las fuentes comerciales: qué hay, en qué estado, con qué
 * límites y condiciones. El estado se calcula con lo observado (credenciales
 * presentes, último resultado, pausas); lo declarado lleva documentación.
 * El descubrimiento de fuentes nuevas sólo las ANOTA como «descubierta»: nunca
 * crea cuentas, acepta condiciones ni activa nada.
 * ==============================================================================
 */
import { escribirJson, leerJson } from '../abastecimiento/almacen';
import { getMergedCredentialValues } from '../networks/credentials';
import { resolverCredencialesAmazon } from '../networks/amazon/credenciales';
import { puertaAmazon } from '../networks/amazon/puertas';
import { nodoPorId, RAICES_APROBADAS } from '../taxonomia/arbol';
import { ANUNCIANTES, EXCLUIDOS } from './anunciantes';
import { consultar, type Investigacion, type OpcionesInvestigacion } from './investigacion';

export const ARCHIVO_FUENTES = 'comercio-fuentes.json';

export type EstadoFuente = 'OPERATIVA' | 'DEGRADADA' | 'AUTENTICACION_CADUCADA' | 'SIN_SERVICIO' | 'LIMITADA' | 'SIN_PRODUCTOS_UTILES' | 'PENDIENTE_DE_CONFIGURACION' | 'DESCUBIERTA' | 'DESACTIVADA';

export interface Fuente {
  id: string; nombre: string; tipo: string; documentacion: string; estado: EstadoFuente; autenticacion: string; comprobadaEn: string | null;
  categorias: string; mercados: string; monedas: string; comision: string; calidad: string; costes: string; condiciones: string; incidencia: string;
}

export interface Observacion { estado?: EstadoFuente; incidencia?: string; en: string }
export interface Descubierta { dominio: string; titulo: string; url: string; categoria: string; descubiertaEn: string }
export interface RegistroFuentes { observaciones: Record<string, Observacion>; descubiertas: Record<string, Descubierta> }

export const leerFuentes = (): RegistroFuentes => ({ observaciones: {}, descubiertas: {}, ...leerJson<Partial<RegistroFuentes>>(ARCHIVO_FUENTES, {}) });
export const guardarFuentes = (r: RegistroFuentes): void => escribirJson(ARCHIVO_FUENTES, r);
export function observar(id: string, estado: EstadoFuente, incidencia: string, ahora = new Date()): void {
  const r = leerFuentes(); r.observaciones[id] = { estado, incidencia: incidencia.slice(0, 240), en: ahora.toISOString() }; guardarFuentes(r);
}

/**
 * Motivo por el que el ciclo no usa una fuente aunque esté conectada, o null. Se calcula al leer y NO se anota como observación: así se
 * conserva la última comprobación real y, al abrir el permiso, deja de figurar como desactivada sin tocar nada.
 */
export const motivoDesactivada = (id: string): string | null => (id === 'amazon' && !puertaAmazon('descubrimiento').abierta
  ? 'Función desactivada: el ciclo no busca en Amazon mientras su descubrimiento automático esté cerrado. La conexión no cambia.' : null);

const credenciales = (red: string): string[] => { try { return Object.entries(getMergedCredentialValues(red) ?? {}).filter(([, v]) => String(v ?? '').trim()).map(([k]) => k); } catch { return []; } };
const env = (n: string) => Boolean(String(process.env[n] ?? '').trim());

type Base = Omit<Fuente, 'estado' | 'autenticacion' | 'comprobadaEn' | 'incidencia'> & { conectada: () => boolean; porDefecto?: EstadoFuente; nota?: string };
const BASE: Base[] = [
  { id: 'aliexpress', nombre: 'AliExpress Affiliate API', tipo: 'API oficial', documentacion: 'https://openservice.aliexpress.com/doc/api.htm', conectada: () => credenciales('aliexpress').length >= 2, categorias: 'las 7', mercados: 'ES', monedas: 'EUR', comision: 'por anuncio', calidad: 'precio y SKU; sin nombre de variante, existencias ni descripción', costes: 'sin coste; 30 búsquedas al día por política', condiciones: 'permiso de variantes no concedido', porDefecto: 'LIMITADA', nota: 'Sirve para descubrir y vigilar precios; no publica sola.' },
  { id: 'awin', nombre: 'Awin (feed directo)', tipo: 'feed de producto', documentacion: 'https://wiki.awin.com/index.php/Product_Feed', conectada: () => env('AWIN_FEED_URL') || credenciales('awin').length > 0, categorias: 'bricolaje, higiene, hogar', mercados: 'ES (anunciante verificado)', monedas: 'EUR', comision: 'según anunciante', calidad: 'GTIN, existencias, descripción', costes: 'sin coste', condiciones: 'sólo anunciantes declarados con evidencia', porDefecto: 'OPERATIVA' },
  { id: 'ladrogueria', nombre: ANUNCIANTES[0].nombre, tipo: 'anunciante Awin + ficha pública', documentacion: ANUNCIANTES[0].evidencias[0].url, conectada: () => true, categorias: 'bricolaje, higiene, hogar', mercados: 'ES peninsular y PT', monedas: 'EUR', comision: 'hasta 5 %', calidad: 'precio, existencias, GTIN y envío en datos estructurados', costes: 'sin coste', condiciones: ANUNCIANTES[0].envio, porDefecto: 'OPERATIVA' },
  { id: 'mibro', nombre: 'Mibro', tipo: 'anunciante Awin + ficha pública', documentacion: 'https://ui.awin.com/merchant-profile/131533', conectada: () => true, categorias: 'electrónica', mercados: 'ES y UE', monedas: 'EUR', comision: '12 %', calidad: 'precio, existencias, variante y GTIN del feed', costes: 'sin coste', condiciones: 'alta en el programa recomendada (hoy «soft membership»)', porDefecto: 'OPERATIVA' },
  { id: 'isinwheel', nombre: 'isinwheel.ES', tipo: 'anunciante Awin', documentacion: 'https://ui.awin.com/merchant-profile/59763', conectada: () => true, categorias: 'motor y movilidad', mercados: 'ES', monedas: 'EUR', comision: '3 % + bonos', calidad: 'feed con existencias; fichas con variantes', costes: 'sin coste', condiciones: 'su perfil exige solicitar la adhesión y ser aprobado', porDefecto: 'PENDIENTE_DE_CONFIGURACION' },
  { id: 'amazon', nombre: 'Amazon (Creators API)', tipo: 'API oficial', documentacion: 'https://affiliate-program.amazon.com/creatorsapi/docs/en-us/get-started/using-curl', conectada: () => Boolean(resolverCredencialesAmazon().credenciales), categorias: 'las 7', mercados: 'ES', monedas: 'EUR', comision: 'según categoría', calidad: 'precio, disponibilidad, características, posición en ventas', costes: 'sin coste; exige ventas atribuidas', condiciones: '10 ventas cualificadas en los últimos 30 días', porDefecto: 'LIMITADA', nota: 'ScraperAPI no se usa: consume créditos y elude protecciones.' },
  { id: 'ebay', nombre: 'eBay Partner Network', tipo: 'API oficial', documentacion: 'https://developer.ebay.com/api-docs/buy/browse/overview.html', conectada: () => credenciales('ebay').length >= 2, categorias: 'varias', mercados: 'ES y otros', monedas: 'EUR', comision: 'según categoría', calidad: 'detalle con existencias por comprobar', costes: 'cuota gratuita de la API', condiciones: 'titularidad de la campaña sin confirmar', porDefecto: 'PENDIENTE_DE_CONFIGURACION', nota: 'No se consulta hasta confirmar la campaña.' },
  { id: 'cj', nombre: 'CJ Affiliate', tipo: 'API oficial', documentacion: 'https://developers.cj.com/', conectada: () => credenciales('cj').length > 0, categorias: 'según programas', mercados: '—', monedas: '—', comision: 'según programa', calidad: 'no comprobada', costes: 'alta gratuita', condiciones: 'requiere cuenta y aprobación', porDefecto: 'PENDIENTE_DE_CONFIGURACION' },
  { id: 'admitad', nombre: 'Admitad', tipo: 'API y feeds', documentacion: 'https://developers.admitad.com/', conectada: () => credenciales('admitad').length > 0, categorias: 'según programas', mercados: '—', monedas: '—', comision: 'según programa', calidad: 'no comprobada', costes: 'alta gratuita', condiciones: 'requiere cuenta y aprobación', porDefecto: 'PENDIENTE_DE_CONFIGURACION' },
  { id: 'temu', nombre: 'Temu (Apify)', tipo: 'extracción de pago', documentacion: 'https://apify.com/', conectada: () => env('APIFY_TOKEN'), categorias: 'varias', mercados: 'ES', monedas: 'EUR', comision: 'sin enlace automático', calidad: 'variantes y existencias', costes: 'de pago por ejecución', condiciones: 'excluida hasta resolver la afiliación', porDefecto: 'DESACTIVADA' },
  { id: 'importador_json', nombre: 'Importador JSON universal', tipo: 'interno', documentacion: '/upayp1b4/importar', conectada: () => true, categorias: 'las 7', mercados: 'todos', monedas: 'EUR', comision: '—', calidad: 'la de los datos que recibe', costes: 'sin coste', condiciones: 'revisión de moneda e identidad', porDefecto: 'OPERATIVA' },
  { id: 'tavily', nombre: 'Tavily', tipo: 'buscador', documentacion: 'https://docs.tavily.com/', conectada: () => env('TAVILY_API_KEY'), categorias: 'investigación', mercados: 'ES', monedas: '—', comision: '—', calidad: 'extractos de páginas externas', costes: 'plan gratuito; 20 créditos al día', condiciones: 'sin pago por uso', porDefecto: 'OPERATIVA' },
  { id: 'google_trends', nombre: 'Tendencias de Google (RSS)', tipo: 'fuente pública', documentacion: 'https://trends.google.com/trending/rss?geo=ES', conectada: () => true, categorias: 'generales', mercados: 'ES', monedas: '—', comision: '—', calidad: 'sólo tendencias del día', costes: 'sin coste', condiciones: 'uso moderado', porDefecto: 'OPERATIVA' },
];

export function listaDeFuentes(): { fuentes: Fuente[]; descubiertas: Descubierta[]; excluidos: Array<{ nombre: string; motivo: string }> } {
  const r = leerFuentes();
  const fuentes = BASE.map(({ conectada, porDefecto, nota, ...b }): Fuente => {
    const o = r.observaciones[b.id];
    const ok = conectada();
    const desactivada = ok ? motivoDesactivada(b.id) : null;
    const estado: EstadoFuente = porDefecto === 'DESACTIVADA' || desactivada ? 'DESACTIVADA' : !ok ? 'PENDIENTE_DE_CONFIGURACION' : o?.estado ?? porDefecto ?? 'OPERATIVA';
    return { ...b, estado, autenticacion: ok ? 'credenciales presentes' : 'sin credenciales', comprobadaEn: o?.en ?? null, incidencia: desactivada ?? o?.incidencia ?? nota ?? '' };
  });
  return { fuentes, descubiertas: Object.values(r.descubiertas).sort((a, b) => b.descubiertaEn.localeCompare(a.descubiertaEn)), excluidos: EXCLUIDOS.map((e) => ({ nombre: e.nombre, motivo: e.motivo })) };
}

const CONOCIDOS = /aliexpress|amazon|ebay|awin|cj\.com|admitad|temu|tavily|google|youtube|facebook|instagram|reddit|wikipedia|ladrogueria/i;
const PARECE_FUENTE = /afiliad|affiliate|feed|partner/i;

/** Una consulta por ciclo (rota por categoría): anota dominios con programa de afiliados o feed. No activa nada. */
export async function descubrirFuentes(inv: Investigacion, opts: OpcionesInvestigacion = {}): Promise<{ consultas: number; nuevas: number }> {
  const ahora = opts.ahora ?? new Date();
  const raiz = RAICES_APROBADAS[Math.floor(ahora.getTime() / 86_400_000) % RAICES_APROBADAS.length];
  const clave = `fuentes|${raiz}`;
  const llamada = await consultar(inv, { clave, tipo: 'competencia', ambito: raiz, consulta: `programa de afiliados con feed de productos tienda online España ${nodoPorId(raiz)!.nombre}`.slice(0, 190) }, opts);
  const r = leerFuentes();
  let nuevas = 0;
  for (const f of inv.consultas[clave]?.fuentes ?? []) {
    let dominio = ''; try { dominio = new URL(f.url).hostname.replace(/^www\./, ''); } catch { continue; }
    if (!dominio || CONOCIDOS.test(dominio) || r.descubiertas[dominio] || !PARECE_FUENTE.test(`${f.titulo} ${f.extracto} ${f.url}`)) continue;
    r.descubiertas[dominio] = { dominio, titulo: f.titulo, url: f.url, categoria: raiz, descubiertaEn: ahora.toISOString() };
    nuevas += 1;
  }
  const lista = Object.values(r.descubiertas).sort((a, b) => b.descubiertaEn.localeCompare(a.descubiertaEn)).slice(0, 100);
  r.descubiertas = Object.fromEntries(lista.map((d) => [d.dominio, d]));
  guardarFuentes(r);
  return { consultas: llamada ? 1 : 0, nuevas };
}
