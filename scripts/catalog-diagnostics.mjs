#!/usr/bin/env node
/**
 * Diagnóstico de SOLO LECTURA del catálogo para el Agente 04 (C1 categorías, C2 precios, C4 redes). Trabaja sobre una COPIA del `products.json`; nunca lo modifica ni escribe junto a él.
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/catalog-diagnostics.mjs <copia-products.json> [--categorias <categories.json>] [--ahora ISO]
 *        [--out <informe.json>] [--md <informe.md>]
 * Secciones: «redes» (cuántas fichas quedaban como `~` y cuántas pasan a tener red deducida, con su señal), «categorias» (propuestas con confianza para fichas sin categoría) y «precios»
 * (reparto por estado de precio). Con `--categorias` se usan las categorías REALES (copia de `categories.json`); sin él se avisa de que se usan las de por defecto.
 * Las rutas de salida no pueden ser la entrada. No consulta la red ni ninguna fuente comercial.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const entrada = args[0];
const opc = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
if (!entrada || entrada.startsWith('--')) { console.error('Uso: catalog-diagnostics.mjs <copia-products.json> [--categorias <categories.json>] [--ahora ISO] [--out f.json] [--md f.md]'); process.exit(2); }
const salidas = [opc('out'), opc('md')].filter(Boolean);
for (const s of salidas) if (path.resolve(s) === path.resolve(entrada) || path.resolve(s) === path.resolve(opc('categorias') ?? '\0')) { console.error('La salida no puede ser un archivo de entrada.'); process.exit(2); }

const { DEFAULT_CATEGORIES } = await import('../src/lib/categories.ts');
const { detectNetworkId } = await import('../src/lib/productNetwork.ts');
const { proposeCategories, summarizeProposals } = await import('../src/lib/categoryProposals.ts');
const { summarizePriceStatus, priceStatusOf } = await import('../src/lib/priceStatus.ts');
const { summarizeCatalogIntegrity } = await import('../src/lib/catalogIntegrity.ts');

const bruto = JSON.parse(fs.readFileSync(entrada, 'utf8'));
// Admite la lista de productos de una copia o el JSON de la extracción mínima `{ productos, categorias }` (con la taxonomía incluida).
const productos = Array.isArray(bruto) ? bruto : bruto && Array.isArray(bruto.productos) ? bruto.productos : null;
if (!productos) { console.error('La entrada no es una lista de productos ni una extracción mínima.'); process.exit(2); }
const catsArg = opc('categorias');
const catsExtraidas = !Array.isArray(bruto) && Array.isArray(bruto.categorias) && bruto.categorias.length ? bruto.categorias : null;
const categorias = catsArg ? JSON.parse(fs.readFileSync(catsArg, 'utf8')) : catsExtraidas ?? DEFAULT_CATEGORIES;
const ahora = new Date(opc('ahora') ?? Date.now());
const avisos = catsArg || catsExtraidas ? [] : ['Se usan las categorías POR DEFECTO: para propuestas fiables pasa una copia del `categories.json` real con --categorias.'];

// C4 · redes
const explicita = (p) => typeof p.network === 'string' && p.network.trim() !== '';
const porSenal = { explicita: 0, crossMerchant: 0, enlace: 0, asin: 0, comercio: 0, sin_red: 0 };
for (const p of productos) {
  if (explicita(p)) { porSenal.explicita += 1; continue; }
  const id = detectNetworkId(p);
  if (!id) porSenal.sin_red += 1;
  else if (Array.isArray(p.extra?.crossMerchant?.networks) && p.extra.crossMerchant.networks.length) porSenal.crossMerchant += 1;
  else if (String(p.asin ?? '').trim() && !/^https?:/i.test(String(p.affiliateUrl ?? '')) && id === 'amazon') porSenal.asin += 1;
  else if (/^https?:/i.test(String(p.affiliateUrl ?? p.buyNowUrl ?? ''))) porSenal.enlace += 1;
  else porSenal.comercio += 1;
}
const redes = { total: productos.length, antes_sin_red: productos.length - porSenal.explicita, despues_sin_red: porSenal.sin_red, recuperadas: productos.length - porSenal.explicita - porSenal.sin_red, porSenal };

// C1 · categorías
const propuestas = proposeCategories(productos, categorias);
const categoriasRes = { sinCategoria: propuestas.length, porConfianza: summarizeProposals(propuestas) };

// C2 · precios
const precios = { porEstado: summarizePriceStatus(productos, ahora), maxAgeDays: 30 };
const aRefrescar = productos.filter((p) => priceStatusOf(p, ahora).needsRefresh).length;

// Integridad de las fichas GUARDADAS (origen incompleto, comercio malformado, variantes de categoría, etiquetas, precios extremos): solo recuentos y propuestas, nada aplicado.
const integridad = summarizeCatalogIntegrity(productos);
const informe = { generadoEn: new Date().toISOString(), entrada: path.basename(entrada), avisos, integridad, redes, categorias: { ...categoriasRes, propuestas }, precios: { ...precios, necesitanRefresco: aRefrescar } };
console.log(`Fichas: ${productos.length}`);
console.log(`REDES (C4): sin red antes ${redes.antes_sin_red} → después ${redes.despues_sin_red} (recuperadas ${redes.recuperadas}; señales ${JSON.stringify(porSenal)})`);
console.log(`CATEGORÍAS (C1): ${categoriasRes.sinCategoria} fichas sin categoría · ${JSON.stringify(categoriasRes.porConfianza)}`);
console.log(`INTEGRIDAD: sin red ${integridad.sinRedExplicita.count} · sin moneda ${integridad.sinMoneda.count} · sin disponibilidad ${integridad.sinDisponibilidad.count} · comercio malformado ${integridad.comercioMalformado.count} (reparables ${integridad.reparacionesComercio.length}) · categoría sin id ${integridad.categoriaSinId.count} · sin etiquetas ${integridad.sinEtiquetas.count} · precios extremos ${integridad.preciosExtremos.length} (a revisar ${integridad.preciosExtremos.filter((x) => x.veredicto === 'revisar').length})`);
console.log(`PRECIOS (C2): ${JSON.stringify(precios.porEstado)} · necesitan refresco ${aRefrescar}`);
for (const a of avisos) console.log(`AVISO: ${a}`);
if (opc('out')) fs.writeFileSync(opc('out'), `${JSON.stringify(informe, null, 1)}\n`, { flag: 'wx' });
if (opc('md')) {
  const filas = propuestas.map((x) => `| ${x.id} | ${x.title.replace(/\|/g, '/')} | ${x.confidence} | ${x.proposal ? `${x.proposal.name}${x.proposal.subcategoryName ? ` › ${x.proposal.subcategoryName}` : ''}` : x.candidates.map((c) => c.name).join(' / ') || '—'} | ${x.evidence.join('; ').replace(/\|/g, '/')} |`);
  fs.writeFileSync(opc('md'), ['# Propuestas de categoría (solo lectura; nada aplicado)', '', ...avisos.map((a) => `> ${a}`), '', '| id | título | confianza | propuesta / candidatos | evidencias |', '|---|---|---|---|---|', ...filas, ''].join('\n'), { flag: 'wx' });
}
