// Amazon integrado como un proveedor más: explorar sin texto, «Añadir» con su información completa, editor y guardado. SIN RED y con datos ficticios.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, apiRequest, jsonOf, mockFetch, setupIsolatedData } from './_helpers.mjs';

// El cliente respeta 1 petición por segundo; aquí no se habla con Amazon y no hace falta esperar de verdad.
const esperaReal = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => esperaReal(f, ms <= 60_000 ? 0 : ms, ...a);

const dir = setupIsolatedData('treidilor-amazon-06-');
for (const k of Object.keys(process.env)) if (/^(PUBLIC_)?(AMAZON|EBAY|ALIEXPRESS|AWIN|CJ|ADMITAD)_/.test(k)) delete process.env[k];
Object.assign(process.env, { AMAZON_CREATORS_ORIGEN: 'entorno', AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.prueba', AMAZON_CREATORS_CREDENTIAL_SECRET: 'secreto-NO-REAL', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.2', AMAZON_ASSOCIATE_TAG: 'tradylor-21', AMAZON_IMAGENES_OCULTAS: 'true', OPENAI_API_KEY: 'no-real' });
const J = (n, x) => fs.writeFileSync(path.join(dir, n), JSON.stringify(x));

const { TAXONOMIA, nodoPorId } = await import('../../src/lib/taxonomia/arbol.ts');
const { terminosPara } = await import('../../src/lib/taxonomia/busquedas.ts');
const { idEnCatalogo } = await import('../../src/lib/categoriasComerciales.ts');
const conTerminos = TAXONOMIA.filter((n) => n.nivel === 2 && terminosPara('amazon', n.id).length);
const raices = [...new Set(conTerminos.map((n) => n.padre))].slice(0, 4);
const subs = raices.flatMap((r) => conTerminos.filter((n) => n.padre === r).slice(0, 2));
J('categories.json', [...raices.map((r) => ({ id: idEnCatalogo(r), name: nodoPorId(r).nombre, slug: r, parentId: null })), ...subs.map((s) => ({ id: idEnCatalogo(s.id), name: s.nombre, slug: s.id, parentId: idEnCatalogo(s.padre) }))]);
const politica = (presupuestoApiDiario) => J('abastecimiento-politica.json', { presupuestoApiDiario, reservaProgramadaApi: 70 });
politica(100);
J('products.json', []);

const { leerItem, RECURSOS } = await import('../../src/lib/networks/amazon/items.ts');
const { leerDescubrimiento } = await import('../../src/lib/networks/amazon/descubrimiento.ts');
const { getConnector } = await import('../../src/lib/networks/index.ts');
const { olvidarTokens } = await import('../../src/lib/networks/amazon/tokens.ts');
const { caracteristicasPendientes, buildSpecsView } = await import('../../src/lib/specsView.ts');
const { recomendadosDe } = await import('../../src/lib/publicacionAmazon.ts');
const { imagenesOficiales } = await import('../../src/lib/networks/amazon/imagenes.ts');
const ruta = await import('../../src/pages/api/admin/catalog/index.ts');
const rutaAlta = await import('../../src/pages/api/admin/catalog/alta-oculta.ts');
const { POST: guardarFicha } = await import('../../src/pages/api/products/add.ts');
const cookie = await adminCookie();

const R = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const asin = (n) => `B0INT${String(n).padStart(5, '0')}`;
const CARACTERISTICA = 'Cancelación activa del ruido ambiental con ocho micrófonos y modo transparencia ajustable';
const crudo = (a, completo) => ({
  asin: a, parentASIN: 'B0PADRE006', detailPageURL: `https://www.amazon.es/Texto/dp/${a}?tag=tradylor-21&linkCode=osi`,
  itemInfo: { title: { displayValue: `Título de Amazon para auriculares ${a} con estuche` }, features: { displayValues: [CARACTERISTICA] }, ...(completo ? {
    byLineInfo: { brand: { displayValue: 'MarcaFic' }, manufacturer: { displayValue: 'Fabricante Fic' } }, externalIds: { eans: { displayValues: ['0000000000017', '0000000000017'] } },
    manufactureInfo: { model: { displayValue: 'MF-1' }, warranty: { displayValue: '3 años' } }, contentInfo: { languages: { displayValues: [{ displayValue: 'Español', type: 'Manual' }] } },
    productInfo: { color: { displayValue: 'Negro' }, unitCount: { displayValue: 1 }, itemDimensions: { height: { displayValue: 10, unit: 'Pulgadas' }, weight: { displayValue: 2, unit: 'Libras' } }, isAdultProduct: { displayValue: false } },
  } : {}) },
  images: { primary: { large: { url: `https://m.media-amazon.com/images/I/${a}.jpg`, width: 500, height: 400 } }, ...(completo ? { variants: [{ large: { url: `https://m.media-amazon.com/images/I/${a}-2.jpg`, width: 500, height: 500 } }, { large: { url: 'http://insegura/x.jpg' } }] } : {}) },
  offersV2: { listings: [{ isBuyBoxWinner: true, condition: { value: 'New' }, price: { money: { amount: 49.9, currency: 'EUR' } }, availability: { type: 'IN_STOCK', message: 'En stock', maxOrderQuantity: 3 }, merchantInfo: { name: 'Vendedor Ficticio', id: 'AFIC' } }] },
});
let serie = 1000;
/** Amazon ficticio: cada búsqueda trae 10 productos distintos. */
function amazon({ responder } = {}) {
  const s = { vistas: [], ajenas: [], responder };
  s.restore = mockFetch(async (u, init) => {
    if (String(u).includes('/auth/o2/token')) return R({ access_token: 't', expires_in: 3600 });
    if (!String(u).includes('creatorsapi.amazon')) { s.ajenas.push(new URL(String(u)).hostname); throw new TypeError('sin red'); }
    const c = JSON.parse(init.body); s.vistas.push(c);
    if (s.responder) return s.responder(c);
    return R(c.itemIds ? { itemsResult: { items: c.itemIds.map((a) => crudo(a, true)) } } : { searchResult: { totalResultCount: 500, items: Array.from({ length: 10 }, () => crudo(asin(serie++), false)) } });
  });
  return s;
}
const abrir = (...v) => { for (const k of Object.keys(process.env)) if (/^AMAZON_CREATORS_(CONSULTA|ALTA|CATALOGO|APROB|DESCUB|IMAGENES|OFERTAS|ACTUAL|PUBLIC|PRESUP|ENLACES|HERED)/.test(k)) delete process.env[k]; for (const k of v) process.env[`AMAZON_CREATORS_${k}`] = 'true'; };
const limpiar = () => { getConnector('amazon').olvidar(); olvidarTokens(); for (const f of fs.readdirSync(dir)) if (/^(amazon-|abastecimiento-(?!politica))/.test(f)) fs.rmSync(path.join(dir, f), { force: true, recursive: true }); };
const leer = () => JSON.parse(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'));
const pedir = async (body) => jsonOf(await ruta.POST({ request: apiRequest('/api/admin/catalog', { cookie, body }) }));
const alta = async (externalIds, x = {}) => jsonOf(await rutaAlta.POST({ request: apiRequest('/api/admin/catalog/alta-oculta', { cookie, body: { network: 'amazon', externalIds, categoryId: idEnCatalogo(raices[0]), subcategoryId: idEnCatalogo(subs[0].id), ...x } }) }));
const editor = async (id, c = cookie) => { const url = `http://x/api/admin/catalog/alta-oculta?id=${id}`; return rutaAlta.GET({ url: new URL(url), request: apiRequest(url, { method: 'GET', cookie: c }) }); };
const sinContenidoEnDisco = () => { for (const f of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, f)).isFile()) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /media-amazon|Título de Amazon|Vendedor Ficticio|49[.,]9|Cancelación activa|MarcaFic/, f); };
const enElFuturo = async (ms, fn) => { const real = Date.now; Date.now = () => real() + ms; try { return await fn(); } finally { Date.now = real; } };
const subDe = (c) => conTerminos.find((n) => terminosPara('amazon', n.id).includes(c.keywords));

test('lectura completa: datos oficiales tal cual, medidas también en métrico, fotos con tamaño y nada inventado', () => {
  const i = leerItem(crudo(asin(1), true)), d = Object.fromEntries(i.datos.map((x) => [x.id, x]));
  assert.deepEqual([d.marca.valor, d.modelo.valor, d.garantia.valor, d.color.valor, d.unidades.valor, d.idiomas.valor], ['MarcaFic', 'MF-1', '3 años', 'Negro', '1', 'Español']);
  assert.equal(d.ean.valor, '0000000000017', 'sin repetir');
  assert.deepEqual([d.alto.valor, d.alto.calculado, d.peso.calculado], ['10 Pulgadas', '25,4 cm', '0,91 kg']);
  assert.equal(d.adultos, undefined); assert.equal(d.upc, undefined, 'lo que Amazon no da no aparece');
  assert.deepEqual(i.fotos, [{ url: `https://m.media-amazon.com/images/I/${asin(1)}.jpg`, ancho: 500, alto: 400 }, { url: `https://m.media-amazon.com/images/I/${asin(1)}-2.jpg`, ancho: 500, alto: 500 }]);
  assert.deepEqual([i.ofertas[0].aviso, i.ofertas[0].pedidoMax], ['En stock', 3]);
  assert.deepEqual(leerItem(crudo(asin(1), false)).datos, []);
  assert.equal(new Set(RECURSOS.completa).size, RECURSOS.completa.length);
  assert.ok(!RECURSOS.completa.some((r) => /review|rating$/i.test(r) && !/contentRating/.test(r)), 'ni reseñas ni estrellas');
});

test('sincronizar Amazon sin texto: explora categorías distintas, cada pulsación avanza y no se guarda ningún producto', async () => {
  limpiar(); abrir('CONSULTA_MANUAL');
  const s = amazon();
  try {
    const r1 = await pedir({ networkId: 'amazon' });
    assert.equal(r1.ok, true); assert.equal(r1.recibidos, 30); assert.equal(s.vistas.length, 3);
    assert.equal(new Set(s.vistas.map((c) => subDe(c).padre)).size, 3, 'una por categoría');
    assert.equal(new Set(s.vistas.map((c) => c.searchIndex)).has(undefined), false, 'cada una en el departamento de su subcategoría');
    assert.match(r1.message, /es una selección, no todo su catálogo/); assert.equal(r1.claves, undefined, 'no reduce la tabla a lo último');
    assert.equal(r1.paginacion.hayMas, true);
    const r2 = await pedir({ networkId: 'amazon', append: true, page: 2 });
    assert.equal(r2.products.filter((p) => p.network === 'amazon').length, 60, 'se suman a lo que ya había');
    await pedir({ networkId: 'amazon' });
    const pedidas = s.vistas.map((c) => `${c.keywords}|${c.itemPage ?? 1}`);
    assert.equal(new Set(pedidas).size, 9, 'ninguna búsqueda repetida');
    const e = leerDescubrimiento(); assert.equal(new Set(Object.keys(e.consultas).map((k) => k.split('|')[2])).size, subs.length, 'antes de repetir subcategoría se recorren todas');
    assert.deepEqual(e.asins, {}); assert.equal(Object.values(e.consultas).reduce((n, c) => n + c.acumulado.consultas, 0), 9);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'amazon-descubrimiento.json'), 'utf8'), /B0INT/);
    sinContenidoEnDisco();
  } finally { s.restore(); }
});

test('«Todas las redes»: Amazon participa con las demás y, si otra falla, lo suyo llega igual y se dice cuál ha fallado', async () => {
  limpiar(); abrir('CONSULTA_MANUAL');
  Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'no-real', ALIEXPRESS_APP_SECRET: 'no-real', ALIEXPRESS_TRACKING_ID: 'no-real' });
  const s = amazon();
  try {
    for (const [cuerpo, llamadas] of [[{}, 3], [{ query: 'auriculares' }, 1], [{ destino: idEnCatalogo(subs[0].id) }, 1]]) {
      limpiar(); s.vistas.length = 0; s.ajenas.length = 0; // sin limpiar, lo ya explorado hace menos de 10 min no se vuelve a pedir
      const r = await pedir(cuerpo), de = (red) => r.estados.find((x) => x.red === red);
      assert.equal(de('amazon').estado, 'ok', JSON.stringify(cuerpo)); assert.equal(s.vistas.length, llamadas); assert.equal(r.recibidos, llamadas * 10);
      assert.ok(s.ajenas.some((h) => /aliexpress/.test(h)), 'también se ha preguntado a AliExpress'); assert.notEqual(de('aliexpress').estado, 'ok'); assert.ok(r.errors.length >= 1);
    }
    sinContenidoEnDisco();
  } finally { s.restore(); for (const k of ['KEY', 'SECRET']) delete process.env[`ALIEXPRESS_APP_${k}`]; delete process.env.ALIEXPRESS_TRACKING_ID; }
});

test('agotados los términos de una categoría sigue por la página 2, nunca por la 1', async () => {
  limpiar(); abrir('CONSULTA_MANUAL');
  const s = amazon(), dos = subs.filter((x) => x.padre === raices[0]), total = dos.reduce((n, x) => n + terminosPara('amazon', x.id).length, 0);
  politica(1000);
  try {
    while (s.vistas.length < total + 2) { const r = await pedir({ networkId: 'amazon', ambito: idEnCatalogo(raices[0]) }); assert.equal(r.ok, true, r.message); }
    assert.ok(s.vistas.every((c) => subDe(c).padre === raices[0]), 'sólo la categoría elegida');
    assert.equal(new Set(s.vistas.map((c) => `${c.keywords}|${c.itemPage ?? 1}`)).size, s.vistas.length);
    assert.ok(s.vistas.some((c) => c.itemPage === 2));
  } finally { politica(100); s.restore(); }
});

test('la exploración que falla o se queda sin cupo no avanza ni finge éxito; cerrada, no llama', async () => {
  limpiar(); abrir('CONSULTA_MANUAL');
  let s = amazon({ responder: () => R({ type: 'ThrottleException', message: 'Too many' }, 429) });
  try {
    const r = await pedir({ networkId: 'amazon' });
    assert.equal(r.ok, false); assert.equal(r.estados[0].estado, 'error'); assert.deepEqual(leerDescubrimiento().consultas, {});
    assert.equal(s.vistas.length, 1, 'tras el primer fallo no insiste');
  } finally { s.restore(); }
  politica(0); s = amazon();
  try { assert.equal((await pedir({ networkId: 'amazon' })).ok, false); assert.equal(s.vistas.length, 0); abrir(); politica(100); assert.equal((await pedir({ networkId: 'amazon' })).estados[0].estado, 'desactivada'); assert.equal(s.vistas.length, 0); } finally { politica(100); s.restore(); }
});

test('«Añadir» varios: fichas ocultas en su categoría y toda su información en una llamada cada 10', async () => {
  limpiar(); J('products.json', []); abrir('CONSULTA_MANUAL', 'ALTA_OCULTA');
  const s = amazon(), ids = Array.from({ length: 12 }, (_, n) => asin(n + 1));
  try {
    await pedir({ networkId: 'amazon', query: ids.join(' ') }); s.vistas.length = 0;
    const r = await alta(ids);
    assert.equal(r.fichas.length, 12); assert.deepEqual(r.completado, { recibidos: 12, pendientes: [] });
    assert.deepEqual(s.vistas.map((c) => c.itemIds.length), [10, 2]); assert.ok(s.vistas[0].resources.includes('itemInfo.externalIds') && s.vistas[0].resources.includes('images.variants.large'));
    assert.ok(leer().every((p) => p.retirado && p.price === 0 && p.description === '' && p.subcategory_id === idEnCatalogo(subs[0].id)));
    assert.equal((await alta([ids[0]])).duplicados.length, 1); assert.equal(s.vistas.length, 2, 'repetir no gasta');
    const e = (await jsonOf(await editor(leer()[0].id))).amazon;
    assert.equal(s.vistas.length, 2, 'el editor reutiliza lo recibido');
    assert.ok(e.oficial.datos.some((d) => d.id === 'marca')); assert.equal(e.oficial.fotos.length, 2); assert.equal(e.oficial.producto.price, 49.9);
    assert.ok(e.requisitos.some((x) => x.id === 'titulo' && !x.cumple)); assert.ok(e.recomendados.some((x) => x.id === 'caracteristicas' && !x.cumple));
    sinContenidoEnDisco();
  } finally { s.restore(); }
});

test('«Añadir» no depende de la información adicional; simulado, no la pide', async () => {
  limpiar(); J('products.json', []); abrir('CONSULTA_MANUAL', 'ALTA_OCULTA');
  const s = amazon();
  try {
    await pedir({ networkId: 'amazon', query: `${asin(1)} ${asin(2)}` }); s.vistas.length = 0;
    assert.equal((await alta([asin(1)], { simular: true })).completado, undefined); assert.equal(s.vistas.length, 0); assert.equal(leer().length, 0);
    s.responder = (c) => R({ itemsResult: { items: c.itemIds.filter((a) => a !== asin(2)).map((a) => crudo(a, true)) } });
    const r = await alta([asin(1), asin(2)]);
    assert.equal(r.success, true); assert.equal(leer().length, 2); assert.deepEqual(r.completado.pendientes, []);
    limpiar(); J('products.json', []); s.responder = undefined; await pedir({ networkId: 'amazon', query: asin(3) });
    s.responder = () => R({ type: 'ThrottleException' }, 429);
    const f = await alta([asin(3)]); assert.equal(f.fichas.length, 1); assert.equal(leer().length, 1, 'añadida aunque Amazon no responda');
  } finally { s.restore(); }
});

test('editor: renueva lo caducado, conserva lo vigente si falla, y sólo para estas fichas y con sesión', async () => {
  limpiar(); J('products.json', []); abrir('CONSULTA_MANUAL', 'ALTA_OCULTA');
  const s = amazon();
  try {
    await pedir({ networkId: 'amazon', query: asin(1) }); await alta([asin(1)]); const id = leer()[0].id; s.vistas.length = 0;
    await enElFuturo(2 * 3_600_000, async () => { assert.equal((await jsonOf(await editor(id))).amazon.oficial.oferta.precio, 49.9); assert.equal(s.vistas.length, 1, 'oferta de más de una hora: se renueva'); });
    s.responder = () => R({ type: 'ThrottleException' }, 429);
    await enElFuturo(4 * 3_600_000, async () => { const f = (await jsonOf(await editor(id))).amazon; assert.ok(f.motivo); assert.ok(f.oficial.datos.length); assert.equal(f.oficial.oferta, undefined, 'sin precio caducado'); });
    await enElFuturo(40 * 3_600_000, async () => { const f = (await jsonOf(await editor(id, await adminCookie()))).amazon; assert.equal(f.oficial, undefined); assert.ok(f.requisitos.length, 'qué falta se sabe sin Amazon'); });
    abrir(); assert.match((await jsonOf(await editor(id))).amazon.motivo, /consulta manual/);
    J('products.json', [{ ...leer()[0], id: 'vieja', retirado: undefined }]); assert.equal((await jsonOf(await editor('vieja'))).amazon, null);
    assert.equal((await editor('vieja', '')).status, 401);
  } finally { s.restore(); }
});

test('guardar: lo de Amazon no se convierte en permanente y no se rellenan valoraciones, precio ni etiqueta', async () => {
  limpiar(); J('products.json', []); abrir('CONSULTA_MANUAL', 'ALTA_OCULTA');
  const s = amazon(), propio = { title: 'Auriculares cerrados para viajar sin ruido', description: 'Unos auriculares pensados para quien pasa horas en el tren. Explicamos para quién compensan y para quién hay opciones más ligeras y cómodas.' };
  const guardar = async (x) => { const p = leer()[0]; return jsonOf(await guardarFicha({ request: apiRequest('/api/products/add', { cookie, body: { action: 'save', product: { id: p.id, affiliateUrl: p.affiliateUrl, merchant: 'Amazon', category: p.category, subcategory: subs[0].nombre, ...propio, ...x } } }) })); };
  try {
    await pedir({ networkId: 'amazon', query: asin(1) }); await alta([asin(1)]); const antes = JSON.stringify(leer());
    for (const x of [{ title: `Título de Amazon para auriculares ${asin(1)} con estuche` }, { pros: [CARACTERISTICA] }, { specs: { Ruido: CARACTERISTICA } }]) { const r = await guardar(x); assert.equal(r.success, false); assert.match(r.message, /repite un texto de Amazon/); }
    assert.equal(JSON.stringify(leer()), antes);
    const foto = `https://m.media-amazon.com/images/I/${asin(1)}.jpg`;
    const r = await guardar({ price: 49.9, originalPrice: 60, rating: 4.7, reviewsCount: 900, shippingInfo: 'Prime', image: foto, gallery: [foto, 'https://treidilor.com/images/propia.jpg'], badge: 'Oferta -20%', brand: 'MarcaPropia' });
    assert.equal(r.success, true, r.message); assert.match(r.message, /no se guardan/);
    const p = leer()[0];
    assert.deepEqual([p.price, p.originalPrice, p.rating, p.reviewsCount, p.shippingInfo, p.badge], [0, undefined, undefined, undefined, undefined, undefined]);
    assert.doesNotMatch(JSON.stringify(p), /media-amazon/); assert.equal(p.title, propio.title); assert.equal(p.brand, 'MarcaPropia'); assert.ok(p.retirado, 'guardar no publica');
    assert.deepEqual((await guardar({})).success, true); assert.deepEqual([leer()[0].rating, leer()[0].reviewsCount, leer()[0].badge], [undefined, undefined, undefined], 'sin 4,8 ni 100 opiniones por defecto');
    assert.deepEqual(s.ajenas, [], 'ni páginas ni IA'); sinContenidoEnDisco();
  } finally { s.restore(); }
});

test('nada de Amazon llega a la IA: ni enriquecer, ni resumir un título, ni reprocesar', async () => {
  const { POST: enriquecer } = await import('../../src/pages/api/admin/add-product.ts'), { POST: resumir } = await import('../../src/pages/api/admin/synthesize-title.ts');
  const { startPipelineJob } = await import('../../src/lib/pipeline/job.ts').then((m) => ({ startPipelineJob: Object.values(m).find((f) => typeof f === 'function' && /Ya hay un reproceso/.test(String(f))) }));
  limpiar(); J('products.json', []); abrir('CONSULTA_MANUAL', 'ALTA_OCULTA');
  const s = amazon(), oficial = `Título de Amazon para auriculares ${asin(1)} con estuche`;
  try {
    await pedir({ networkId: 'amazon', query: asin(1) }); await alta([asin(1)]); const { id } = leer()[0];
    for (const body of [{ id, title: 'Mi título', options: { save: false } }, { title: oficial, options: { save: true } }]) { const r = await jsonOf(await enriquecer({ request: apiRequest('/api/admin/add-product', { cookie, body }) })); assert.equal(r.success, false); assert.match(r.message, /no se envía a la inteligencia artificial/); }
    assert.equal((await jsonOf(await resumir({ request: apiRequest('/api/admin/synthesize-title', { cookie, body: { title: oficial } }) }))).source, 'local');
    assert.equal(startPipelineJob({ ids: [id] }).ok, false);
    assert.deepEqual(s.ajenas, []); assert.equal(leer().length, 1);
  } finally { s.restore(); }
});

test('qué falta según el tipo de producto; las plantillas no cambian lo que enseña la tienda', () => {
  assert.deepEqual(caracteristicasPendientes({ title: 'Aspiradora vertical', specs: { Peso: '2 kg', Autonomía: '40 min' } }).faltan, ['Potencia de succión', 'Capacidad del depósito', 'Filtro', 'Ruido']);
  assert.deepEqual(caracteristicasPendientes({ title: 'Portátil de 14 pulgadas', specs: null }).faltan.slice(0, 3), ['Procesador', 'Memoria RAM', 'Almacenamiento']);
  assert.deepEqual(caracteristicasPendientes({ title: 'Cosa sin familia' }), { family: null, faltan: [] });
  assert.deepEqual(buildSpecsView({ title: 'Aspiradora', specs: { A: '1', Peso: '2' } }).featured.map((x) => x.label), ['A', 'Peso'], 'una aspiradora se ordena como hasta ahora');
  const r = Object.fromEntries(recomendadosDe({ id: 'x', title: 'Aspiradora vertical', brand: 'M', verdict: 'v', pros: ['a'], cons: ['b'], image: '/images/propia.jpg', gallery: [], specs: { Peso: '2 kg' }, alternative_product_ids: ['z'] }).map((x) => [x.id, x.cumple]));
  assert.deepEqual(r, { marca: true, caracteristicas: false, veredicto: true, pros: true, foto: true, alternativas: true });
});

test('fotos de la ficha: principal y vistas por su enlace, sólo con su permiso', async () => {
  limpiar(); J('products.json', []);
  const s = amazon();
  try {
    abrir(); assert.deepEqual(await imagenesOficiales([asin(1)]), {}); assert.equal(s.vistas.length, 0);
    abrir('IMAGENES'); const i = (await imagenesOficiales([asin(1)]))[asin(1)];
    assert.deepEqual(i.otras, [`https://m.media-amazon.com/images/I/${asin(1)}-2.jpg`]); sinContenidoEnDisco();
  } finally { abrir(); s.restore(); }
});

test('panel: el botón se llama «Añadir» para todas las redes y no queda «Preparar»', () => {
  const panel = fs.readFileSync(path.join(import.meta.dirname, '../../src/pages/upayp1b4.astro'), 'utf8');
  assert.doesNotMatch(panel, /'Preparar'|>Preparar<|Ficha oculta preparada|No se ha preparado/);
  assert.match(panel, /if \(!imported && !aliTemporal\(product\)\) \{/, 'un producto parecido no cuenta como ya añadido');
  assert.match(panel, /\$\{yaAnadido \? 'Añadido' : 'Añadir'\}<\/button>/);
});

test('panel: la vista previa enseña la valoración real y permitida, y nada en los demás casos', () => {
  const panel = fs.readFileSync(path.join(import.meta.dirname, '../../src/pages/upayp1b4.astro'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(panel, /<span id="previewStars" class="rating-stars" hidden><\/span>/, 'vacías y ocultas de salida');
  assert.doesNotMatch(panel, /★★/, 'no hay estrellas fijas');
  assert.match(panel, /previewStars\.textContent = textoValoracion\(prodRating\?\.value, editandoDeAmazon, valoracionDeLaFicha\);\n\s+previewStars\.hidden = !previewStars\.textContent;/);
  const texto = new Function(`${panel.match(/function textoValoracion\([\s\S]+?\n    \}/)[0]}; return textoValoracion;`)();
  for (const v of [undefined, null, '', '0', '-1', 'x', '5.1', '50', 'Infinity']) for (const deAmazon of [false, true]) assert.equal(texto(v, deAmazon, null), '', String(v));
  assert.equal(texto('4.7', false, null), '★ 4,7'); assert.equal(texto('3', false, 3), '★ 3'); assert.equal(texto('5', false, null), '★ 5');
  assert.equal(texto('4.7', true, null), '', 'tecleada a mano en una ficha de Amazon: no permitida');
  assert.equal(texto('4.7', true, 4.7), '★ 4,7', 'entregada por el servidor: ser de Amazon no la excluye');
});
