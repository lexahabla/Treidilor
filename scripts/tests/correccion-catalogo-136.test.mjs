// Correcciones locales tras el diagnóstico de las 136 fichas reales: comercio «[object Object]», campos de origen de las altas mínimas (AliExpress), propuestas de categoría para accesorios,
// plan de refresco de precios, métricas de conversión de la analítica y filtro de tráfico automatizado. Todo con datos sintéticos y casos límite; sin red ni escritura comercial.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-correccion-');
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const leer = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const sinComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const M = await import('../../src/lib/merchantName.ts');
const O = await import('../../src/lib/productOriginFields.ts');
const CP = await import('../../src/lib/categoryProposals.ts');
const PL = await import('../../src/lib/priceRefreshPlan.ts');
const AM = await import('../../src/lib/analyticsMonths.ts');
const TF = await import('../../src/lib/trafficFilter.ts');

test('COMERCIO · un objeto o el literal «[object Object]» nunca se guardan como nombre; se usa el nombre real o el valor de reserva, sin inventar', () => {
  assert.equal(M.merchantName('Amazon'), 'Amazon'); assert.equal(M.merchantName({ name: 'Amazon' }), 'Amazon'); assert.equal(M.merchantName({ sellerName: ' Tienda Uno ' }), 'Tienda Uno');
  for (const malo of [{}, { id: 7 }, [], null, undefined, 5, '[object Object]', '[object Object] ', 'undefined', 'null', '   ', { name: '[object Object]' }]) assert.equal(M.merchantName(malo, 'Comercio Externo'), 'Comercio Externo', JSON.stringify(malo));
  assert.equal(M.merchantName({}), ''); assert.equal(M.isMalformedMerchant('[object Object]'), true); assert.equal(M.isMalformedMerchant('Amazon'), false);
  for (const f of ['src/lib/catalogStore.ts', 'src/lib/pipeline/stageIngest.ts', 'src/pages/api/admin/add-product.ts']) { const t = sinComentarios(leer(f)); assert.match(t, /merchantName\(/, f); assert.doesNotMatch(t, /String\(data\.merchant/, `${f} ya no convierte el comercio con String()`); }
  assert.match(sinComentarios(leer('src/pages/api/admin/add-product.ts')), /merchantName\(explicit\)/);
});

test('CAMPOS DE ORIGEN · la red se deduce (nunca sobrescribe una explícita); moneda y disponibilidad NO se inventan y se declaran como ausentes', () => {
  const ali = { id: 'a', title: 'Cargador', merchant: 'aliexpress', price: 3.59, affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', buyNowUrl: 'https://es.aliexpress.com/item/1.html' };
  assert.equal(O.deriveNetwork(ali), 'aliexpress'); const p = { ...ali }; assert.equal(O.completeOriginFields(p), 'network'); assert.equal(p.network, 'aliexpress');
  assert.equal(p.currency, undefined, 'la moneda no se inventa'); assert.equal(p.inStock, undefined, 'la disponibilidad no se inventa'); assert.equal(p.lastPriceSync, undefined);
  assert.deepEqual(O.missingOriginFields(p), ['currency', 'inStock']); assert.deepEqual(O.missingOriginFields({ network: 'amazon', currency: 'EUR', inStock: false }), []);
  const explicita = { ...ali, network: 'ebay' }; assert.equal(O.completeOriginFields(explicita), null); assert.equal(explicita.network, 'ebay', 'una red explícita manda');
  const sinSenal = { id: 'z', title: 'x', merchant: 'Comercio Externo', affiliateUrl: 'https://tienda.example/p' }; assert.equal(O.completeOriginFields(sinSenal), null); assert.equal(sinSenal.network, undefined, 'sin señal no se asigna red');
  const t = sinComentarios(leer('src/pages/api/admin/add-product.ts')); assert.match(t, /completeOriginFields\(base\)/); assert.match(t, /missingOriginFields\(base\)/); assert.doesNotMatch(t, /base\.currency\s*=\s*['"`]/, 'no se asigna una moneda por defecto');
});

test('CATEGORÍAS · los adaptadores/cables/cargadores no se clasifican por palabras genéricas ni por compatibilidades («macbook», «laptop»); un portátil real sigue yendo a Portátiles', () => {
  const cats = [
    { id: 'informatica', name: 'Informática', keywords: ['portatil', 'laptop', 'macbook', 'tablet', 'adaptador', 'monitor', 'teclado', 'ordenador'] },
    { id: 'portabilidad', name: 'Portabilidad', keywords: ['smartwatch', 'apple watch', 'galaxy watch', 'powerbank'] },
    { id: 'informatica--portatiles', name: 'Portátiles', parentId: 'informatica', keywords: ['laptop', 'portatil', 'macbook', 'chromebook'] },
  ];
  const lista = [
    { id: 'otg', title: 'Adaptador USB OTG USB-C macho a hembra para móviles y laptop', description: 'Compatible con MacBook, tablet y laptop.' },
    { id: 'cable', title: 'Cable tipo C a USB-C 100W carga rápida', description: 'Funciona con macbook y portátil' },
    { id: 'portatil', title: 'Portátil Lenovo IdeaPad 15 pulgadas', description: 'Ordenador portátil con SSD' },
    { id: 'reloj', title: 'Cargador inalámbrico magnético Essager para Apple Watch', brand: 'Essager', description: '' },
    { id: 'vecina1', title: 'Correa Essager', brand: 'Essager', category: 'Portabilidad', category_id: 'portabilidad' }, { id: 'vecina2', title: 'Cristal Essager', brand: 'Essager', category: 'Portabilidad', category_id: 'portabilidad' }, { id: 'vecina3', title: 'Funda Essager', brand: 'Essager', category: 'Portabilidad', category_id: 'portabilidad' },
  ];
  const r = Object.fromEntries(CP.proposeCategories(lista, cats).map((x) => [x.id, x]));
  for (const id of ['otg', 'cable']) { assert.ok(!['alta', 'media'].includes(r[id].confidence), `${id}: nunca confianza alta/media por genéricas o compatibilidad`); assert.notEqual(r[id].proposal?.subcategoryId, 'informatica--portatiles', `${id} no es un portátil`); assert.ok(r[id].evidence.some((e) => /accesorio/.test(e))); }
  assert.equal(r.portatil.proposal.categoryId, 'informatica'); assert.equal(r.portatil.proposal.subcategoryId, 'informatica--portatiles'); assert.ok(['alta', 'media'].includes(r.portatil.confidence));
  assert.equal(r.reloj.proposal.categoryId, 'portabilidad', 'la evidencia de la marca (fichas vecinas) sigue funcionando'); assert.ok(['baja', 'media'].includes(r.reloj.confidence)); assert.notEqual(r.reloj.confidence, 'alta', 'un accesorio sin ruta de categoría nunca llega a alta');
  assert.equal(CP.isAccessoryTitle('Adaptador OTG'), true); assert.equal(CP.isAccessoryTitle('Portátil Lenovo'), false);
});

const ahora = new Date('2026-11-19T12:00:00Z');
const hace = (d) => new Date(ahora.getTime() - d * 86_400_000).toISOString();
test('PLAN DE REFRESCO · solo lo pendiente, por fuente y en lotes estables; sin red, sin identificador o sin adaptador se declaran; las fuentes de pago exigen autorización; no escribe nada', () => {
  const amazon = (i, extra = {}) => ({ id: `amazon-b0${String(i).padStart(8, '0')}`, network: 'amazon', asin: `B0${String(i).padStart(8, '0')}`, merchant: 'Amazon', price: 10, currency: 'EUR', affiliateUrl: `https://www.amazon.es/dp/B0${i}`, ...extra });
  const productos = [
    ...Array.from({ length: 25 }, (_, i) => amazon(i)),
    amazon(900, { lastPriceSync: hace(2), extra: { refresh: { lastVerifiedAt: hace(2), status: 'ok' } } }),
    { id: 'ali-1', network: 'aliexpress', merchant: 'aliexpress', price: 3, affiliateUrl: 'https://s.click.aliexpress.com/e/x' }, { id: 'ali-2', network: 'aliexpress', merchant: 'aliexpress', price: 4, affiliateUrl: 'https://s.click.aliexpress.com/e/y' },
    { id: 'ali-sin-red', merchant: 'aliexpress', price: 5 }, { id: 'sin-red', merchant: 'Comercio Externo', price: 5 }, { id: 'sin-id', network: 'ebay', merchant: 'ebay', price: 9 }, { id: 'rara', network: 'etsy', merchant: 'Etsy', price: 9, affiliateUrl: 'https://etsy.example/x' },
  ];
  const copia = JSON.stringify(productos); const plan = PL.planPriceRefresh(productos, ahora);
  assert.equal(JSON.stringify(productos), copia, 'no modifica las fichas'); assert.equal(plan.totalProducts, 32); assert.equal(plan.needRefresh, 31, 'la ficha verificada hace 2 días no necesita refresco');
  const am = plan.sources.amazon; assert.equal(am.candidates, 25); assert.equal(am.batches.length, 3); assert.ok(am.batches.every((b) => b.length <= am.batchSize)); assert.equal(am.estimatedDays, 3); assert.equal(am.pago, true); assert.equal(am.requiereAutorizacion, true);
  assert.equal(plan.sources.aliexpress.candidates, 2); assert.equal(plan.sources.aliexpress.adaptadorDisponible, false); assert.equal(plan.sources.aliexpress.requiereAutorizacion, true, 'adaptador opt-in: no se ejecuta sin habilitarlo expresamente');
  assert.deepEqual(plan.excluded.map((e) => e.reason).sort(), ['fuente_no_soportada', 'sin_identificador_reconsultable', 'sin_identificador_reconsultable', 'sin_red']);
  assert.deepEqual(PL.planPriceRefresh(productos, ahora), plan, 'reproducible'); assert.equal(plan.minVerifiedReadings, 3);
  assert.equal(PL.CAMPOS_ESCRIBIBLES.filter((c) => PL.CAMPOS_PROTEGIDOS.includes(c)).length, 0, 'ningún campo protegido es escribible'); for (const c of ['description', 'normalized_tags', 'category', 'brand']) assert.ok(PL.CAMPOS_PROTEGIDOS.includes(c));
  const src = sinComentarios(leer('src/lib/priceRefreshPlan.ts')); assert.doesNotMatch(src, /fetch\(|writeFile|node:fs|process\.env/);
});

const ev = (type, extra = {}) => ({ type, createdAt: '2026-11-10T10:00:00.000Z', ...extra });
test('ANALÍTICA · los clics de salida sin sesión no son conversiones (antes daban 127,7 %); con cero compras la conversión de compra es 0; nunca supera el 100 %', () => {
  const vistas = Array.from({ length: 20 }, (_, i) => ev('page_view', { sessionId: `s${i}`, visitorId: `v${i}`, referrer: '' }));
  const sinSesion = Array.from({ length: 30 }, () => ev('outbound_click', { source: 'redirect' }));
  const m = AM.computeMetricas([...vistas, ...sinSesion]);
  assert.equal(m.salidas, 30, 'las salidas se siguen contando'); assert.equal(m.clicsSinSesion, 30); assert.equal(m.conversionPct, 0, 'sin sesión no hay conversión de sesión'); assert.equal(m.sesionesConSalida, 0); assert.equal(m.conversionCompraPct, 0); assert.equal(m.compras, 0); assert.equal(m.carritos, 0);
  const antes = 30 / 20 * 100; assert.ok(antes > 100, 'el cálculo anterior daba más del 100 %');
  const conSesion = [...vistas, ...vistas.slice(0, 5).flatMap((v) => [ev('outbound_click', { sessionId: v.sessionId }), ev('outbound_click', { sessionId: v.sessionId })])];
  const c = AM.computeMetricas(conSesion); assert.equal(c.salidas, 10); assert.equal(c.sesionesConSalida, 5, 'varias salidas de una sesión cuentan una vez'); assert.equal(c.conversionPct, 25); assert.equal(c.clicsSinSesion, 0); assert.equal(c.conversionCompraPct, 0);
  const compras = AM.computeMetricas([...vistas, ev('purchase', { sessionId: 's0', amount: 40 }), ev('purchase', { sessionId: 's0', amount: 10 }), ev('purchase', { sessionId: 's1', amount: 20 }), ev('purchase', {})]);
  assert.equal(compras.compras, 4); assert.equal(compras.conversionCompraPct, 10, 'dos sesiones distintas compradoras de 20'); assert.equal(compras.conversionPct, 10); assert.equal(compras.aov, 23.33);
  const fantasma = AM.computeMetricas([ev('page_view', { sessionId: 's1' }), ev('outbound_click', { sessionId: 'otra-sesion' }), ev('purchase', { sessionId: 'otra-2' })]); assert.ok(fantasma.conversionPct <= 100); assert.equal(fantasma.conversionPct, 66.7, '2 de las 3 sesiones observadas convierten: el numerador nunca supera al denominador');
  const vacio = AM.computeMetricas([]); for (const k of ['sesiones', 'visitas', 'salidas', 'compras', 'conversionPct', 'conversionCompraPct', 'clicsSinSesion', 'sesionesConSalida', 'aov']) assert.equal(vacio[k], 0, k);
  const antiguos = AM.computeMetricas([ev('page_view', { visitorId: 'v1' }), ev('page_view', { visitorId: 'v1' }), ev('outbound_click', { visitorId: 'v1' })]); assert.ok(antiguos.conversionPct <= 100 && antiguos.conversionPct >= 0);
  for (const n of [1, 7, 50]) { const e = Array.from({ length: n }, (_, i) => [ev('page_view', { sessionId: `x${i}` }), ev('outbound_click', { sessionId: `x${i}` }), ev('outbound_click', { sessionId: `x${i}` }), ev('purchase', { sessionId: `x${i}`, amount: 5 })]).flat(); const r = AM.computeMetricas(e); assert.equal(r.conversionPct, 100); assert.equal(r.conversionCompraPct, 100); }
});

test('TRÁFICO AUTOMATIZADO · rastreadores, monitores y navegadores sin interfaz se ignoran en la analítica; un navegador normal no; las rutas lo usan y la redirección sigue funcionando', () => {
  for (const ua of ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0)', 'Mozilla/5.0 HeadlessChrome/120.0', 'curl/8.4.0', 'python-requests/2.31', 'UptimeRobot/2.0', 'facebookexternalhit/1.1', 'Go-http-client/1.1', 'n8n', '', undefined, null, 'x']) assert.equal(TF.isAutomatedUserAgent(ua), true, String(ua));
  for (const ua of ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0']) assert.equal(TF.isAutomatedUserAgent(ua), false, ua);
  const ev1 = sinComentarios(leer('src/pages/api/analytics/event.ts')); assert.match(ev1, /isAutomatedUserAgent\(request\.headers\.get\('user-agent'\)\)/);
  const red = sinComentarios(leer('src/pages/api/redirect.ts')); assert.match(red, /if \(!isAutomatedUserAgent\(request\.headers\.get\('user-agent'\)\)\)\s*\{\s*trackEvent/); assert.match(red, /new Response\(null, \{ status: 302, headers: redirectHeaders\(destination\) \}\)/, 'la redirección no depende del filtro');
});

const CI = await import('../../src/lib/catalogIntegrity.ts');
const { spawnSync } = await import('node:child_process');
const productosSinteticos = () => [
  { id: 'a1', title: 'Cargador', merchant: 'aliexpress', price: 3.5, affiliateUrl: 'https://s.click.aliexpress.com/e/1' },
  ...Array.from({ length: 12 }, (_, i) => ({ id: `ali-${i}`, title: `Cable ${i}`, merchant: 'aliexpress', network: 'aliexpress', currency: 'EUR', inStock: true, category: i % 2 ? 'Cables y Adaptadores' : 'Cables y adaptadores', category_id: 'portabilidad', price: 4 + i, normalized_tags: ['Cable'], affiliateUrl: `https://s.click.aliexpress.com/e/${i}` })),
  { id: 'amazon-b0aaaaaaaa', title: 'Teclado', merchant: '[object Object]', network: 'amazon', asin: 'B0AAAAAAAA', currency: 'EUR', inStock: true, category: 'Informática', category_id: 'informatica', price: 30, affiliateUrl: 'https://www.amazon.es/dp/B0AAAAAAAA' },
  { id: 'mac', title: 'Portátil Apple MacBook Pro 16', merchant: 'Amazon', network: 'amazon', currency: 'EUR', inStock: true, category: 'Informática', category_id: 'informatica', price: 3089 },
  { id: 'raro', title: 'Sujeta bolígrafos de pared', merchant: 'ebay', network: 'ebay', currency: 'EUR', inStock: true, category: 'Hogar', category_id: 'hogar', price: 4900 },
  { id: 'sin-id', title: 'Ventilador', merchant: 'aliexpress', network: 'aliexpress', currency: 'EUR', inStock: true, category: 'Hogar & Cocina', price: 9 },
];
test('INTEGRIDAD · detecta origen incompleto, comercio malformado (con reparación propuesta), variantes de categoría, etiquetas y precios extremos sin dar ninguno por incorrecto; no modifica nada', () => {
  const datos = productosSinteticos(); const copia = JSON.stringify(datos); const r = CI.summarizeCatalogIntegrity(datos);
  assert.equal(JSON.stringify(datos), copia, 'solo lectura'); assert.equal(r.total, datos.length);
  assert.deepEqual([r.sinRedExplicita.ids, r.sinMoneda.ids, r.sinDisponibilidad.ids, r.incompletasDeOrigen.ids], [['a1'], ['a1'], ['a1'], ['a1']]); assert.equal(r.sinSincronizacion.count, datos.length, 'ninguna trae fecha de lectura');
  assert.deepEqual(r.comercioMalformado.ids, ['amazon-b0aaaaaaaa']); assert.deepEqual(r.reparacionesComercio.map((x) => [x.id, x.from, x.to, x.confidence]), [['amazon-b0aaaaaaaa', '[object Object]', 'Amazon', 'alta']]);
  assert.equal(CI.proposeMerchant({ id: 'x', merchant: '[object Object]' }), null, 'sin señal de red no se propone ningún comercio');
  assert.deepEqual(r.categoriaSinId.ids, ['sin-id']); assert.equal(r.variantesDeCategoria.length, 1); assert.equal(r.variantesDeCategoria[0].variantes.length, 2);
  assert.equal(r.sinEtiquetas.count, 5, '12 con etiquetas; las 5 restantes no'); assert.deepEqual(r.etiquetasPorOrigen.aliexpress, { con: 12, sin: 2 });
  const mac = r.preciosExtremos.find((x) => x.id === 'mac'); const raro = r.preciosExtremos.find((x) => x.id === 'raro'); assert.equal(mac.veredicto, 'plausible'); assert.equal(raro.veredicto, 'revisar', 'un precio alto en una familia barata y sin tipo de producto caro se marca para revisar, no se corrige');
  assert.equal(CI.summarizeCatalogIntegrity([]).total, 0); assert.equal(CI.summarizeCatalogIntegrity([null, 5, 'x']).total, 0);
});

test('PROPUESTAS DE REPARACIÓN · el script agrupa por familias, no aplica nada, no inventa moneda ni disponibilidad y se niega a escribir dentro del repositorio', () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'), 'tai-repar-')); try {
    const min = path.join(tmp, 'min.json'); fs.writeFileSync(min, JSON.stringify({ productos: productosSinteticos(), categorias: [{ id: 'portabilidad', name: 'Portabilidad', keywords: ['smartwatch'] }, { id: 'informatica', name: 'Informática', keywords: ['teclado'] }] }));
    const correr = (...a) => spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', 'scripts/propuestas-reparacion-catalogo.mjs', ...a], { cwd: RAIZ, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')) });
    const antes = fs.readFileSync(min, 'utf8'); const r = correr('--min', min, '--out', path.join(tmp, 'salida')); assert.equal(r.status, 0, r.stderr); assert.equal(fs.readFileSync(min, 'utf8'), antes);
    const j = JSON.parse(fs.readFileSync(path.join(tmp, 'salida', 'propuestas-reparacion.json'), 'utf8')); assert.equal(j.aplicado, false); const ids = j.familias.map((f) => f.id);
    for (const esperado of ['F1-aliexpress', 'F3-comercio-malformado', 'F4-nombres-de-categoria', 'F5-etiquetas', 'F6-precios', 'F7-precios-extremos']) assert.ok(ids.includes(esperado), esperado);
    const f1 = j.familias.find((f) => f.id === 'F1-aliexpress'); const campo = (c) => f1.cambios.find((x) => x.campo === c);
    assert.equal(campo('network').valor, 'aliexpress'); assert.equal(campo('network').confianza, 'alta'); assert.equal(campo('currency').valor, 'EUR'); assert.equal(campo('currency').confirmado, false, 'la moneda es una inferencia, no un dato confirmado'); assert.equal(campo('currency').base, 'inferido_de_fichas_hermanas'); assert.equal(campo('network').decision, 'aprobada'); assert.equal(campo('inStock').valor, null); assert.equal(campo('inStock').aplicableAlCatalogo, false); assert.equal(campo('lastPriceSync').valor, null);
    for (const f of j.familias.filter((x) => x.id.startsWith('F2-'))) { assert.equal(f.aplicable, false, f.id); assert.equal(f.cambios, undefined, `${f.id}: F2 no autorizada, sin cambios propuestos`); }
    assert.ok(ids.includes('F2-taxonomia')); assert.match(j.familias.find((f) => f.id === 'F2-taxonomia').propuesta.noSeHace, /No se crea ninguna categoría/);
    const f3 = j.familias.find((f) => f.id === 'F3-comercio-malformado'); assert.equal(f3.estadoDecision, 'aprobada'); assert.equal(f3.cambios[0].evidencia.red, 'amazon'); assert.ok(['presente', 'en_el_identificador'].includes(f3.cambios[0].evidencia.asin));
    const f4 = j.familias.find((f) => f.id === 'F4-nombres-de-categoria'); assert.equal(f4.textosSinIdentificador[0].estado, 'no_resuelto', 'Hogar & Cocina no es un nombre oficial ni un alias: no se resuelve'); assert.equal(f4.textosSinIdentificador[0].categoryId, null); assert.ok(f4.equivalencias.every((e) => e.decision === 'aprobada' && e.categoryId === 'portabilidad'));
    const f6 = j.familias.find((f) => f.id === 'F6-precios'); assert.equal(f6.plan.porFuente.amazon.presupuesto.creditosPorConsulta, 5); assert.equal(f6.plan.porFuente.aliexpress.presupuesto.creditosMinimos, null, 'sin coste conocido no se inventa uno'); assert.ok(f6.plan.protecciones.length >= 5);
    const f5 = j.familias.find((f) => f.id === 'F5-etiquetas'); assert.ok(f5.propuestas.every((p) => p.base === 'extraidas_del_titulo_y_la_descripcion')); assert.equal(f5.aplicable, false);
    assert.equal(j.familias.find((f) => f.id === 'F7-precios-extremos').aplicable, false); assert.equal(j.familias.find((f) => f.id === 'F6-precios').aplicable, false);
    assert.equal(correr('--min', min, '--out', path.join(tmp, 'salida')).status, 1, 'no sobrescribe resultados anteriores');
    const dentro = correr('--min', min, '--out', path.join(RAIZ, 'tmp-no-escribir')); assert.equal(dentro.status, 2); assert.equal(fs.existsSync(path.join(RAIZ, 'tmp-no-escribir')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
