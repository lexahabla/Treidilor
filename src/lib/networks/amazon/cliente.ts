/**
 * ==============================================================================
 * TREIDILOR — CLIENTE ÚNICO DE AMAZON CREATORS API
 * ==============================================================================
 * Lo usan el panel (conector de red), el ciclo comercial (`comercio/amazon.ts`) y la importación en simulación.
 * Contrato: affiliate-program.amazon.com/creatorsapi/docs/en-us (leído 26/12/2026).
 *   Token     POST {servidor según versión}/auth/o2/token · client_credentials · scope creatorsapi::default · dura 3600 s
 *   Catálogo  POST https://creatorsapi.amazon/catalog/v1/{getItems|searchItems} · Bearer + x-marketplace · partnerTag obligatorio
 *   Límites   1 petición por segundo; getItems ≤ 10 ASIN; searchItems ≤ 10 por página y ≤ 10 páginas; precios en céntimos
 *
 * Reintentos: 5xx hasta 2 veces; fallo de red 1; token caducado 1 (con token nuevo). Un 429 NO se reintenta: se anota la espera y, hasta
 * que pase, no se vuelve a llamar. No imprime ni guarda credenciales, tokens ni cuerpos.
 * ==============================================================================
 */
import { antesDePeticion } from '../contadorPeticiones';
import { SERVIDOR_TOKEN, type CredencialesAmazon } from './credenciales';
import { AmazonCreatorsError, errorDeRed, errorDeRespuesta, datosDeRespuesta, type FaseAmazon } from './errores';
import { RECURSOS, leerItem, type ItemAmazon } from './items';
import { anotarEspera, descartarToken, esperaPendiente, huella, tokenDe } from './tokens';

const URL_API = 'https://creatorsapi.amazon/catalog/v1/';
const TIEMPO_MS = 20_000;
const RITMO_MS = 1_000;
export const MAX_ASIN = 10;
export const MAX_PAGINA = 10;

type Any = Record<string, any>;
export interface OpcionesCliente {
  credenciales: CredencialesAmazon;
  /** Nombre del proceso cuando nadie lo pide a mano: las «Condiciones para agentes» exigen «Agent/nombre» en el user agent. */
  agente?: string;
  fetchImpl?: typeof fetch;
  ahora?: () => number;
  dormir?: (ms: number) => Promise<void>;
}

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let siguienteTurno = 0;
/** Reparte las llamadas al catálogo a una por segundo en todo el proceso. */
async function turno(ahora: () => number, dormir: (ms: number) => Promise<void>): Promise<void> {
  const t = ahora();
  const falta = siguienteTurno - t;
  const espera = falta > 0 && falta <= 60_000 ? falta : 0; // más de un minuto = el reloj del sistema ha retrocedido
  siguienteTurno = t + espera + RITMO_MS;
  if (espera) await dormir(espera);
}

interface Respuesta { res: Response; json: Any | null; texto: string }

async function enviar(url: string, init: RequestInit, fase: FaseAmazon, o: OpcionesCliente): Promise<Respuesta> {
  antesDePeticion(); // presupuesto del descubrimiento (sin contador activo no hace nada)
  try {
    const res = await (o.fetchImpl ?? fetch)(url, { ...init, method: 'POST', signal: AbortSignal.timeout(TIEMPO_MS) });
    const texto = await res.text();
    let json: Any | null = null;
    try { const j = JSON.parse(texto); json = j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { json = null; }
    return { res, json, texto };
  } catch (error) {
    throw errorDeRed(error, fase);
  }
}

/** Repite los fallos pasajeros; el resto sale tal cual. */
async function conReintentos<T>(o: OpcionesCliente, hacer: () => Promise<T>): Promise<T> {
  const dormir = o.dormir ?? esperar;
  let red = 0, servicio = 0;
  for (;;) {
    try { return await hacer(); } catch (error) {
      if (!(error instanceof AmazonCreatorsError)) throw error;
      if (error.codigo === 'servicio' && servicio < 2) servicio += 1;
      else if (/^red_(dns|tiempo|conexion)$/.test(error.codigo) && red < 1) red += 1;
      else throw error;
      await dormir(500 * 2 ** (red + servicio - 1));
    }
  }
}

function comprobarEspera(clave: string, fase: FaseAmazon, ahora: number): void {
  const s = esperaPendiente(`${fase}:${clave}`, ahora);
  if (s) throw new AmazonCreatorsError('limite', { fase, esperaSegundos: s });
}
function fallar(r: Respuesta, clave: string, fase: FaseAmazon, ahora: number): never {
  const e = errorDeRespuesta(r.res, r.json, r.texto, fase);
  if (e.codigo === 'limite') anotarEspera(`${fase}:${clave}`, ahora + (e.datos.esperaSegundos ?? (fase === 'token' ? 300 : 60)) * 1000);
  throw e;
}

/** Token vigente de ESA credencial (lo pide sólo si no hay, o si está a punto de caducar). */
export async function obtenerToken(o: OpcionesCliente): Promise<string> {
  const { id, secreto, version } = o.credenciales;
  const ahora = o.ahora ?? Date.now;
  const clave = huella(o.credenciales);
  return tokenDe(clave, ahora, () => conReintentos(o, async () => {
    comprobarEspera(clave, 'token', ahora());
    const r = await enviar(SERVIDOR_TOKEN[version].url, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: id, client_secret: secreto, scope: 'creatorsapi::default' }) }, 'token', o);
    const valor = r.json?.access_token;
    if (!r.res.ok || typeof valor !== 'string' || !valor) fallar(r, clave, 'token', ahora());
    const dura = Number(r.json?.expires_in);
    return { valor, caduca: ahora() + (Number.isFinite(dura) && dura > 0 ? dura : 3600) * 1000 };
  }));
}

/** Petición autenticada al catálogo. Un token caducado se renueva UNA vez. */
async function pedir(operacion: 'getItems' | 'searchItems', cuerpo: Any, o: OpcionesCliente): Promise<Any> {
  const { etiqueta, marketplace } = o.credenciales;
  const ahora = o.ahora ?? Date.now;
  const clave = huella(o.credenciales);
  let renovado = false;
  for (;;) {
    const token = await obtenerToken(o);
    try {
      return await conReintentos(o, async () => {
        comprobarEspera(clave, 'catalogo', ahora());
        await turno(ahora, o.dormir ?? esperar);
        const r = await enviar(URL_API + operacion, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-marketplace': marketplace, ...(o.agente ? { 'User-Agent': `Treidilor/1.0 Agent/${o.agente}` } : {}) }, body: JSON.stringify({ partnerTag: etiqueta, marketplace, ...cuerpo }) }, 'catalogo', o);
        if (!r.res.ok || !r.json) fallar(r, clave, 'catalogo', ahora());
        const j = r.json as Any;
        // Un 200 sin ninguna de las estructuras documentadas no se da por «sin resultados».
        if (!['itemsResult', 'itemResults', 'items', 'searchResult', 'errors'].some((k) => k in j)) throw new AmazonCreatorsError('respuesta_inesperada', datosDeRespuesta(r.res, j, r.texto, 'catalogo'));
        return j;
      });
    } catch (error) {
      if (error instanceof AmazonCreatorsError && error.codigo === 'token_invalido') {
        descartarToken(clave, token);
        if (!renovado) { renovado = true; continue; }
      }
      throw error;
    }
  }
}

export interface ResultadoItems { items: ItemAmazon[]; /** ASIN pedidos que Amazon no ha devuelto. */ ausentes: string[] }

/** GetItems: hasta 10 ASIN. Amazon puede devolver unos sí y otros no, y en otro orden. */
export async function getItems(asins: string[], o: OpcionesCliente & { recursos?: readonly string[] }): Promise<ResultadoItems> {
  const ids = [...new Set(asins.map((a) => String(a).trim().toUpperCase()))].filter((a) => /^[A-Z0-9]{10}$/.test(a));
  if (!ids.length) return { items: [], ausentes: [] };
  if (ids.length > MAX_ASIN) throw new Error(`GetItems admite ${MAX_ASIN} ASIN por petición.`);
  let j: Any;
  try {
    j = await pedir('getItems', { itemIds: ids, itemIdType: 'ASIN', resources: o.recursos ?? RECURSOS.ficha }, o);
  } catch (error) {
    if (error instanceof AmazonCreatorsError && error.codigo === 'no_encontrado') return { items: [], ausentes: ids };
    throw error;
  }
  // La documentación escribe el contenedor de tres formas («itemsResult», «itemResults» y suelto).
  const crudos = (j.itemsResult?.items ?? j.itemResults?.items ?? j.items ?? []) as Any[];
  const items = (Array.isArray(crudos) ? crudos : []).map(leerItem).filter((x): x is ItemAmazon => Boolean(x) && ids.includes(x!.asin));
  return { items, ausentes: ids.filter((a) => !items.some((x) => x.asin === a)) };
}

export interface BusquedaAmazon { palabras: string; pagina?: number; cuantos?: number; /** `SearchIndex` oficial (`categorias.ts`). */ indice?: string; precioMin?: number; precioMax?: number; recursos?: readonly string[] }
export interface ResultadoBusqueda { items: ItemAmazon[]; total: number | null; pagina: number }

/** SearchItems. `precioMin`/`precioMax` en euros (la API los quiere en céntimos). */
export async function searchItems(b: BusquedaAmazon, o: OpcionesCliente): Promise<ResultadoBusqueda> {
  const pagina = Math.max(1, Math.floor(b.pagina ?? 1));
  const vacio: ResultadoBusqueda = { items: [], total: null, pagina };
  const palabras = b.palabras.trim().slice(0, 100);
  if (!palabras || pagina > MAX_PAGINA) return vacio;
  const centimos = (n?: number) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : undefined);
  try {
    const j = await pedir('searchItems', {
      keywords: palabras, itemCount: Math.min(10, Math.max(1, Math.floor(b.cuantos ?? 10))), ...(pagina > 1 ? { itemPage: pagina } : {}),
      searchIndex: b.indice, minPrice: centimos(b.precioMin), maxPrice: centimos(b.precioMax), resources: b.recursos ?? RECURSOS.ficha,
    }, o);
    const items = (Array.isArray(j.searchResult?.items) ? j.searchResult.items : []).map(leerItem).filter(Boolean) as ItemAmazon[];
    return { items, total: Number.isFinite(j.searchResult?.totalResultCount) ? j.searchResult.totalResultCount : null, pagina };
  } catch (error) {
    if (error instanceof AmazonCreatorsError && error.codigo === 'no_encontrado') return { ...vacio, total: 0 };
    throw error;
  }
}

