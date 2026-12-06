/**
 * TREIDILOR — EDITORIAL · CONTROLES DE CALIDAD
 * Un artículo solo puede publicarse (a mano o por programación) si no tiene ERRORES. Los avisos informan y no bloquean.
 * El módulo no puede comprobar que un texto sea cierto: comprueba lo comprobable (productos reales y vigentes, datos que salen del catálogo,
 * ausencia de afirmaciones que TREIDILOR no puede respaldar, longitud, estructura, duplicados) y exige declarar el origen de cada sección.
 */
import type { Articulo, Contenido } from './tipos';
import { MAX_SECCIONES, ORIGENES_SECCION, TIPOS_ARTICULO } from './tipos';
import type { ProductoResuelto } from './resolver';

export interface Resultado { errores: string[]; avisos: string[]; puedePublicar: boolean }

/** Afirmaciones que el sitio no puede respaldar: pruebas propias, reseñas, ventas, urgencias ficticias, sellos comerciales no concedidos. */
const PROHIBIDAS: Array<[RegExp, string]> = [
  [/\b(hemos|he|hemos estado|tras|despu[eé]s de)\s+(probad[oa]s?|probar|testead[oa]s?|testear|analizad[oa]\s+en\s+laboratorio)\b/i, 'afirma pruebas propias que no existen'],
  [/\b(nuestras?|mis|nuestros)\s+(pruebas|tests|mediciones|an[aá]lisis\s+de\s+laboratorio)\b/i, 'afirma pruebas propias que no existen'],
  [/\b(rese[ñn]as?|opiniones|valoraciones|estrellas)\s+(de\s+)?(los\s+)?(usuarios|clientes|compradores)\b/i, 'cita opiniones de consumidores que no se han recogido'],
  [/\b(m[aá]s\s+vendid[oa]s?|best\s*seller|miles\s+de\s+(ventas|unidades|usuarios)|el\s+favorito\s+de)\b/i, 'afirma ventas o popularidad sin datos'],
  [/\b([uú]ltimas?\s+unidades|oferta\s+limitada|solo\s+hoy|s[oó]lo\s+hoy|[uú]ltimo\s+d[ií]a|se\s+agota)\b/i, 'usa urgencia comercial no verificable'],
  [/mejor\s+opci[oó]n\s+comparada/i, 'usa el sello «Mejor opción comparada», que no está concedido'],
  [/\b(garantizad[oa]|100\s*%\s*(seguro|fiable)|sin\s+riesgo|el\s+mejor\s+del\s+mercado)\b/i, 'promete resultados o garantías que no puede respaldar'],
  [/\b(lorem ipsum|texto de ejemplo|pendiente de redactar)\b/i, 'contiene texto provisional'],
  [/\b(TODO|XXX)\b/, 'contiene texto provisional'],
];

const palabras = (t: string): number => (t.trim().match(/\S+/g) ?? []).length;
const normalizar = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
export const slugDe = (t: string): string => normalizar(t).replace(/ /g, '-').slice(0, 80).replace(/^-+|-+$/g, '');
const esRutaPropia = (v: string) => v.startsWith('/') && !v.startsWith('//') && !/[\s"'<>]/.test(v);

function idsDe(c: Contenido): string[] {
  const s = new Set<string>();
  for (const x of c.secciones) for (const id of x.productos ?? []) s.add(id);
  for (const id of c.comparativa?.productos ?? []) s.add(id);
  return [...s];
}

/** Similitud de Jaccard sobre palabras (para detectar duplicados de título y de contenido). */
function similitud(a: string, b: string): number {
  const A = new Set(normalizar(a).split(' ').filter((w) => w.length > 3)); const B = new Set(normalizar(b).split(' ').filter((w) => w.length > 3));
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}
const textoDe = (c: Contenido): string => [c.titulo, c.resumen, ...c.secciones.map((s) => `${s.titulo}\n${s.texto}`), ...Object.values(c.comparativa?.analisis ?? {}).map((x) => `${x.limitaciones}\n${x.paraQuien}`)].join('\n');

export function evaluarArticulo(a: Articulo, catalogo: Map<string, ProductoResuelto>, otros: Articulo[], opciones: { categoriasValidas?: Set<string> } = {}): Resultado {
  const errores: string[] = []; const avisos: string[] = [];
  const e = (m: string) => errores.push(m); const w = (m: string) => avisos.push(m);

  if (!(TIPOS_ARTICULO as readonly string[]).includes(a.tipo)) e('El tipo de artículo no es válido.');
  const titulo = a.titulo.trim();
  if (titulo.length < 15) e('El título es demasiado corto (mínimo 15 caracteres).');
  if (titulo.length > 110) e('El título supera los 110 caracteres.');
  if ((a.seoTitulo ?? titulo).length > 65) w('El título SEO supera 65 caracteres: los buscadores lo recortarán.');
  const r = a.resumen.trim();
  if (r.length < 70) e('La descripción (meta description) es demasiado corta: mínimo 70 caracteres.');
  if (r.length > 170) w('La descripción supera 170 caracteres: los buscadores la recortarán.');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(a.slug)) e('La URL (slug) solo admite minúsculas, números y guiones.');
  if (otros.some((o) => o.id !== a.id && o.slug === a.slug)) e('Ya existe otro artículo con esa URL.');

  if (!a.secciones.length) e('El artículo no tiene secciones.');
  if (a.secciones.length > MAX_SECCIONES) e(`Demasiadas secciones (máximo ${MAX_SECCIONES}).`);
  let total = 0;
  for (const s of a.secciones) {
    const n = palabras(s.texto); total += n;
    if (!s.titulo.trim()) e('Hay una sección sin título.');
    if (!(ORIGENES_SECCION as readonly string[]).includes(s.origen)) e(`La sección «${s.titulo}» no declara su origen (fabricante, datos o editorial).`);
    if (n < 25 && !(s.productos?.length)) w(`La sección «${s.titulo}» tiene muy poco texto (${n} palabras).`);
  }
  const minPalabras = a.tipo === 'guia' ? 350 : a.tipo === 'comparativa' ? 250 : 180;
  if (total < minPalabras) e(`El texto es insuficiente: ${total} palabras (mínimo ${minPalabras} para ${a.tipo === 'guia' ? 'una guía' : a.tipo === 'comparativa' ? 'una comparativa' : 'una selección'}).`);
  if (a.tipo === 'guia' && a.secciones.length < 3) e('Una guía necesita al menos 3 secciones.');

  const ids = idsDe(a);
  if (!ids.length) e('El artículo no enlaza ningún producto del catálogo.');
  for (const id of ids) {
    const p = catalogo.get(id);
    if (!p || !p.vigente) e(`El producto «${id}» ya no está en el catálogo público: se debe sustituir o quitar.`);
    else if (!p.imagen) w(`El producto «${p.titulo}» no tiene imagen.`);
  }
  if (a.categoriaId && opciones.categoriasValidas && !opciones.categoriasValidas.has(a.categoriaId)) e('La categoría indicada no existe.');
  if (!a.categoriaId) w('El artículo no tiene categoría: perderá enlaces internos hacia el catálogo.');

  if (a.tipo === 'comparativa') {
    const c = a.comparativa;
    if (!c || c.productos.length < 2) e('Una comparativa necesita al menos 2 productos.');
    else {
      if (c.productos.length > 4) e('Una comparativa admite como máximo 4 productos.');
      if (c.caracteristicas.length < 2) e('Indica al menos 2 características a contrastar.');
      for (const id of c.productos) {
        const x = c.analisis?.[id];
        if (!x || x.limitaciones.trim().length < 25) e(`Falta explicar las limitaciones de «${catalogo.get(id)?.titulo || id}».`);
        if (!x || x.paraQuien.trim().length < 25) e(`Falta explicar para qué comprador es adecuado «${catalogo.get(id)?.titulo || id}».`);
      }
      const res = c.productos.map((id) => catalogo.get(id)).filter((x): x is ProductoResuelto => Boolean(x?.vigente));
      for (const car of c.caracteristicas) {
        const con = res.filter((p) => p.especificaciones[car]).length;
        if (con === 0) e(`Ningún producto tiene la característica «${car}» en el catálogo: no se puede contrastar.`);
        else if (con < res.length) w(`La característica «${car}» solo consta en ${con} de ${res.length} productos: el resto se mostrará como «No consta».`);
      }
    }
  } else if (a.comparativa) w('Este tipo de artículo ignora la tabla comparativa.');

  const texto = textoDe(a);
  for (const [re, motivo] of PROHIBIDAS) { const m = texto.match(re); if (m) e(`El texto ${motivo} («${m[0].trim()}»).`); }
  if (/<\/?[a-z][^>]*>/i.test(texto)) e('El texto contiene etiquetas HTML: escríbelo como texto plano.');
  if (/https?:\/\//i.test(texto)) w('El texto contiene direcciones web externas: usa los productos del catálogo para enlazar.');
  if (a.imagen && !esRutaPropia(a.imagen)) e('La imagen debe ser una ruta propia del sitio (que empiece por «/»); no se admiten imágenes de terceros.');
  if (a.imagen && !(a.imagenAlt ?? '').trim()) e('La imagen necesita un texto alternativo.');

  for (const o of otros) {
    if (o.id === a.id || o.estado === 'archivado') continue;
    if (similitud(a.titulo, o.titulo) >= 0.7) e(`El título es casi idéntico al de «${o.titulo}».`);
    else if (a.tipo === o.tipo && similitud(textoDe(a), textoDe(o)) >= 0.55) e(`El contenido se parece demasiado al de «${o.titulo}» (posible duplicado).`);
    else if (a.tipo === 'comparativa' && o.tipo === 'comparativa' && a.comparativa && o.comparativa) {
      const A = new Set(a.comparativa.productos); if (A.size && o.comparativa.productos.length === A.size && o.comparativa.productos.every((x) => A.has(x))) w(`Compara los mismos productos que «${o.titulo}».`);
    }
  }
  return { errores, avisos, puedePublicar: errores.length === 0 };
}
