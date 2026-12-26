/**
 * ==============================================================================
 * TREIDILOR — AMAZON CREATORS API · CLASIFICACIÓN DE ERRORES
 * ==============================================================================
 * Fuente: affiliate-program.amazon.com/creatorsapi/docs/en-us/troubleshooting/error-codes-and-messages (leída 26/12/2026).
 *
 * Cada error separa la FASE (token de acceso / catálogo) de la causa. Nunca se afirma un bloqueo de IP: una respuesta aislada no lo
 * demuestra (un 503, o una página HTML, sólo dicen que no hubo una respuesta válida). Tampoco se guarda el cuerpo, el token ni las claves:
 * únicamente HTTP, tipo de contenido, `type`/`reason` oficiales e identificador de la petición.
 * ==============================================================================
 */
import { ConnectorError } from '../connectors/base';

export type CodigoAmazon =
  | 'sin_credenciales' | 'credenciales_incorrectas' | 'token_invalido'
  | 'no_elegible' | 'acceso_denegado' | 'partner_tag' | 'marketplace' | 'peticion_invalida' | 'no_encontrado'
  | 'limite' | 'servicio' | 'respuesta_inesperada'
  | 'red_dns' | 'red_tls' | 'red_tiempo' | 'red_conexion';

export type FaseAmazon = 'configuracion' | 'token' | 'catalogo';

export interface DatosError {
  fase: FaseAmazon;
  http?: number;
  /** `type` oficial (sin espacio de nombres). */
  tipo?: string;
  /** `reason` oficial. */
  razon?: string;
  contenido?: string;
  peticionId?: string;
  esperaSegundos?: number;
  detalle?: string;
}

const DE_FASE: Record<FaseAmazon, string> = { configuracion: 'la configuración', token: 'el servicio de autenticación de Amazon', catalogo: 'el catálogo de Amazon' };

const TEXTOS: Record<CodigoAmazon, (d: DatosError) => string> = {
  sin_credenciales: (d) => d.detalle || 'Faltan las credenciales de la Creators API.',
  credenciales_incorrectas: () => 'Amazon no reconoce el Credential ID o el Credential Secret (o la versión no es la de esa credencial).',
  token_invalido: () => 'Amazon rechaza el token de acceso: comprueba que la versión elegida es la de tu credencial.',
  no_elegible: () => 'Las credenciales son válidas, pero la cuenta todavía no es elegible: Amazon exige 10 ventas cualificadas en los últimos 30 días.',
  acceso_denegado: () => 'Amazon deniega el acceso a esta operación.',
  partner_tag: () => 'El Partner Tag no pertenece a la cuenta de estas credenciales.',
  marketplace: () => 'El Partner Tag no está vinculado a estas credenciales en Amazon.es.',
  peticion_invalida: () => 'Amazon no acepta los datos de la petición.',
  no_encontrado: () => 'Amazon no encuentra ningún producto accesible con esos datos.',
  limite: (d) => `Se ha alcanzado el límite de peticiones de ${DE_FASE[d.fase]}.${d.esperaSegundos ? ` Se puede repetir en ${d.esperaSegundos} s.` : ''}`,
  servicio: (d) => `No está disponible ${DE_FASE[d.fase]}. Es un fallo temporal del servicio; no indica la causa.`,
  respuesta_inesperada: (d) => `Respuesta no válida desde ${DE_FASE[d.fase]}: no llegó el JSON esperado.`,
  red_dns: (d) => `No se pudo resolver el nombre del servidor al llamar a ${DE_FASE[d.fase]} (DNS).`,
  red_tls: (d) => `Falló la conexión segura al llamar a ${DE_FASE[d.fase]} (certificado o TLS).`,
  red_tiempo: (d) => `No respondió a tiempo ${DE_FASE[d.fase]}.`,
  red_conexion: (d) => `No se pudo conectar con ${DE_FASE[d.fase]}.`,
};

export class AmazonCreatorsError extends ConnectorError {
  constructor(readonly codigo: CodigoAmazon, readonly datos: DatosError) {
    const tecnico = [datos.http ? `HTTP ${datos.http}` : '', datos.razon ?? datos.tipo ?? '', codigo === 'respuesta_inesperada' || codigo === 'servicio' ? datos.contenido ?? '' : ''].filter(Boolean).join(' · ');
    super('amazon', `${TEXTOS[codigo](datos)}${tecnico ? ` (${tecnico})` : ''}`);
    this.name = 'AmazonCreatorsError';
  }
}

type Any = Record<string, unknown>;
/** Sólo códigos cortos sin espacios: así ningún texto libre de la respuesta acaba en un mensaje o en un registro. */
const codigoCorto = (v: unknown): string | undefined => {
  const t = String(v ?? '').split('#').pop()!.trim();
  return /^[A-Za-z][A-Za-z0-9_]{1,59}$/.test(t) ? t : undefined;
};

export function datosDeRespuesta(res: Response, json: Any | null, texto: string, fase: FaseAmazon): DatosError {
  const espera = Number(json?.retryAfterSeconds ?? res.headers.get('retry-after'));
  const tipoContenido = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const id = res.headers.get('x-amzn-requestid') ?? res.headers.get('x-amz-request-id') ?? res.headers.get('x-amz-cf-id') ?? '';
  return {
    fase, http: res.status,
    tipo: codigoCorto(json?.type ?? json?.__type),
    razon: codigoCorto(json?.reason ?? json?.error),
    contenido: /^\s*<(!doctype|html)/i.test(texto) ? 'página HTML' : json ? 'JSON' : texto.trim() ? tipoContenido.replace(/[^a-z0-9/+.-]/g, '').slice(0, 40) || 'texto no reconocido' : 'respuesta vacía',
    peticionId: /^[\w=-]{6,80}$/.test(id) ? id : undefined,
    esperaSegundos: Number.isFinite(espera) && espera > 0 ? Math.min(Math.ceil(espera), 86_400) : undefined,
  };
}

/** Causa de una respuesta que NO sirve. `json` = cuerpo leído, o null si no era un objeto JSON. */
export function errorDeRespuesta(res: Response, json: Any | null, texto: string, fase: FaseAmazon): AmazonCreatorsError {
  const d = datosDeRespuesta(res, json, texto, fase);
  const e = (codigo: CodigoAmazon) => new AmazonCreatorsError(codigo, d);
  if (res.status === 429) return e('limite');
  if (res.status >= 500) return e('servicio');
  if (!json) return e('respuesta_inesperada');
  if (fase === 'token') {
    if (res.status === 401 || /^(invalid_client|unauthorized_client)$/.test(d.razon ?? '')) return e('credenciales_incorrectas');
    if (d.razon === 'invalid_scope' || res.status === 403) return e('acceso_denegado');
    return e(res.ok ? 'respuesta_inesperada' : 'peticion_invalida');
  }
  if (res.status === 401) return e(/^(UnsupportedClient|InvalidClient)$/.test(d.razon ?? '') ? 'credenciales_incorrectas' : 'token_invalido');
  if (res.status === 403) return e(d.razon === 'AssociateNotEligible' ? 'no_elegible' : 'acceso_denegado');
  if (res.status === 404) return e(d.tipo === 'ResourceNotFoundException' ? 'no_encontrado' : 'respuesta_inesperada');
  if (res.status === 400) return e(d.razon === 'InvalidPartnerTag' ? 'partner_tag' : d.razon === 'InvalidAssociate' ? 'marketplace' : 'peticion_invalida');
  return e('respuesta_inesperada');
}

/** Fallo ANTES de tener respuesta. Mira el código de la causa (undici lo deja en `error.cause`), no el texto. */
export function errorDeRed(error: unknown, fase: FaseAmazon): AmazonCreatorsError {
  const nombre = String((error as Error)?.name ?? '');
  const codigos: string[] = [];
  for (let e = error as { code?: unknown; cause?: unknown } | undefined, i = 0; e && i < 4; e = e.cause as typeof e, i++) if (e.code) codigos.push(String(e.code));
  const c = codigos.join(' ');
  if (/^(TimeoutError|AbortError)$/.test(nombre) || /TIMEOUT|ETIMEDOUT/.test(c)) return new AmazonCreatorsError('red_tiempo', { fase });
  if (/ENOTFOUND|EAI_AGAIN/.test(c)) return new AmazonCreatorsError('red_dns', { fase });
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_/.test(c)) return new AmazonCreatorsError('red_tls', { fase });
  return new AmazonCreatorsError('red_conexion', { fase });
}
