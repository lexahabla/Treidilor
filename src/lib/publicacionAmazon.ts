/**
 * TREIDILOR — PUBLICAR UNA FICHA DE AMAZON CREADA COMO OCULTA (permiso `publicacion`, cerrado por defecto)
 *
 * Último paso del alta oculta: una persona comprueba la ficha y la aprueba. Sólo quita `retirado`; no consulta a Amazon, no usa IA y no
 * escribe ningún dato suyo. Con el permiso cerrado hace las mismas comprobaciones y dice qué pasaría, sin escribir. Es reversible: «volver a
 * ocultar» deja la ficha exactamente como estaba.
 */
import { afirmaDatoDeAmazon } from './amazonVistaPublica';
import { esAmazonRestringido, esIlustracion, esImagenDeAmazon } from './amazonCumplimiento';
import { MOTIVO_ALTA_OCULTA, esAltaOculta } from './altaOculta';
import { getCategories } from './categories';
import { asinDe } from './imagenesAmazon';
import { writeJsonArrayFile } from './jsonStore';
import { getConnector } from './networks';
import { puertaAmazon } from './networks/amazon/puertas';
import { leerVigilanciaAmazon } from './networks/amazon/vigilancia';
import { DATA_FILE_PATH, readProductsFromFile, updateCatalog, type Product } from './productStore';
import { FAMILIA_EN_CLARO, caracteristicasPendientes } from './specsView';
import { getAmazonAssociateTag } from '../utils/amazon';

type Any = Record<string, any>;
export interface Requisito { id: string; texto: string; cumple: boolean; /** Qué falta, o de dónde sale la comprobación. */ detalle: string }
export interface Revision { id: string; titulo: string; requisitos: Requisito[]; /** Mejoran la ficha, pero no impiden publicarla. */ recomendados: Requisito[]; lista: boolean; permiso: { abierta: boolean; motivo: string }; publicada: boolean }

const MIN_TITULO = 15, MIN_DESCRIPCION = 120, PALABRAS_SEGUIDAS = 8;
const plano = (t: unknown): string[] => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** ¿Repite `propio` ocho palabras seguidas de `ajeno` (o el texto entero, si es más corto)? */
export function copiaTexto(propio: string, ajeno: string): boolean {
  const a = plano(propio), b = plano(ajeno), n = Math.min(PALABRAS_SEGUIDAS, b.length); if (n < 4) return false;
  const texto = ` ${a.join(' ')} `;
  for (let i = 0; i + n <= b.length; i++) if (texto.includes(` ${b.slice(i, i + n).join(' ')} `)) return true;
  return false;
}
export const textosPropios = (p: Any): string[] => [p.title, p.title_short, p.description, p.verdict, p.techSheet, ...(p.pros ?? []), ...(p.cons ?? []), ...Object.entries(p.specs ?? {}).flat()].filter((x): x is string => typeof x === 'string' && Boolean(x.trim()));

/** Enlace permanente a Amazon.es del mismo ASIN con la etiqueta de TREIDILOR. El oficial de la API no se guarda: se pide al salir (`enlaces.ts`). */
export function revisarEnlace(enlace: unknown, asin: string | undefined): string {
  let u: URL; try { u = new URL(String(enlace)); } catch { return 'No es un enlace válido.'; }
  if (u.protocol !== 'https:' || u.hostname !== 'www.amazon.es') return 'No lleva a www.amazon.es.';
  if (!asin || u.pathname !== `/dp/${asin}`) return 'No lleva al mismo producto (ASIN).';
  const etiqueta = getAmazonAssociateTag();
  if (u.searchParams.getAll('tag').join() !== etiqueta) return `No lleva la etiqueta ${etiqueta}.`;
  return '';
}

const R = (id: string, texto: string, falta: string, bien = 'Correcto.'): Requisito => ({ id, texto, cumple: !falta, detalle: falta || bien });

/** Títulos y características que Amazon dio de este producto y siguen en memoria. */
export function textosOficiales(asin: string | undefined): string[] {
  const i = asin ? getConnector('amazon')?.oficial?.(asin)?.item : undefined;
  return i ? [i.titulo, ...i.caracteristicas].filter(Boolean) : [];
}

/** Lo que completa la ficha según su tipo de producto. Todo contenido propio: aquí no se rellena nada con lo de Amazon. */
export function recomendadosDe(p: Product): Requisito[] {
  const x = p as Any, provisional = /pendiente de revisi[oó]n/i.test(p.title), n = (l: unknown) => (Array.isArray(l) ? l.filter(Boolean).length : 0);
  const { family, faltan } = caracteristicasPendientes(p), specs = Object.keys(x.specs ?? {}).length, otras = n(x.alternative_product_ids);
  return [
    R('marca', 'Marca', String(x.brand ?? '').trim() ? '' : 'Sin marca.'),
    R('caracteristicas', 'Características técnicas', provisional ? 'Escribe antes el título: de él depende qué características tocan.' : faltan.length ? `Faltan para ${FAMILIA_EN_CLARO[family!] ?? family}: ${faltan.join(', ')}.` : specs || String(x.techSheet ?? '').trim() ? '' : 'Sin características ni ficha técnica.'),
    R('veredicto', 'Veredicto editorial', String(x.verdict ?? '').trim() ? '' : 'Sin veredicto.'),
    R('pros', 'Puntos fuertes y a considerar', n(x.pros) && n(x.cons) ? '' : `${n(x.pros)} a favor y ${n(x.cons)} en contra: hace falta al menos uno de cada.`),
    R('foto', 'Foto propia', [x.image, ...(x.gallery ?? [])].filter(Boolean).some((f) => !esIlustracion(f) && !esImagenDeAmazon(f)) ? '' : 'Sin foto propia: se verá la ilustración de la categoría.'),
    R('alternativas', 'Alternativas vinculadas', otras ? '' : 'Ninguna.', `${otras}.`),
  ];
}

export function requisitosDe(p: Product, productos: Product[]): Requisito[] {
  const x = p as Any, asin = asinDe(p), categorias = getCategories();
  const cat = categorias.find((c) => c.id === x.category_id && !c.parentId), sub = categorias.find((c) => c.id === x.subcategory_id && c.parentId === x.category_id);
  const ajenos = textosOficiales(asin), oficial = ajenos.length > 0;
  const propios = textosPropios(x), copiado = propios.some((t) => ajenos.some((a) => copiaTexto(t, a))), afirma = propios.filter(afirmaDatoDeAmazon);
  const repetida = productos.find((q) => q.id !== p.id && asin && asinDe(q) === asin && esAmazonRestringido(q));
  const enlace = revisarEnlace(x.affiliateUrl, asin), vigilada = leerVigilanciaAmazon().items[p.id];
  const fotos = [x.image, ...(x.gallery ?? [])].filter(Boolean), ajena = fotos.some(esImagenDeAmazon);
  return [
    R('titulo', 'Título propio', /pendiente de revisi[oó]n/i.test(p.title) || p.title.trim().length < MIN_TITULO ? `Escribe un título propio de al menos ${MIN_TITULO} letras.` : ''),
    R('descripcion', 'Descripción propia', String(p.description ?? '').trim().length < MIN_DESCRIPCION ? `Escribe una descripción propia de al menos ${MIN_DESCRIPCION} letras (tiene ${String(p.description ?? '').trim().length}).` : ''),
    R('sin_copia', 'Sin textos copiados de Amazon', copiado ? 'Hay frases iguales a las de Amazon: escríbelas con otras palabras.' : '', oficial ? 'Comparado con lo que Amazon devolvió en la última búsqueda.' : 'No se ha podido comparar: el resultado de Amazon ya ha caducado. Lo confirma la persona que aprueba.'),
    R('sin_datos', 'Sin precios, ofertas ni valoraciones escritas', afirma.length ? `Quita: «${afirma[0].slice(0, 80)}».` : ''),
    R('categoria', 'Categoría y subcategoría', !cat ? 'Falta la categoría.' : !sub ? 'Falta la subcategoría.' : '', cat && sub ? `${cat.name} › ${sub.name}` : ''),
    R('imagen', 'Imagen permitida', ajena ? 'La imagen guardada es de Amazon: sólo puede ser propia o la ilustración de la categoría.' : '', !fotos.length || esIlustracion(x.image) ? 'Se verá la ilustración de la categoría (y la foto oficial, si su permiso está abierto).' : 'Imagen propia.'),
    R('enlace', 'Enlace de afiliado propio', enlace, `Etiqueta ${getAmazonAssociateTag()}.${puertaAmazon('enlaces').abierta ? ' Al salir se usa el enlace oficial de Amazon.' : ''}`),
    R('tienda', 'Tienda correcta', esAmazonRestringido(p) && x.network === 'amazon' && x.merchant === 'Amazon' ? '' : 'La tienda debe ser Amazon.', 'Amazon. Quién vende cada unidad lo dice Amazon en su página.'),
    R('unica', 'Sin otra ficha del mismo producto', repetida ? `Ya existe: «${repetida.title.slice(0, 60)}».` : ''),
    R('existe', 'Sigue existiendo en Amazon', vigilada?.incidencia?.tipo.startsWith('ausente') ? 'Amazon ya no lo devuelve.' : ''),
  ];
}

export function revisar(id: string): Revision {
  const productos = readProductsFromFile(), p = productos.find((x) => x.id === id);
  if (!p) throw new Error('Esa ficha no existe.');
  const oculta = esAltaOculta(p), publicada = !(p as Any).retirado && (p as Any).altaOculta === true;
  if (!oculta && !publicada) throw new Error('Esta ficha no viene del alta oculta de Amazon.');
  const requisitos = requisitosDe(p, productos), puerta = puertaAmazon('publicacion');
  return { id, titulo: p.title, requisitos, recomendados: recomendadosDe(p), lista: requisitos.every((r) => r.cumple), permiso: { abierta: puerta.abierta, motivo: puerta.motivos.join('; ') }, publicada };
}

/** `confirmado`: la persona declara que el contenido es propio. Sin eso, o con el permiso cerrado, no escribe nada. */
export function publicar(id: string, o: { confirmado: boolean; simular?: boolean }, ahora = new Date()): { publicada: boolean; simulado: boolean; mensaje: string; revision: Revision } {
  const revision = revisar(id);
  if (revision.publicada) return { publicada: true, simulado: false, mensaje: 'Ya estaba publicada.', revision };
  const falta = revision.requisitos.find((r) => !r.cumple);
  if (falta) return { publicada: false, simulado: true, mensaje: `No se puede publicar todavía. ${falta.texto}: ${falta.detalle}`, revision };
  if (!o.confirmado) return { publicada: false, simulado: true, mensaje: 'Confirma que el contenido es propio antes de publicar.', revision };
  if (o.simular || !revision.permiso.abierta) return { publicada: false, simulado: true, mensaje: `SIMULACIÓN, no se ha cambiado nada: la ficha cumple todo y se publicaría.${revision.permiso.abierta ? '' : ` Falta el permiso: ${revision.permiso.motivo}.`}`, revision };
  const { result } = updateCatalog<boolean>((productos) => {
    const p = productos.find((x) => x.id === id) as Any | undefined;
    if (!p || !esAltaOculta(p) || requisitosDe(p as Product, productos).some((r) => !r.cumple)) return { changed: false, result: false }; // cambió mientras se revisaba
    delete p.retirado; p.altaOculta = true; p.publicadaEn = ahora.toISOString();
    return { changed: true, result: true };
  }, (productos) => writeJsonArrayFile(DATA_FILE_PATH, productos));
  return { publicada: result, simulado: false, mensaje: result ? 'Publicada: ya se ve en la tienda.' : 'La ficha ha cambiado mientras se revisaba. Vuelve a abrirla.', revision: { ...revision, publicada: result } };
}

/** Siempre permitido: ocultar nunca necesita permiso. */
export function ocultar(id: string, ahora = new Date()): boolean {
  return updateCatalog<boolean>((productos) => {
    const p = productos.find((x) => x.id === id) as Any | undefined; if (!p || p.retirado || p.altaOculta !== true) return { changed: false, result: false };
    delete p.altaOculta; delete p.publicadaEn; p.retirado = { motivo: MOTIVO_ALTA_OCULTA, en: ahora.toISOString() };
    return { changed: true, result: true };
  }, (productos) => writeJsonArrayFile(DATA_FILE_PATH, productos)).result;
}
