/**
 * ==============================================================================
 * TREIDILOR - REGISTRO DE REDES DE AFILIACIÓN
 * ==============================================================================
 * Definición central de todas las redes soportadas. Para añadir una red nueva:
 *   1. Añade su definición aquí (id, campos de credenciales, documentación).
 *   2. Crea su conector en src/lib/networks/connectors/<id>.ts
 *   3. Regístralo en src/lib/networks/index.ts (CONNECTORS).
 *
 * Además, el panel de admin permite crear afiliados nuevos y eliminar los que
 * no interesen SIN tocar el código: ver createNetwork() y customNetworks.ts
 * (persistencia en src/data/networks.json).
 * ==============================================================================
 */

import {
  addCustomNetwork,
  listCustomNetworks,
  listRemovedIds,
} from './customNetworks';
import type { CredentialField, NetworkDefinition } from './types';

export const NETWORKS: NetworkDefinition[] = [
  {
    id: 'amazon',
    name: 'Amazon Associates',
    region: 'Global / UE',
    color: '#ff9900',
    description: 'Creators API oficial, sólo Amazon.es. Comprobar la conexión no añade ni cambia productos.',
    docUrl: 'https://affiliate-program.amazon.com/creatorsapi/docs/en-us/introduction',
    fields: [
      // Los nombres internos no cambian (volver a una versión anterior conserva lo guardado). Ver `amazon/credenciales.ts`.
      { key: 'accessKey', label: 'Credential ID', secret: false, required: true, placeholder: 'amzn1.application-oa2-client…' },
      { key: 'secretKey', label: 'Credential Secret', secret: true, required: true },
      { key: 'trackingId', label: 'Partner Tag', secret: false, required: true, placeholder: 'tradylor-21' },
      { key: 'version', label: 'Versión de la credencial', secret: false, required: false, options: [{ value: '3.2', label: '3.2 · Europa (España)' }, { value: '3.1', label: '3.1 · Norteamérica' }, { value: '3.3', label: '3.3 · Extremo Oriente' }] },
      { key: 'marketplace', label: 'Tienda', secret: false, required: false, options: [{ value: 'www.amazon.es', label: 'Amazon.es (España)' }] },
    ],
  },
  {
    id: 'aliexpress',
    name: 'AliExpress Portals',
    region: 'Global',
    color: '#e62e04',
    description: 'API oficial de afiliados: catálogo, comisiones por categoría y generación de enlaces con tracking.',
    docUrl: 'https://developers.aliexpress.com/en/doc.htm',
    fields: [
      { key: 'appKey', label: 'App Key', secret: false, required: true },
      { key: 'appSecret', label: 'App Secret', secret: true, required: true },
      { key: 'trackingId', label: 'Tracking ID (opcional)', secret: false, required: false },
    ],
  },
  {
    id: 'ebay',
    name: 'eBay Partner Network',
    region: 'Global / UE',
    color: '#86b817',
    description: 'Browse API + Feed API. Ofertas, subastas y productos con comisión por categoría (EPC).',
    docUrl: 'https://developer.ebay.com/api-docs/buy/static/api-browse.html',
    fields: [
      { key: 'clientId', label: 'Client ID (App ID)', secret: false, required: true },
      { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
      { key: 'campaignId', label: 'Campaign ID (EPN)', secret: false, required: true },
    ],
  },
  {
    id: 'awin',
    name: 'Awin',
    region: 'Europa / Global',
    color: '#e40046',
    description: 'Feed de producto (Create-a-Feed) y Publisher API. Sincroniza productos y ofertas de los merchants.',
    docUrl: 'https://developer.awin.com/',
    fields: [
      { key: 'feedUrl', label: 'URL del feed de producto', secret: false, required: false, placeholder: 'https://...awin.com/feed/...' },
      { key: 'publisherId', label: 'Publisher ID', secret: false, required: false, placeholder: 'Opcional si usas URL de feed directa' },
      { key: 'apiToken', label: 'API Token (Bearer)', secret: true, required: false, placeholder: 'Opcional si usas URL de feed directa' },
      { key: 'productFeedApiKey', label: 'Product Feed API Key', secret: true, required: false, placeholder: 'Opcional: clave para descargar feeds de productos' },
    ],
  },
  {
    id: 'cj',
    name: 'CJ Affiliate',
    region: 'Global',
    color: '#00af66',
    description: 'Commission Junction: product search API (GraphQL), deep links y anunciantes unidos.',
    docUrl: 'https://developers.cj.com/',
    fields: [
      { key: 'websiteId', label: 'Website ID (PID)', secret: false, required: true },
      { key: 'apiToken', label: 'Personal Access Token', secret: true, required: true },
      { key: 'companyId', label: 'Company ID (CID) del publisher', secret: false, required: true },
    ],
  },
  {
    id: 'admitad',
    name: 'Admitad',
    region: 'Europa / LatAm',
    color: '#ff5b24',
    description: 'Red fuerte en UE y LatAm: feeds de producto, cupones y deeplinks con comisiones por acción.',
    docUrl: 'https://developers.mitgo.com/',
    fields: [
      { key: 'websiteId', label: 'Website ID (espacio publicitario, w_id)', secret: false, required: true },
      { key: 'clientId', label: 'Client ID', secret: false, required: false, placeholder: 'Obligatorio si no hay API Token' },
      { key: 'clientSecret', label: 'Client Secret', secret: true, required: false, placeholder: 'Obligatorio si no hay API Token' },
      { key: 'apiToken', label: 'API Token (Bearer, opcional)', secret: true, required: false, placeholder: 'Opcional: token ya emitido' },
    ],
  },
  {
    id: 'tradedoubler',
    name: 'Tradedoubler / Metapic',
    region: 'Europa (Nórdica/UE)',
    color: '#005f9e',
    description: 'Campañas europeas, feeds de producto y monetización de contenido mediante Metapic.',
    docUrl: 'https://dev.tradedoubler.com/',
    fields: [
      { key: 'partnerId', label: 'Partner / Site ID', secret: false, required: true },
      { key: 'apiToken', label: 'API Token', secret: true, required: true },
    ],
  },
  {
    id: 'kwanko',
    name: 'Kwanko (NetAffiliation)',
    region: 'Europa (Francia/UE)',
    color: '#6a2c91',
    description: 'Red francesa con gran cobertura retail europeo: campañas CPA/CPC y tracking avanzado.',
    docUrl: 'https://www.kwanko.com/',
    fields: [
      { key: 'publisherId', label: 'Publisher ID', secret: false, required: true },
      { key: 'apiToken', label: 'API Token', secret: true, required: true },
    ],
  },
  {
    id: 'etsy',
    name: 'Etsy Affiliate Program',
    region: 'Global',
    color: '#f1641e',
    description: 'API v3 de Etsy: artículos hechos a mano y vintage con atribución de afiliado vía Awin/Enlyft.',
    docUrl: 'https://developers.etsy.com/documentation/',
    fields: [
      { key: 'apiKey', label: 'API Key (Keystring)', secret: true, required: true },
      { key: 'affiliateId', label: 'Affiliate / Shop ID', secret: false, required: false },
    ],
  },
  {
    id: 'webgains',
    name: 'Webgains',
    region: 'Europa (UK/UE)',
    color: '#e94e1b',
    description: 'Red británica con fuerte presencia en UE: product feed API y comisiones por anunciante.',
    docUrl: 'https://www.webgains.com/public/en/developers/',
    fields: [
      { key: 'siteId', label: 'Site ID', secret: false, required: true },
      { key: 'apiKey', label: 'API Key', secret: true, required: true },
    ],
  },
  {
    id: 'partnerize',
    name: 'Partnerize',
    region: 'Global',
    color: '#1f4fff',
    description: 'Plataforma enterprise de partnerships: tracking, comisiones dinámicas y catálogos de marcas globales.',
    docUrl: 'https://docs.partnerize.com/',
    fields: [
      { key: 'publisherId', label: 'Publisher ID', secret: false, required: true },
      { key: 'apiKey', label: 'User API Key', secret: true, required: true },
      { key: 'apiSecret', label: 'User API Secret', secret: true, required: true },
    ],
  },
  {
    id: 'rakuten',
    name: 'Rakuten Advertising',
    region: 'Global / UE',
    color: '#bf0000',
    description: 'Red global (antes LinkShare): enlaces de producto, cupones y reporting de conversiones.',
    docUrl: 'https://developers.rakutenadvertising.com/',
    fields: [
      { key: 'siteId', label: 'Site ID (SID)', secret: false, required: true },
      { key: 'apiToken', label: 'Access Token', secret: true, required: true },
    ],
  },
];

/** Convierte un texto en un id slug tipo `amazon-associates`. */
function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const FALLBACK_COLORS = ['#38bdf8', '#a78bfa', '#f472b6', '#34d399', '#fbbf24', '#fb7185'];

/** Lista ACTIVA de redes: predefinidas no eliminadas + afiliados personalizados. */
export function getAllNetworks(): NetworkDefinition[] {
  const removed = new Set(listRemovedIds());
  return [...NETWORKS.filter((network) => !removed.has(network.id)), ...listCustomNetworks()];
}

/** Redes predefinidas eliminadas desde el panel (restaurables). */
export function getRemovedNetworks(): NetworkDefinition[] {
  const removed = new Set(listRemovedIds());
  return NETWORKS.filter((network) => removed.has(network.id));
}

export function getNetworkDefinition(id: string): NetworkDefinition | undefined {
  return getAllNetworks().find((network) => network.id === id);
}

export interface NewNetworkInput {
  name?: unknown;
  region?: unknown;
  description?: unknown;
  docUrl?: unknown;
  color?: unknown;
  fields?: unknown;
}

export type CreateNetworkResult = { ok: true; network: NetworkDefinition } | { ok: false; message: string };

/** Crea un afiliado nuevo desde el panel y lo persiste en networks.json. */
export function createNetwork(input: NewNetworkInput): CreateNetworkResult {
  const name = String(input.name ?? '').trim().slice(0, 80);
  if (name.length < 2) {
    return { ok: false, message: 'El nombre del afiliado debe tener al menos 2 caracteres.' };
  }

  const rawFields = Array.isArray(input.fields) ? input.fields : [];
  const fields: CredentialField[] = [];
  const takenKeys = new Set<string>();
  for (const raw of rawFields) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const label = String(item.label ?? '').trim().slice(0, 60);
    if (!label) continue;
    const base = slugify(label) || `campo-${fields.length + 1}`;
    let key = base;
    let suffix = 2;
    while (takenKeys.has(key)) key = `${base}-${suffix++}`;
    takenKeys.add(key);
    const placeholder = String(item.placeholder ?? '').trim().slice(0, 60);
    fields.push({
      key,
      label,
      secret: Boolean(item.secret),
      required: Boolean(item.required),
      ...(placeholder ? { placeholder } : {}),
    });
  }
  if (fields.length === 0) {
    return { ok: false, message: 'Añade al menos un campo de credencial con etiqueta.' };
  }

  const takenIds = new Set<string>([
    ...NETWORKS.map((network) => network.id),
    ...listCustomNetworks().map((network) => network.id),
    ...listRemovedIds(),
  ]);
  let id = slugify(name) || 'red';
  if (takenIds.has(id)) {
    let suffix = 2;
    while (takenIds.has(`${id}-${suffix}`)) suffix++;
    id = `${id}-${suffix}`;
  }

  let docUrl = String(input.docUrl ?? '').trim().slice(0, 300);
  if (docUrl && !/^https?:\/\//i.test(docUrl)) docUrl = `https://${docUrl}`;

  const colorInput = String(input.color ?? '').trim();
  const color = /^#[0-9a-f]{6}$/i.test(colorInput)
    ? colorInput
    : FALLBACK_COLORS[slugify(name).length % FALLBACK_COLORS.length];

  const network: NetworkDefinition = {
    id,
    name,
    region: String(input.region ?? '').trim().slice(0, 60) || 'Personalizada',
    color,
    description: String(input.description ?? '').trim().slice(0, 300) || 'Red de afiliación creada desde el panel.',
    docUrl,
    fields,
  };

  addCustomNetwork(network);
  return { ok: true, network };
}
