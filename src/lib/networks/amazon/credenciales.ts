/**
 * ==============================================================================
 * TREIDILOR — AMAZON CREATORS API · DE DÓNDE SALEN LAS CREDENCIALES
 * ==============================================================================
 * Un ÚNICO punto para el panel, el ciclo comercial y las pruebas. El panel y el entorno pueden tener credenciales DISTINTAS, así que:
 *
 *   PRECEDENCIA  1.º panel (credentials.json)  2.º AMAZON_CREATORS_CREDENTIAL_ID/_SECRET/_VERSION  3.º AMAZON_ACCESS_KEY/AMAZON_SECRET_KEY
 *   AMAZON_CREATORS_ORIGEN=panel|entorno  fija uno: si ese no sirve, NO se usa el otro.
 *
 * Un juego (ID + secreto + versión) se toma ENTERO de un sitio: nunca el ID de uno con el secreto de otro. Las claves antiguas de PA-API
 * (AKIA…) no valen aquí. El Partner Tag no es secreto: si el panel no lo tiene, se usa AMAZON_ASSOCIATE_TAG.
 *
 * Campos del panel (nombres internos sin cambiar, para que volver atrás no pierda nada): accessKey = Credential ID, secretKey = Credential
 * Secret, trackingId = Partner Tag, version, marketplace.
 * ==============================================================================
 */
import { getCredentialValues } from '../credentials';
import { huella } from './tokens';

export const VERSIONES = ['3.1', '3.2', '3.3'] as const;
export type VersionCredencial = (typeof VERSIONES)[number];
export const VERSION_POR_DEFECTO: VersionCredencial = '3.2';
/** La versión sólo decide el servidor del token (documentación «Using cURL», 26/12/2026). */
export const SERVIDOR_TOKEN: Record<VersionCredencial, { region: string; url: string }> = {
  '3.1': { region: 'Norteamérica (NA)', url: 'https://api.amazon.com/auth/o2/token' },
  '3.2': { region: 'Europa (EU)', url: 'https://api.amazon.co.uk/auth/o2/token' },
  '3.3': { region: 'Extremo Oriente (FE)', url: 'https://api.amazon.co.jp/auth/o2/token' },
};
/** TREIDILOR sólo opera Amazon.es (ver `mercados.ts`). */
export const MARKETPLACE = 'www.amazon.es';

export type OrigenCredenciales = 'panel' | 'entorno';
export interface CredencialesAmazon { id: string; secreto: string; etiqueta: string; version: VersionCredencial; marketplace: string; origen: OrigenCredenciales; variables?: string }
export interface ResolucionCredenciales {
  credenciales: CredencialesAmazon | null;
  /** Por qué no hay credenciales utilizables (sin secretos). */
  motivo: string;
  /** El otro origen, si también tiene un juego válido: ¿es el mismo? */
  alternativa: { origen: OrigenCredenciales; coincide: boolean } | null;
  forzado: OrigenCredenciales | null;
}

type Valores = Record<string, unknown>;
const t = (v: unknown): string => String(v ?? '').trim();

function juego(origen: OrigenCredenciales, v: { id: string; secreto: string; version: string; etiqueta: string; marketplace?: string }, variables?: string): { c: CredencialesAmazon | null; motivo: string } {
  const donde = origen === 'panel' ? 'panel' : 'entorno del servidor';
  if (!v.id && !v.secreto) return { c: null, motivo: `${donde}: sin configurar` };
  if (v.id && !v.id.startsWith('amzn1.')) return { c: null, motivo: `${donde}: el identificador no es de la Creators API (debe empezar por «amzn1.»)` };
  const faltan = [!v.id && 'Credential ID', !v.secreto && 'Credential Secret', !v.etiqueta && 'Partner Tag'].filter(Boolean);
  if (faltan.length) return { c: null, motivo: `${donde}: falta ${faltan.join(' y ')}` };
  const version = (v.version || VERSION_POR_DEFECTO) as VersionCredencial;
  if (!VERSIONES.includes(version)) return { c: null, motivo: `${donde}: versión de credencial no admitida` };
  if (v.marketplace && v.marketplace !== MARKETPLACE) return { c: null, motivo: `${donde}: sólo está habilitado ${MARKETPLACE}` };
  return { c: { id: v.id, secreto: v.secreto, etiqueta: v.etiqueta, version, marketplace: MARKETPLACE, origen, ...(variables ? { variables } : {}) }, motivo: '' };
}

export function resolverCredencialesAmazon(opts: { env?: NodeJS.ProcessEnv; panel?: Valores | null } = {}): ResolucionCredenciales {
  const env = opts.env ?? process.env;
  const p = opts.panel === undefined ? getCredentialValues('amazon') ?? {} : opts.panel ?? {};
  const etiquetaEnv = t(env.AMAZON_ASSOCIATE_TAG);
  const panel = juego('panel', { id: t(p.accessKey), secreto: t(p.secretKey), version: t(p.version), etiqueta: t(p.trackingId) || etiquetaEnv, marketplace: t(p.marketplace) });
  // Nombres nuevos si se ha escrito cualquiera de ellos; si no, los que ya usa el ciclo comercial.
  const nuevos = Boolean(t(env.AMAZON_CREATORS_CREDENTIAL_ID) || t(env.AMAZON_CREATORS_CREDENTIAL_SECRET));
  const entorno = juego('entorno', {
    id: t(nuevos ? env.AMAZON_CREATORS_CREDENTIAL_ID : env.AMAZON_ACCESS_KEY), secreto: t(nuevos ? env.AMAZON_CREATORS_CREDENTIAL_SECRET : env.AMAZON_SECRET_KEY),
    version: t(env.AMAZON_CREATORS_CREDENTIAL_VERSION), etiqueta: etiquetaEnv,
  }, nuevos ? 'AMAZON_CREATORS_*' : 'AMAZON_ACCESS_KEY / AMAZON_SECRET_KEY');
  const pedido = t(env.AMAZON_CREATORS_ORIGEN).toLowerCase();
  const forzado = pedido === 'panel' || pedido === 'entorno' ? pedido : null;
  const elegido = forzado === 'panel' ? panel : forzado === 'entorno' ? entorno : panel.c ? panel : entorno;
  const otro = elegido === panel ? entorno : panel;
  return {
    credenciales: elegido.c,
    motivo: elegido.c ? '' : forzado ? `Faltan credenciales de la Creators API (origen fijado: ${forzado}). ${elegido.motivo}.` : `Faltan credenciales de la Creators API. ${panel.motivo}; ${entorno.motivo}.`,
    alternativa: elegido.c && otro.c ? { origen: otro.c.origen, coincide: huella(otro.c) === huella(elegido.c) } : null,
    forzado,
  };
}

/**
 * Revisión de lo que se escribe en el formulario ANTES de guardarlo. Devuelve el motivo del rechazo o null. Al rotar la credencial hay que
 * escribir también el secreto nuevo: si no, el ID nuevo quedaría unido al secreto anterior (los campos vacíos conservan lo guardado).
 */
export function motivoNoGuardar(valores: Valores, previos: Valores | null): string | null {
  const id = t(valores.accessKey), secreto = t(valores.secretKey), etiqueta = t(valores.trackingId), version = t(valores.version), tienda = t(valores.marketplace);
  if (id && !id.startsWith('amzn1.')) return 'El Credential ID de la Creators API empieza por «amzn1.». Las claves antiguas de PA-API (AKIA…) ya no sirven.';
  if (id && !secreto && id !== t(previos?.accessKey)) return 'Has escrito un Credential ID nuevo: escribe también su Credential Secret.';
  if (!id && secreto && t(previos?.accessKey) && !t(previos?.accessKey).startsWith('amzn1.')) return 'Lo guardado es una clave antigua de PA-API: escribe el Credential ID y el Credential Secret de la Creators API.';
  if (etiqueta && !/^[a-z0-9][a-z0-9_-]{0,60}-21$/i.test(etiqueta)) return 'El Partner Tag de Amazon.es termina en «-21» (por ejemplo, tradylor-21).';
  if (version && !(VERSIONES as readonly string[]).includes(version)) return 'Elige la versión de credencial que muestra Amazon: 3.1, 3.2 o 3.3.';
  if (tienda && tienda !== MARKETPLACE) return `Sólo está habilitado ${MARKETPLACE}.`;
  return null;
}
