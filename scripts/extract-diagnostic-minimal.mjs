#!/usr/bin/env node
/**
 * EXTRACCIÓN MÍNIMA Y DE SOLO LECTURA para el diagnóstico real del Agente 04 (C1 categorías, C2 precios, C4 redes). NO se ejecuta contra producción desde aquí: el propietario aporta una COPIA
 * de `products.json` (y, opcionalmente, de `categories.json`) y este script proyecta solo lo necesario a una carpeta AISLADA fuera del repositorio.
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/extract-diagnostic-minimal.mjs <copia-products.json> --out <carpeta-aislada> [--categorias <copia-categories.json>]
 *   En el ORIGEN, sin escribir nada: `node --input-type=module - <products.json> --categorias <categories.json> --out - < este-script.mjs > extraccion-min.json` (stdout = JSON mínimo; stderr = resumen).
 * Lista BLANCA de campos (todo lo demás se descarta, incluidos campos nuevos futuros). Excluido siempre: comisiones, visitas, historial de precios, imágenes, galería, descripciones de origen,
 * pros/contras/veredicto, especificaciones, envíos, proveedor logístico, estados internos y TODO `extra` salvo las claves permitidas. Las URL de afiliado se reducen a servidor +
 * NOMBRES de marcadores de red (sin etiquetas de afiliado, rutas ni valores); el ASIN solo consta como «presente». El texto libre (título, descripción corta, rutas de categoría) se limpia de
 * correos, teléfonos, URL y secretos; si tras limpiar queda algo con forma de dato personal o secreto, el script ABORTA sin escribir nada. Informe de extracción: solo recuentos y nombres de campo.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARCADORES = [/^awc$/i, /^aw_deep_link$/i, /^awin_deep_link$/i, /^cjdata$/i, /^asc$/i, /^kwanko_/i, /^admitad_/i];
const CLAVE_CATEGORIA = /categor|crumb|path/i;
const PERMITIDOS = ['id', 'title', 'title_short', 'category', 'category_id', 'subcategory_id', 'brand', 'merchant', 'network', 'price', 'currency', 'inStock', 'lastPriceSync', 'description', 'tags', 'normalized_tags', 'affiliateUrl', 'buyNowUrl', 'asin', 'extra'];

const RE_CORREO = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const RE_URL = /https?:\/\/\S+/gi;
const RE_TELEFONO = /(?<![\w.])\+?\d[\d\s().-]{8,}\d(?![\w.])/g;
const RE_SECRETO = /\b(?:bearer\s+[A-Za-z0-9._~+/-]{16,}|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|xox[bp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|[A-Fa-f0-9]{40,}|[A-Za-z0-9+/]{48,}={0,2})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/g;

/** Limpia un texto libre: sin correos, teléfonos, URL ni secretos; recortado. */
export function limpiarTexto(valor, max = 300) {
  if (typeof valor !== 'string') return '';
  return valor.replace(RE_SECRETO, '[secreto]').replace(RE_CORREO, '[correo]').replace(RE_URL, '[url]').replace(RE_TELEFONO, '[tel]').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** URL → `https://servidor/` + NOMBRES de marcadores de red (valor «1»); nada de rutas, etiquetas ni identificadores. */
export function redactarUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  let u; try { u = new URL(url.trim()); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol)) return '';
  const marcas = [...u.searchParams.keys()].filter((k) => MARCADORES.some((re) => re.test(k)));
  return `${u.protocol}//${u.hostname}/${marcas.length ? `?${marcas.map((k) => `${k.toLowerCase()}=1`).join('&')}` : ''}`;
}

function textosDeCategoria(extra, prof = 0, clave = '', salida = []) {
  if (salida.length >= 12 || prof > 3 || extra === null || extra === undefined) return salida;
  if (typeof extra === 'string') { if (CLAVE_CATEGORIA.test(clave) && extra.trim()) salida.push(limpiarTexto(extra, 300)); return salida; }
  if (Array.isArray(extra)) { for (const v of extra.slice(0, 12)) textosDeCategoria(v, prof + 1, clave, salida); return salida; }
  if (typeof extra === 'object') for (const [k, v] of Object.entries(extra).slice(0, 60)) textosDeCategoria(v, prof + 1, CLAVE_CATEGORIA.test(k) ? k : clave, salida);
  return salida;
}

const fecha = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined);
const texto = (v, max) => { const t = limpiarTexto(v, max); return t || undefined; };

/** Proyección mínima de una ficha (lista blanca). Devuelve también los nombres de campo descartados. */
export function proyectarProducto(p) {
  const out = { id: String(p.id) };
  for (const k of ['title', 'title_short', 'brand', 'merchant']) { const t = texto(p[k], 160); if (t) out[k] = t; }
  for (const k of ['category', 'category_id', 'subcategory_id', 'network', 'currency']) { const t = texto(p[k], 80); if (t) out[k] = t; }
  if (Number.isFinite(p.price)) out.price = p.price;
  if (typeof p.inStock === 'boolean') out.inStock = p.inStock;
  const sync = fecha(p.lastPriceSync); if (sync) out.lastPriceSync = sync;
  const desc = texto(p.description, 400); if (desc) out.description = desc;
  for (const k of ['tags', 'normalized_tags']) if (Array.isArray(p[k])) out[k] = p[k].filter((t) => typeof t === 'string').slice(0, 20).map((t) => limpiarTexto(t, 40)).filter(Boolean);
  for (const k of ['affiliateUrl', 'buyNowUrl']) { const u = redactarUrl(p[k]); if (u) out[k] = u; }
  if (String(p.asin ?? '').trim()) out.asin = 'presente';
  const e = p.extra && typeof p.extra === 'object' ? p.extra : {};
  const extra = {};
  const sinc = fecha(e.Sincronizado); if (sinc) extra.Sincronizado = sinc;
  if (e.priceReading && typeof e.priceReading === 'object') { const c = fecha(e.priceReading.capturedAt); if (c) extra.priceReading = { capturedAt: c, ...(e.priceReading.capturedAtInferred === true ? { capturedAtInferred: true } : {}) }; }
  if (e.refresh && typeof e.refresh === 'object') {
    const r = e.refresh; const m = {};
    for (const k of ['lastAttemptAt', 'lastVerifiedAt']) { const f = fecha(r[k]); if (f) m[k] = f; }
    if (['ok', 'error', 'no_source'].includes(r.status)) m.status = r.status;
    if (Number.isInteger(r.failures) && r.failures >= 0) m.failures = r.failures;
    const le = texto(r.lastError, 120); if (le) m.lastError = le;
    if (Object.keys(m).length) extra.refresh = m;
  }
  const redes = e.crossMerchant && Array.isArray(e.crossMerchant.networks) ? e.crossMerchant.networks.filter((n) => typeof n === 'string').slice(0, 6).map((n) => limpiarTexto(n, 30)).filter(Boolean) : [];
  if (redes.length) extra.crossMerchant = { networks: redes };
  const rutas = textosDeCategoria(e).filter(Boolean); if (rutas.length) extra.rutasCategoria = rutas.slice(0, 12);
  if (Object.keys(extra).length) out.extra = extra;
  const descartados = Object.keys(p).filter((k) => !PERMITIDOS.includes(k));
  return { out, descartados };
}

/** Proyección de la taxonomía pública (sin iconos ni descripciones). */
export function proyectarCategorias(lista) {
  return (Array.isArray(lista) ? lista : []).map((c) => ({ id: String(c.id), name: limpiarTexto(c.name, 80), ...(c.parentId ? { parentId: String(c.parentId) } : {}), keywords: (Array.isArray(c.keywords) ? c.keywords : []).filter((k) => typeof k === 'string').slice(0, 80).map((k) => limpiarTexto(k, 40)).filter(Boolean) }));
}

/** Busca formas de dato personal o secreto en el JSON resultante. Devuelve solo CAMPOS y tipos (nunca el valor). */
export function escanearSalida(productos) {
  const hallazgos = [];
  const reglas = [['correo', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/], ['telefono', /(?<![\w.])\+?\d[\d\s().-]{8,}\d(?![\w.])/], ['secreto', new RegExp(RE_SECRETO.source)], ['etiqueta_afiliado', /[?&](tag|ref|aff|affid|clickid|subid)=/i]];
  const visitar = (v, ruta, id) => {
    if (typeof v === 'string') { for (const [tipo, re] of reglas) if (re.test(v)) hallazgos.push({ id, campo: ruta, tipo }); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => visitar(x, `${ruta}[${i}]`, id)); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) visitar(x, ruta ? `${ruta}.${k}` : k, id);
  };
  for (const p of productos) visitar(p, '', p.id);
  return hallazgos;
}

export function extraer(productos, categorias) {
  const lista = productos.filter((p) => p && typeof p === 'object' && p.id !== undefined && p.id !== null && String(p.id).trim() !== '');
  const proyectados = []; const excluidos = {};
  for (const p of lista) { const { out, descartados } = proyectarProducto(p); proyectados.push(out); for (const k of descartados) excluidos[k] = (excluidos[k] ?? 0) + 1; }
  const hallazgos = escanearSalida(proyectados);
  return { productos: proyectados, categorias: categorias ? proyectarCategorias(categorias) : null, excluidos, hallazgos, omitidos: productos.length - lista.length };
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const dentro = (hijo, padre) => { const r = path.relative(padre, hijo); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
/** ¿La ruta está dentro de un repositorio o proyecto (algún ancestro con `.git` o `package.json`)? Así vale igual en el equipo local que en el servidor de origen. */
export function enRepositorio(p) {
  let d = path.resolve(p);
  for (;;) { if (fs.existsSync(path.join(d, '.git')) || fs.existsSync(path.join(d, 'package.json'))) return true; const up = path.dirname(d); if (up === d) return false; d = up; }
}

export function main(argv = process.argv.slice(2)) {
  const entrada = argv[0]; const opc = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
  const salida = opc('out');
  if (!entrada || entrada.startsWith('--') || !salida) { console.error('Uso: extract-diagnostic-minimal.mjs <copia-products.json> --out <carpeta aislada fuera del repositorio> [--categorias <copia-categories.json>]'); return 2; }
  const aStdout = salida === '-';
  const dest = aStdout ? '' : path.resolve(salida);
  if (!aStdout && (dentro(dest, RAIZ) || enRepositorio(dest))) { console.error('La carpeta de salida debe estar FUERA del repositorio (p. ej. una carpeta aislada de pruebas).'); return 2; }
  const brutoP = fs.readFileSync(entrada); const productos = JSON.parse(brutoP.toString('utf8'));
  if (!Array.isArray(productos)) { console.error('La entrada no es una lista de productos.'); return 2; }
  const catsArg = opc('categorias'); const brutoC = catsArg ? fs.readFileSync(catsArg) : null;
  const r = extraer(productos, brutoC ? JSON.parse(brutoC.toString('utf8')) : null);
  if (r.hallazgos.length) { console.error(`ABORTADO: quedan ${r.hallazgos.length} formas de dato personal o secreto tras limpiar (solo campos): ${[...new Set(r.hallazgos.map((h) => `${h.campo}:${h.tipo}`))].slice(0, 10).join(', ')}. No se ha escrito nada.`); return 1; }
  if (aStdout) {
    // Modo ORIGEN: sin escribir ningún archivo; el JSON mínimo sale por stdout y el resumen por stderr (recuentos y nombres de campo, nunca valores).
    process.stdout.write(`${JSON.stringify({ productos: r.productos, categorias: r.categorias })}
`);
    console.error(`Extraídas ${r.productos.length} fichas (stdout). Entrada SHA-256 ${sha(brutoP)}. Campos descartados: ${Object.keys(r.excluidos).join(', ') || 'ninguno'}. Sin hallazgos de datos personales ni secretos.`);
    return 0;
  }
  fs.mkdirSync(dest, { recursive: true });
  const jp = `${JSON.stringify(r.productos)}\n`; fs.writeFileSync(path.join(dest, 'products-min.json'), jp, { flag: 'wx' });
  if (r.categorias) fs.writeFileSync(path.join(dest, 'categories-min.json'), `${JSON.stringify(r.categorias)}\n`, { flag: 'wx' });
  const informe = { generadoEn: new Date().toISOString(), entradaSha256: sha(brutoP), salidaSha256: sha(Buffer.from(jp)), productos: r.productos.length, omitidosSinId: r.omitidos, categorias: r.categorias ? r.categorias.length : 0, camposDescartados: r.excluidos, escaneo: 'sin_hallazgos' };
  fs.writeFileSync(path.join(dest, 'informe-extraccion.json'), `${JSON.stringify(informe, null, 1)}\n`, { flag: 'wx' });
  console.log(`Extraídas ${r.productos.length} fichas a ${dest} (sin hallazgos de datos personales ni secretos). Campos descartados: ${Object.keys(r.excluidos).length}.`);
  return 0;
}

if (process.argv[1] === '-' || (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
