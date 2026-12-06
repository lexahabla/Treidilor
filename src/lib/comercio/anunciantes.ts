/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · ANUNCIANTES VERIFICABLES
 * ==============================================================================
 * Un anunciante sólo entra aquí con EVIDENCIA pública: programa de afiliados,
 * condiciones de envío y fichas con datos estructurados (precio, existencias,
 * GTIN). Sin esa declaración, sus productos nunca se publican solos.
 * Para añadir otro: comprobar las tres cosas y anotar las URL y la fecha.
 * ==============================================================================
 */
import { clasificarProducto } from '../taxonomia/clasificar';
import { nodoPorId } from '../taxonomia/arbol';

export interface Anunciante {
  id: string;
  nombre: string;
  /** Único dominio en el que se revalidan las fichas. */
  dominio: string;
  mercado: 'ES';
  moneda: 'EUR';
  /** Comisión ESTÁNDAR del programa (la que se aplica a cualquier venta); es la única que puntúa. */
  comisionEstandar: number;
  /** Techo publicado (promociones, escalones por volumen): sólo informativo, nunca puntúa. */
  comisionMaxima?: number;
  /** true = el anunciante no participa en el motor hasta que la política registre su adhesión aprobada y el permiso de contenido. */
  requiereAutorizacion?: boolean;
  /**
   * Para anunciantes cuya categoría declarada no sirve (p. ej. «Fitness Equipment» para toda la gama): el producto se clasifica por su
   * título con el clasificador único, sólo si cae en las raíces y subcategorías permitidas y no coincide con ninguna exclusión
   * (accesorios, recambios, servicios, packs, infantil). Lo demás queda sin destino y no se publica.
   */
  clasificacionPorTitulo?: { raices: string[]; subcategorias: string[]; excluir: string[] };
  /** Texto (expresión regular, sin tildes) de afirmaciones regulatorias que no se pueden comprobar: bloquea la publicación automática. */
  afirmacionesSinVerificar?: string;
  /** Feed del anunciante en Awin. */
  feedId: string;
  /** true = la política de envíos del comercio declara el envío al mercado (para fichas sin ese dato estructurado). */
  envioDeclarado?: boolean;
  /** Parámetros de consulta al revalidar (mercado del comprador). */
  parametrosFicha?: string;
  envio: string;
  evidencias: Array<{ url: string; dice: string; consultado: string }>;
  /** Categoría declarada por el comercio (prefijo) → raíz aprobada de TREIDILOR. Lo no listado queda sin destino. */
  categorias: Array<{ prefijo: string; raiz: string; tipo?: string }>;
}

export const ANUNCIANTES: Anunciante[] = [
  {
    id: '63006',
    nombre: 'La Drogueria de Percon',
    dominio: 'ladrogueria.com',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.05,
    feedId: '115855',
    envio: 'Envía a España peninsular y Portugal; no envía a Baleares, Canarias, Ceuta ni Melilla.',
    evidencias: [
      { url: 'https://ladrogueria.com/content/21-afiliados', dice: 'Programa de afiliados propio: hasta un 5 % de comisión', consultado: '2026-12-05' },
      { url: 'https://ladrogueria.com/content/24-envios-y-entregas', dice: 'Envío a España peninsular y Portugal; excluye islas, Ceuta y Melilla; gratis desde 29 €', consultado: '2026-12-05' },
      { url: 'https://ladrogueria.com/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-05' },
      { url: 'https://ui.awin.com/merchant-profile/63006', dice: 'Perfil oficial en Awin: comisión del 5 %, cookie de 30 días', consultado: '2026-12-05' },
      { url: 'https://help.awin.com/developers/docs/faqs-for-publishers', dice: '«Soft membership»: las ventas hechas a través del feed de un anunciante no unido se abonan', consultado: '2026-12-05' },
    ],
    categorias: [
      { prefijo: 'Bricolaje', raiz: 'jardin-bricolaje-herramientas' },
      { prefijo: 'Jardín', raiz: 'jardin-bricolaje-herramientas' },
      { prefijo: 'Higiene > Afeitado', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene > Depilación', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene > Cuidado', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Perfumería', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Perfumes', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Cabello', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Cosmética', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Higiene', raiz: 'belleza-salud-cuidado-personal' },
      { prefijo: 'Hogar', raiz: 'hogar-cocina' },
    ],
  },
  {
    id: '131533',
    nombre: 'Mibro',
    dominio: 'mibrofit.com',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.12,
    feedId: '118730',
    envioDeclarado: true,
    parametrosFicha: 'country=ES',
    envio: 'Envía a todos los países de la Unión Europea, incluida España.',
    evidencias: [
      { url: 'https://ui.awin.com/merchant-profile/131533', dice: 'Perfil oficial en Awin: comisión del 12 %, cookie de 30 días', consultado: '2026-12-05' },
      { url: 'https://www.mibrofit.com/pages/shipping-delivery', dice: 'Política de envíos de la UE: todos los países miembros; España en la tabla de plazos', consultado: '2026-12-05' },
      { url: 'https://www.mibrofit.com/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-05' },
      { url: 'https://help.awin.com/developers/docs/faqs-for-publishers', dice: '«Soft membership»: las ventas hechas a través del feed de un anunciante no unido se abonan', consultado: '2026-12-05' },
    ],
    // «Kids Watch Phone» queda sin destino a propósito: los productos infantiles están excluidos.
    categorias: [
      { prefijo: 'Smart Watch', raiz: 'electronica-tecnologia', tipo: 'Relojes inteligentes' },
      { prefijo: 'Earphones', raiz: 'electronica-tecnologia', tipo: 'Auriculares' },
      { prefijo: 'watch strap', raiz: 'electronica-tecnologia', tipo: 'Correas para reloj' },
      { prefijo: 'Charging Cable', raiz: 'electronica-tecnologia', tipo: 'Cables de carga' },
    ],
  },
  // ── Preparados, INACTIVOS: entran en el motor sólo cuando la política registra su adhesión aprobada y el permiso de contenido. ──
  {
    id: '59763',
    nombre: 'isinwheel.ES',
    dominio: 'isinwheel.es',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.03,
    comisionMaxima: 0.10,
    requiereAutorizacion: true,
    feedId: '97023',
    envioDeclarado: true,
    envio: 'Envío gratuito a España en 2-5 días laborables.',
    // Su feed declara TODA la gama como «Fitness Equipment»: no se acepta como categoría. Sólo patinetes y bicicletas eléctricas de adulto.
    clasificacionPorTitulo: {
      raices: ['motor-movilidad'],
      subcategorias: ['motor-movilidad--patinetes-electricos', 'motor-movilidad--bicicletas-electricas'],
      excluir: [
        '^(servicio|reemplazo|bateria|asiento|rueda|ruedas|motor|venta en|dos |casco|accesorio)\\b',
        '\\b(garantia extendida|recambios?|repuestos?|piezas? de reparacion|motor wheel|ruedas? con motor|rueda delantera)\\b',
        '\\b(casco (de|para)|asiento ajustable|con casco|y candado|conjunto|comprar juntos)\\b',
        '\\b(ninos|ninas|infantil|infantiles|kids|junior)\\b',
        '\\bdespues de revision\\b',
      ],
    },
    afirmacionesSinVerificar: '\\b(homologad[oa]s?|certificad[oa]s?|dgt|vpm)\\b',
    evidencias: [
      { url: 'https://ui.awin.com/merchant-profile/59763', dice: 'Perfil en Awin: comisión predeterminada del 3 % (hasta el 10 % para sitios de contenido), cookie de 30 días; requiere adhesión', consultado: '2026-12-06' },
      { url: 'https://isinwheel.es/policies/shipping-policy', dice: '«Todos los productos iSinwheel se pueden enviar a España»; España: envío gratis, 2-5 días laborales', consultado: '2026-12-06' },
      { url: 'https://isinwheel.es/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-06' },
    ],
    categorias: [],
  },
  {
    id: '125148',
    nombre: 'Cosori ES',
    dominio: 'cosori.es',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.05,
    comisionMaxima: 0.10,
    requiereAutorizacion: true,
    feedId: '',
    envioDeclarado: true,
    envio: 'Envío gratuito dentro de España en 3-7 días laborables.',
    evidencias: [
      { url: 'https://ui.awin.com/merchant-profile/125148', dice: 'Perfil en Awin: comisión estándar del 5 % (hasta el 10 % por rendimiento), cookie de 30 días; requiere adhesión', consultado: '2026-12-06' },
      { url: 'https://cosori.es/policies/shipping-policy', dice: 'Envío gratuito dentro de España; entrega estimada de 3 a 7 días laborables; no envía a otros países de la UE', consultado: '2026-12-06' },
      { url: 'https://cosori.es/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-06' },
    ],
    // Pendiente: su feed sólo es visible tras la adhesión (el identificador de feed y las categorías se completan entonces).
    categorias: [],
  },
  {
    id: '33871',
    nombre: 'Electrodepot ES',
    dominio: 'electrodepot.es',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.05,
    requiereAutorizacion: true,
    feedId: '',
    // La web anuncia «envío a domicilio de 3 a 5 días laborables» pero no define la cobertura (islas, Ceuta, Melilla): sin declarar.
    envio: 'Envío a domicilio en 3-5 días laborables, gratis a partir de 99 €.',
    evidencias: [
      { url: 'https://ui.awin.com/merchant-profile/33871', dice: 'Perfil en Awin: comisión del 5 % (2 % en telefonía e informática), ticket medio de 150 €, cookie de 7 días; requiere adhesión', consultado: '2026-12-06' },
      { url: 'https://www.electrodepot.es/', dice: 'Pie de página: «Envío a domicilio: 3 - 5 días laborables»; envío gratis desde 99 €', consultado: '2026-12-06' },
    ],
    categorias: [],
  },
  {
    id: '129593',
    nombre: 'ieGeek ES',
    dominio: 'es.iegeek.com',
    mercado: 'ES',
    moneda: 'EUR',
    comisionEstandar: 0.10,
    requiereAutorizacion: true,
    feedId: '',
    envioDeclarado: true,
    envio: 'Envío gratuito dentro de la Unión Europea, incluida España.',
    evidencias: [
      { url: 'https://ui.awin.com/merchant-profile/129593', dice: 'Perfil en Awin: comisión del 10 % sobre ventas validadas, pedido medio de unos 106 €, cookie de 30 días; requiere adhesión', consultado: '2026-12-06' },
      { url: 'https://es.iegeek.com/policies/shipping-policy', dice: 'Envío gratuito para todos los pedidos dentro de la Unión Europea; preparación de 2 a 3 días laborables; sin impuestos adicionales a España', consultado: '2026-12-06' },
      { url: 'https://es.iegeek.com/robots.txt', dice: 'Las fichas de producto no están excluidas', consultado: '2026-12-06' },
    ],
    categorias: [],
  },
];

/** Anunciantes que no se usan por decisión comercial. */
export const EXCLUIDOS: Array<{ nombre: string; patron: RegExp; motivo: string; en: string }> = [
  { nombre: 'Revolution Soft', patron: /revolution\s*soft/i, motivo: 'licencias de software con riesgo de reventa no autorizada', en: '2026-12-05' },
];
export const anuncianteExcluido = (nombre: string): boolean => EXCLUIDOS.some((e) => e.patron.test(String(nombre ?? '')));

export const anunciantePorId = (id: string): Anunciante | undefined => ANUNCIANTES.find((a) => a.id === String(id).trim());

export function categoriaDeclarada(a: Anunciante, ruta: string): { raiz: string; tipo?: string } | null {
  const r = String(ruta ?? '').trim();
  return [...a.categorias].sort((x, y) => y.prefijo.length - x.prefijo.length).find((c) => r === c.prefijo || r.startsWith(`${c.prefijo} >`) || r.startsWith(`${c.prefijo} `)) ?? null;
}
export const raizDeCategoria = (a: Anunciante, ruta: string): string | null => categoriaDeclarada(a, ruta)?.raiz ?? null;

const sinTildes = (t: string) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Clasificación de un producto de un anunciante con `clasificacionPorTitulo`. Nunca se acepta la categoría que declare el comercio.
 * Devuelve el motivo exacto cuando no hay destino, para que el borrador diga por qué.
 */
export function clasificarPorTitulo(a: Anunciante, titulo: string): { raiz: string | null; tipo: string | null; motivo: string } {
  const c = a.clasificacionPorTitulo;
  if (!c) return { raiz: null, tipo: null, motivo: 'sin_regla_de_clasificacion' };
  const t = sinTildes(titulo);
  if (c.excluir.some((p) => new RegExp(p, 'i').test(t))) return { raiz: null, tipo: null, motivo: 'no_es_el_producto_principal' };
  const r = clasificarProducto({ titulo });
  if (r.categoriaId && c.raices.includes(r.categoriaId) && r.subcategoriaId && c.subcategorias.includes(r.subcategoriaId)) return { raiz: r.categoriaId, tipo: nodoPorId(r.subcategoriaId)?.nombre ?? null, motivo: 'clasificado_por_titulo' };
  return { raiz: null, tipo: null, motivo: 'clasificacion_no_concluyente' };
}
