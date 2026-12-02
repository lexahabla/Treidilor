#!/usr/bin/env node
/**
 * ==============================================================================
 * TREIDILOR — ANÁLISIS DE COBERTURA COMERCIAL Y PROVEEDORES (Equipo C · ronda 2)
 * ==============================================================================
 * Uso (desde treidilor_web):
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/cobertura-analizar.mjs \
 *        --datos <carpeta con COPIAS de products.json, affiliate-catalog.json y research-sources.director.jsonl>
 *        [--salida <carpeta FUERA del repositorio>] [--ahora <ISO>] [--sin-candidatos] [--conservar-copia]
 *   (también admite la variable TAI_COBERTURA_DATOS en lugar de --datos)
 *
 * Solo lectura: COPIA los datos a una carpeta propia de os.tmpdir() y trabaja sobre la copia (los
 * originales nunca se modifican). Con --salida, la copia de trabajo se borra al terminar (salvo --conservar-copia). Sin red, sin IA, sin credenciales: se borran del entorno del proceso las
 * claves de proveedores/IA y `CATALOG_AUTOIMPORT_ENABLED`.
 *
 * Salida (en --salida o en la carpeta temporal): cobertura-analisis.json y cobertura-resumen.txt.
 *   - matriz 7 categorías × subcategorías: publicadas, descubiertas, listas para ES, admitidas por la
 *     política por defecto (candidatos reales del abastecimiento), señales de investigación y estado;
 *   - proveedores: lo que la caché demuestra (mercado, frescura, atribución del enlace de salida);
 *   - investigación: categoría de cada consulta y relevancia de sus fuentes (ruido de servicios);
 *   - plan de búsquedas dirigidas por hueco con estimación de llamadas (PREPARADO, NO ejecutado).
 * ==============================================================================
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const origen = arg('--datos') ?? process.env.TAI_COBERTURA_DATOS;
if (!origen || !fs.existsSync(origen)) { console.error('Falta --datos <carpeta con copias de los datos> (o TAI_COBERTURA_DATOS).'); process.exit(2); }

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const salidaPedida = arg('--salida') ? path.resolve(arg('--salida')) : null;
if (salidaPedida && (salidaPedida === repo || salidaPedida.startsWith(repo + path.sep))) { console.error('La salida debe quedar FUERA del repositorio.'); process.exit(2); }
const trabajo = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-cobertura-'));
const salida = salidaPedida ?? trabajo;
fs.mkdirSync(salida, { recursive: true });
const ahora = arg('--ahora') ? new Date(arg('--ahora')) : new Date();
if (Number.isNaN(ahora.getTime())) { console.error('--ahora no es una fecha válida.'); process.exit(2); }

/* ── Copias de trabajo y entorno aislado ── */
for (const f of fs.readdirSync(origen)) if (/\.(json|jsonl)$/.test(f)) fs.copyFileSync(path.join(origen, f), path.join(trabajo, f));
process.env.TRADYLOR_DATA_DIR = trabajo;
process.env.TRADYLOR_IMAGES_DIR = path.join(trabajo, 'images');
for (const k of Object.keys(process.env)) if (/(_API_KEY|_API_TOKEN|_SECRET|_CLIENT_ID|_APP_KEY|_FEED_URL)$|^TEXT_AI_PROVIDER$|^IMAGE_AI_PROVIDER$|^TAVILY/.test(k)) delete process.env[k];
delete process.env.CATALOG_AUTOIMPORT_ENABLED;

const leer = (n) => { const p = path.join(trabajo, n); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null; };
const lista = (x, clave) => (Array.isArray(x) ? x : (x?.[clave] ?? []));

const lib = await import('./cobertura-lib.mjs');
const productos = lista(leer('products.json'), 'products');
const cacheRaw = leer('affiliate-catalog.json');
const descubiertos = lista(cacheRaw, 'products');
const jsonl = path.join(trabajo, 'research-sources.director.jsonl');
const inv = fs.existsSync(jsonl) ? lib.leerJsonl(fs.readFileSync(jsonl, 'utf8')) : { registros: [], corruptas: 0 };

const catalogo = lib.analizarCatalogo(productos);
const desc = lib.analizarDescubiertos(descubiertos, { ahora });
const investigacion = { ...lib.analizarInvestigacion(inv.registros), lineasCorruptas: inv.corruptas };

/* ── Candidatos REALES del abastecimiento (mismo código que el lote), política por defecto, sin escribir ── */
let admitidos = null;
let atribucionEbay = null;
if (!args.includes('--sin-candidatos')) {
  const lotes = await import('../src/lib/abastecimiento/lotes.ts');
  const { politicaPorDefecto, evaluarCandidato, atribucionVerificada } = await import('../src/lib/abastecimiento/politica.ts');
  const pol = politicaPorDefecto();
  const { candidatos } = await lotes.calcularCandidatos({ ahora });
  admitidos = { total: 0, porSub: {}, porRaiz: {}, porRed: {}, motivos: {} };
  for (const c of candidatos) {
    const ev = evaluarCandidato(pol, c, ahora);
    if (!ev.admitido) { for (const m of ev.motivos) admitidos.motivos[m] = (admitidos.motivos[m] ?? 0) + 1; continue; }
    admitidos.total += 1;
    const sub = c.clasificacion?.subcategoriaId ?? `${c.clasificacion?.categoriaId}::(sin subcategoría)`;
    admitidos.porSub[sub] = (admitidos.porSub[sub] ?? 0) + 1;
    admitidos.porRaiz[c.clasificacion.categoriaId] = (admitidos.porRaiz[c.clasificacion.categoriaId] ?? 0) + 1;
    admitidos.porRed[c.red] = (admitidos.porRed[c.red] ?? 0) + 1;
  }
  // Atribución de eBay SIN EBAY_CAMPAIGN_ID en el entorno (se borró arriba): cuántos enlaces pasarían igualmente porque
  // la API ya los devolvió con `campid` (itemAffiliateWebUrl con la campaña de credentials.json) y cuántos quedan bloqueados.
  const ebay = candidatos.filter((c) => c.red === 'ebay' && c.enlaceAfiliado);
  delete process.env.EBAY_CAMPAIGN_ID;
  atribucionEbay = { candidatos: ebay.length, conCampidEnElEnlace: 0, verificadosSinVariable: 0, bloqueadosSinVariable: 0 };
  for (const c of ebay) {
    let campid = false; try { campid = new URL(c.enlaceAfiliado).searchParams.has('campid'); } catch { /* enlace no válido */ }
    if (campid) atribucionEbay.conCampidEnElEnlace += 1;
    if (atribucionVerificada(c)) atribucionEbay.verificadosSinVariable += 1; else atribucionEbay.bloqueadosSinVariable += 1;
  }
}

/* ── Proveedores: lo que demuestra la caché ── */
const proveedores = {};
for (const p of descubiertos) {
  const red = String(p.network ?? 'desconocida');
  const e = (proveedores[red] ??= { total: 0, conMercado: {}, envioVerificado: 0, frescos14d: 0, monedas: {}, dominiosEnlace: {}, comercios: new Set(), ultimaSincronizacion: null });
  e.total += 1;
  e.conMercado[p.mercado ?? 'sin_mercado'] = (e.conMercado[p.mercado ?? 'sin_mercado'] ?? 0) + 1;
  if (p.envioAMercado === true) e.envioVerificado += 1;
  const t = Date.parse(p.syncedAt ?? '');
  if (Number.isFinite(t) && (ahora.getTime() - t) / 86_400_000 <= lib.DIAS_FRESCURA) e.frescos14d += 1;
  if (Number.isFinite(t) && (!e.ultimaSincronizacion || p.syncedAt > e.ultimaSincronizacion)) e.ultimaSincronizacion = p.syncedAt;
  e.monedas[p.currency ?? '?'] = (e.monedas[p.currency ?? '?'] ?? 0) + 1;
  try { const h = new URL(p.affiliateUrl).hostname; e.dominiosEnlace[h] = (e.dominiosEnlace[h] ?? 0) + 1; } catch { e.dominiosEnlace['(no válido)'] = (e.dominiosEnlace['(no válido)'] ?? 0) + 1; }
  if (p.merchantName) e.comercios.add(p.merchantName);
}
for (const e of Object.values(proveedores)) { e.comercios = e.comercios.size; }
let flags = {};
try {
  const cj = await import('../src/lib/networks/connectors/cj.ts');
  const ad = await import('../src/lib/networks/connectors/admitad.ts');
  const { resumenMercados } = await import('../src/lib/networks/mercados.ts');
  flags = { CJ_ESQUEMA_VERIFICADO: cj.CJ_ESQUEMA_VERIFICADO, ADMITAD_AUTH_VERIFICADA: ad.ADMITAD_AUTH_VERIFICADA, mercados: resumenMercados() };
} catch (e) { flags = { error: e instanceof Error ? e.message : String(e) }; }

/* ── Cobertura, plan y salida ── */
const cobertura = lib.matrizCobertura({ catalogo, descubiertos: desc, investigacion, admitidos });
const planHuecos = lib.planParaHuecos(cobertura.huecos);
const resultado = {
  generadoEn: ahora.toISOString(),
  datos: { carpetaCopia: trabajo, cacheSincronizadaEn: cacheRaw?.syncedAt ?? null },
  catalogo, descubiertos: desc, investigacion, admitidos, atribucionEbay,
  proveedores: { cache: proveedores, codigo: flags },
  cobertura,
  plan: {
    nota: 'PREPARADO, NO EJECUTADO. AliExpress: 1 llamada/consulta (product.query, ship_to_country=ES). eBay: 2 llamadas/consulta (token OAuth + Browse, EBAY_ES + deliveryCountry:ES). Coste 0 € (APIs de afiliado propias); el límite es el cupo diario de cada app.',
    completo: lib.PLAN_DESCUBRIMIENTO,
    estimacion: lib.estimarLlamadas(lib.PLAN_DESCUBRIMIENTO),
    estimacionPrioridad1: lib.estimarLlamadas(lib.PLAN_DESCUBRIMIENTO, { prioridadMaxima: 1 }),
    soloHuecosDetectados: planHuecos.map((e) => e.sub),
    estimacionSoloHuecos: lib.estimarLlamadas(planHuecos),
    fallosValidacion: lib.validarPlan(),
  },
};
fs.writeFileSync(path.join(salida, 'cobertura-analisis.json'), JSON.stringify(resultado, null, 2));
const texto = lib.resumenTexto(resultado);
fs.writeFileSync(path.join(salida, 'cobertura-resumen.txt'), texto + '\n');
console.log(texto);
if (admitidos) console.log(`\nAdmitidos por la política por defecto: ${admitidos.total} ${JSON.stringify(admitidos.porRed)} · eBay sin EBAY_CAMPAIGN_ID: ${JSON.stringify(atribucionEbay)}`);
if (arg('--salida') && !args.includes('--conservar-copia')) fs.rmSync(trabajo, { recursive: true, force: true });
console.log(`\nSalida: ${salida}`);
