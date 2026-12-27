// Amazon Creators API · finalización: precio y foto de paso, vigilante, publicación con aprobación. SIN RED y con datos ficticios.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, apiRequest, jsonOf, mockFetch, setupIsolatedData } from './_helpers.mjs';

// El cliente respeta 1 petición por segundo; aquí no se habla con Amazon y no hace falta esperar de verdad.
const esperaReal = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => esperaReal(f, ms <= 60_000 ? 0 : ms, ...a);

const dir = setupIsolatedData('treidilor-amazon-finalizacion-');
for (const k of Object.keys(process.env)) if (/^(PUBLIC_)?(AMAZON|EBAY|ALIEXPRESS|AWIN|CJ|ADMITAD)_/.test(k)) delete process.env[k];
Object.assign(process.env, { AMAZON_CREATORS_ORIGEN: 'entorno', AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.prueba', AMAZON_CREATORS_CREDENTIAL_SECRET: 'secreto-NO-REAL', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.2', AMAZON_ASSOCIATE_TAG: 'tradylor-21', AMAZON_IMAGENES_OCULTAS: 'true' });
const SUB = 'motor-movilidad--cascos-y-equipamiento-motorista';
const J = (n, x) => fs.writeFileSync(path.join(dir, n), JSON.stringify(x));
J('categories.json', [{ id: 'motor-movilidad', name: 'Motor y movilidad', slug: 'motor-movilidad', parentId: null }, { id: SUB, name: 'Cascos y equipamiento motorista', slug: 'cascos-y-equipamiento-motorista', parentId: 'motor-movilidad' }]);
J('abastecimiento-politica.json', { presupuestoApiDiario: 100, reservaProgramadaApi: 70 });
const asin = (n) => `B0PUB${String(n).padStart(5, '0')}`;
const ficha = (n, x = {}) => ({ altaOculta: true, id: `amazon-${asin(n).toLowerCase()}`, title: `Casco integral propio número ${n}`, slug: `casco-${n}`, description: 'Texto propio.', price: 10, image: '', category: 'Motor y movilidad', category_id: 'motor-movilidad', subcategory_id: SUB, merchant: 'Amazon', network: 'amazon', currency: 'EUR', affiliateUrl: `https://www.amazon.es/dp/${asin(n)}?tag=tradylor-21&linkCode=osi`, sourceId: asin(n), pros: [], cons: [], ...x });
const poner = (l) => J('products.json', l);
const leer = () => JSON.parse(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'));
poner([ficha(1), ficha(2)]);

const V = await import('../../src/lib/networks/amazon/vigilancia.ts');
const { presentable, ofertasOficiales } = await import('../../src/lib/networks/amazon/ofertas.ts');
const { imagenesOficiales } = await import('../../src/lib/networks/amazon/imagenes.ts');
const { leerItem } = await import('../../src/lib/networks/amazon/items.ts');
const { consumoTienda, presupuestoTienda } = await import('../../src/lib/networks/amazon/cupo.ts');
const { olvidarTokens } = await import('../../src/lib/networks/amazon/tokens.ts');
const { atributosOfertaOficial } = await import('../../src/lib/imagenesAmazon.ts');
const { altaOculta, MOTIVO_ALTA_OCULTA } = await import('../../src/lib/altaOculta.ts');
const P = await import('../../src/lib/publicacionAmazon.ts');
const { getCatalogProducts } = await import('../../src/lib/catalog.ts');
const rutaOfertas = await import('../../src/pages/api/amazon/ofertas.ts');
const { resolverCredencialesAmazon } = await import('../../src/lib/networks/amazon/credenciales.ts');
const rutaPublicar = await import('../../src/pages/api/admin/catalog/publicar-amazon.ts');
const rutaCatalogo = await import('../../src/pages/api/admin/catalog/index.ts');
const cookie = await adminCookie();

const R = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const oferta = (o = {}) => ({ isBuyBoxWinner: true, condition: { value: 'New' }, price: { money: { amount: 49.9, currency: 'EUR' } }, availability: { type: 'IN_STOCK' }, merchantInfo: { name: 'Vendedor Ficticio', id: 'AFIC' }, ...o });
const crudo = (a, x = {}) => ({ asin: a, parentASIN: 'B0PADRE001', detailPageURL: `https://www.amazon.es/Texto-de-Amazon/dp/${a}?tag=tradylor-21&linkCode=osi&th=1&psc=1`, itemInfo: { title: { displayValue: `Título de Amazon para el producto ${a} con visera solar` }, features: { displayValues: ['Carcasa ligera con ventilación superior ajustable y cierre micrométrico de seguridad'] } }, images: { primary: { large: { url: `https://m.media-amazon.com/images/I/${a}.jpg` } } }, offersV2: { listings: [oferta()] }, ...x });
/** Amazon ficticio: `faltan` no se devuelven; `responder` sustituye la respuesta entera. */
function amazon({ faltan = [], cambia = {}, responder } = {}) {
  const vistas = [], s = { vistas, faltan: new Set(faltan), cambia, responder };
  s.restore = mockFetch(async (u, init) => {
    if (String(u).includes('/auth/o2/token')) return R({ access_token: 't', expires_in: 3600 });
    if (!String(u).includes('creatorsapi.amazon')) throw new Error(`red no permitida: ${u}`);
    const c = JSON.parse(init.body); vistas.push(c);
    if (s.responder) return s.responder(c);
    const ids = c.itemIds ?? [asin(1)];
    const items = ids.filter((a) => !s.faltan.has(a)).map((a) => crudo(a, s.cambia[a]));
    return R(c.itemIds ? { itemsResult: { items } } : { searchResult: { totalResultCount: items.length, items } });
  });
  return s;
}
const abrir = (...v) => { for (const k of Object.keys(process.env)) if (/^AMAZON_CREATORS_(CONSULTA|ALTA|CATALOGO|APROB|DESCUB|IMAGENES|OFERTAS|ACTUAL|PUBLIC|PRESUP|ENLACES|HERED)/.test(k)) delete process.env[k]; for (const x of v) { const [k, valor = 'true'] = x.split('='); process.env[`AMAZON_CREATORS_${k}`] = valor; } };
// Un ordenador: en teléfonos y tabletas no se entrega contenido de Amazon.
const ORDENADOR = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0' };
const visita = (ruta, q, headers = ORDENADOR) => { const url = `http://x/?${q}`; return ruta.GET({ url: new URL(url), request: new Request(url, { headers }) }); };
const limpiar = () => { for (const f of fs.readdirSync(dir)) if (/^amazon-(vigilancia|consumo)/.test(f)) fs.rmSync(path.join(dir, f), { force: true }); olvidarTokens(); };
const sinContenidoEnDisco = () => { for (const f of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, f)).isFile()) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /media-amazon|Título de Amazon|Vendedor Ficticio|49[.,]9|Carcasa ligera/, f); };
const dia = (n) => new Date(Date.parse('2027-01-10T04:00:00Z') + n * 86_400_000);
const pasar = (n, o = {}) => V.pasadaAmazon({ reloj: () => dia(n), ...o });

/* ───────────── Precio y disponibilidad de paso ───────────── */

test('ofertas: cerradas por defecto; las abre su propio permiso y ningún otro, tampoco la aprobación escrita', async () => {
  const s = amazon();
  try {
    for (const v of [[], ['APROBACION_ESCRITA'], ['IMAGENES', 'CONSULTA_MANUAL']]) {
      abrir(...v);
      assert.equal((await visita(rutaOfertas, `asins=${asin(1)}`)).status, 404, v.join());
      assert.deepEqual(atributosOfertaOficial(ficha(1)), {});
    }
    assert.equal(s.vistas.length, 0);
  } finally { s.restore(); }
});

test('una sola llamada sirve la foto y el precio de la misma ficha, y nada queda en disco', async () => {
  abrir('OFERTAS', 'IMAGENES'); limpiar();
  const s = amazon();
  try {
    const [f, o] = await Promise.all([imagenesOficiales([asin(1)]), visita(rutaOfertas, `asins=${asin(1)},B0AJENO001`).then((r) => r.json())]);
    assert.equal(s.vistas.length, 1);
    assert.match(f[asin(1)].url, /media-amazon/);
    assert.match(f[asin(1)].enlace, /^https:\/\/www\.amazon\.es\/.*tag=tradylor-21&linkCode=/); assert.equal(o.ofertas[asin(1)].enlace, f[asin(1)].enlace);
    const x = o.ofertas[asin(1)];
    assert.deepEqual([x.precio, x.moneda, x.condicion, x.disponibilidad, x.vendedor], [49.9, 'EUR', undefined, 'En stock en Amazon', 'Vendedor Ficticio']);
    assert.equal(Date.parse(x.caducaEn) - Date.parse(x.consultadoEn), 3_600_000);
    assert.equal(o.ofertas.B0AJENO001, undefined);
    assert.deepEqual(atributosOfertaOficial(ficha(1)), { 'data-oferta-oficial': asin(1) });
    sinContenidoEnDisco();
    assert.equal(consumoTienda().ultimas24h, 2, 'token y catálogo, en el cupo de la tienda');
    abrir('IMAGENES');
    assert.deepEqual(await ofertasOficiales([asin(1)]), {}, 'cerrar el permiso borra lo recibido');
  } finally { s.restore(); }
});

test('consultas automáticas: se identifican como agente; las de una persona, no', async () => {
  const { getItems } = await import('../../src/lib/networks/amazon/cliente.ts'); const vistos = [];
  const fetchImpl = async (u, o) => { if (String(u).includes('token')) return R({ access_token: 't', expires_in: 3600 }); vistos.push(o.headers['User-Agent'] ?? null); return R({ itemsResult: { items: [] } }); };
  const { credenciales } = resolverCredencialesAmazon();
  for (const agente of [undefined, 'TreidilorVigilante']) await getItems([asin(1)], { credenciales, fetchImpl, agente });
  assert.deepEqual(vistos, [null, 'Treidilor/1.0 Agent/TreidilorVigilante']);
});

test('pasada una hora el precio no se enseña hasta volver a preguntar', async (t) => {
  abrir('OFERTAS'); limpiar();
  const s = amazon();
  try {
    await ofertasOficiales([asin(1)]); assert.equal(s.vistas.length, 1);
    await ofertasOficiales([asin(1)]); assert.equal(s.vistas.length, 1, 'vigente: no se repite');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3_600_001 });
    s.responder = () => R({ message: 'x' }, 500);
    s.responder = () => R({ message: 'limite' }, 429);
    assert.deepEqual(await ofertasOficiales([asin(1)]), {}, 'caducado y sin respuesta: «Ver precio en Amazon»');
    const n = s.vistas.length; await ofertasOficiales([asin(1)]); assert.equal(s.vistas.length, n, 'tras un fallo no se insiste');
  } finally { s.restore(); }
});

test('qué se puede enseñar de una oferta: nunca un descuento, ni un importe que no paga cualquiera', () => {
  const de = (...l) => presentable(leerItem(crudo('B0SIM00001', { offersV2: { listings: l } })));
  assert.equal(de(), null);
  assert.equal(de(oferta({ isBuyBoxWinner: false })), null, 'sin destacada');
  assert.equal(de(oferta({ dealDetails: { accessType: 'PRIME_EXCLUSIVE' } })).precio, undefined);
  assert.equal(de(oferta({ violatesMAP: true })).precio, undefined);
  assert.equal(de(oferta({ condition: undefined })).precio, undefined, 'sin saber si es nuevo');
  assert.equal(de(oferta({ price: { money: { amount: 5, currency: 'USD' } } })).precio, undefined);
  assert.deepEqual(de(oferta({ availability: { type: 'OUT_OF_STOCK' } })), { disponibilidad: 'Agotado en Amazon', vendedor: 'Vendedor Ficticio', vendedorId: 'AFIC' });
  assert.equal(de(oferta({ condition: { value: 'Used' } })).condicion, 'Usado');
  assert.doesNotMatch(JSON.stringify(de(oferta({ price: { money: { amount: 40, currency: 'EUR' }, savingBasis: { money: { amount: 90 } } } }))), /90|ahorr|descuento/i);
});

test('presupuesto de la tienda: configurable, separado del manual y sin salir cuando se agota', async () => {
  limpiar(); abrir('OFERTAS', 'PRESUPUESTO_DIARIO=1');
  assert.equal(presupuestoTienda(), 1);
  assert.deepEqual([presupuestoTienda({}), presupuestoTienda({ AMAZON_CREATORS_PRESUPUESTO_DIARIO: '0' }), presupuestoTienda({ AMAZON_CREATORS_PRESUPUESTO_DIARIO: '-5' })], [100, 0, 0]);
  const s = amazon();
  try { assert.deepEqual(await ofertasOficiales([asin(2)]), {}); assert.equal(s.vistas.length, 0, 'sólo cabía el token'); } finally { s.restore(); }
});

/* ───────────── Vigilante ───────────── */

const VIGILAR = ['ACTUALIZACION'];

test('vigilante: cerrado por defecto, sin temporizador y sin llamadas', async () => {
  const s = amazon();
  try {
    for (const v of [[], ['APROBACION_ESCRITA', 'CATALOGO']]) { abrir(...v); assert.match((await pasar(0)).motivo, /permiso_cerrado/); }
    V.startAmazonScheduler(); assert.equal(V.programadorAmazonIniciado(), false);
    assert.equal(s.vistas.length, 0); assert.equal(V.proveedorAmazon(), null); assert.deepEqual(V.filasAmazon(), []);
  } finally { s.restore(); }
});

test('agrupa de 10 en 10, no repite hasta que toca y sólo guarda identificadores y fechas', async () => {
  abrir(...VIGILAR); limpiar(); poner(Array.from({ length: 25 }, (_, i) => ficha(i + 1)));
  const antes = fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), s = amazon();
  try {
    const r = await pasar(0);
    assert.deepEqual([r.motivo, r.consultadas, r.correctas, s.vistas.length], ['completa', 25, 25, 3]);
    assert.ok(s.vistas.every((v) => v.itemIds.length <= 10));
    assert.ok(!s.vistas[0].resources.some((x) => /offers|images/.test(x)), 'con los demás permisos cerrados no pide ni precios ni fotos');
    assert.equal((await pasar(0.5)).motivo, 'nada_pendiente');
    assert.equal(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), antes);
    assert.equal(V.leerVigilanciaAmazon().items[ficha(1).id].padre, 'B0PADRE001');
    sinContenidoEnDisco();
  } finally { s.restore(); }
});

test('un producto desaparecido: dos días confirmados antes de ocultarlo; si vuelve, se repone solo', async () => {
  abrir(...VIGILAR); limpiar(); poner(Array.from({ length: 12 }, (_, i) => ficha(i + 1)));
  const s = amazon({ faltan: [asin(3)] }), id = ficha(3).id, de = () => leer().find((p) => p.id === id);
  try {
    await pasar(0); assert.equal(V.leerVigilanciaAmazon().items[id].incidencia.tipo, 'ausente_confirmada'); assert.equal(de().retirado, undefined);
    assert.equal(V.filasAmazon()[0].red, 'amazon');
    const r = await pasar(1); assert.equal(r.retiradas, 1); assert.deepEqual([de().retirado.motivo, de().retirado.por], ['ausencia_confirmada', V.POR]);
    s.faltan.clear();
    const v = await pasar(4); assert.equal(v.repuestas, 1); assert.equal(de().retirado, undefined);
    assert.equal(V.leerVigilanciaAmazon().items[id].incidencia, null);
    assert.equal(V.leerVigilanciaAmazon().items[id].cerradas.at(-1).resultado, 'recuperado');
  } finally { s.restore(); }
});

test('protección masiva: si falta la mayoría no se da ninguno por desaparecido', async () => {
  abrir(...VIGILAR); limpiar(); poner(Array.from({ length: 10 }, (_, i) => ficha(i + 1)));
  const s = amazon({ faltan: Array.from({ length: 8 }, (_, i) => asin(i + 1)) });
  try {
    for (const d of [0, 1, 2]) { const r = await pasar(d); assert.match(r.motivo, /fallo_general/); assert.equal(r.retiradas, 0); }
    assert.ok(leer().every((p) => !p.retirado));
    assert.ok(Object.values(V.leerVigilanciaAmazon().items).every((i) => !i.incidencia));
  } finally { s.restore(); }
});

test('429 y pérdida de elegibilidad: se para, no se toca ninguna ficha y se reanuda sola', async () => {
  abrir(...VIGILAR); limpiar(); poner(Array.from({ length: 30 }, (_, i) => ficha(i + 1)));
  const antes = fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), s = amazon({ responder: () => R({ message: 'x' }, 429) });
  try {
    const r = await pasar(0); assert.match(r.motivo, /detenida: limite/); assert.equal(s.vistas.length, 1, 'no sigue con los otros lotes');
    assert.match((await pasar(0.001)).motivo, /en_pausa/); assert.equal(s.vistas.length, 1);
    olvidarTokens(); s.responder = () => R({ type: 'AccessDeniedException', reason: 'AssociateNotEligible', message: 'x' }, 403);
    const n = await pasar(0.5), c = V.leerVigilanciaAmazon().corte;
    assert.match(n.motivo, /detenida/); assert.equal(c.tipo, 'autenticacion'); assert.ok(Date.parse(c.hasta) - Date.parse(c.en) >= 3_600_000);
    assert.equal(V.proveedorAmazon().ultimoError.tipo, 'autenticacion');
    olvidarTokens(); s.responder = undefined;
    const ok = await pasar(3); assert.equal(ok.correctas, 30); assert.equal(V.leerVigilanciaAmazon().corte, null);
    assert.equal(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), antes);
  } finally { s.restore(); }
});

test('dos pasadas a la vez no se pisan; sin presupuesto se detiene; las ocultas no se vigilan', async () => {
  abrir(...VIGILAR); limpiar(); poner([ficha(1), ficha(2, { retirado: { motivo: MOTIVO_ALTA_OCULTA, en: 'x' } })]);
  const s = amazon();
  try {
    const [a, b] = await Promise.all([pasar(0), pasar(0)]);
    assert.deepEqual([a.ejecutada, b.ejecutada, b.motivo], [true, false, 'ya_hay_una_en_curso']);
    assert.deepEqual(s.vistas.flatMap((v) => v.itemIds), [asin(1)]);
    limpiar(); abrir(...VIGILAR, 'PRESUPUESTO_DIARIO=0'); assert.equal((await pasar(5)).motivo, 'sin_presupuesto');
  } finally { s.restore(); }
});

test('ofertas incompletas y cambio de grupo de variantes: se cuentan o se avisan, sin tocar la ficha', async () => {
  abrir(...VIGILAR, 'OFERTAS'); limpiar(); poner(Array.from({ length: 6 }, (_, i) => ficha(i + 1)));
  const s = amazon({ cambia: { [asin(1)]: { offersV2: { listings: [] } }, [asin(2)]: { offersV2: { listings: [oferta({ isBuyBoxWinner: false })] } }, [asin(4)]: { offersV2: { listings: [oferta({ availability: { type: 'OUT_OF_STOCK' } })] } } } });
  try {
    const r = await pasar(0); assert.deepEqual(r.ofertas, { sinOferta: 1, sinDestacada: 1, agotadas: 1 }); assert.equal(r.retiradas, 0);
    s.cambia[asin(5)] = { parentASIN: 'B0PADRE002' };
    await pasar(1); assert.equal(V.leerVigilanciaAmazon().items[ficha(5).id].incidencia.tipo, 'variante_distinta');
    await pasar(2); assert.ok(V.leerVigilanciaAmazon().items[ficha(5).id].incidencia, 'el aviso se ve una semana');
    await pasar(12); assert.equal(V.leerVigilanciaAmazon().items[ficha(5).id].incidencia, null);
    assert.ok(leer().every((p) => !p.retirado)); sinContenidoEnDisco();
  } finally { s.restore(); }
});

test('capacidad: llamadas por día y fichas que caben, según el tope propio', () => {
  assert.deepEqual([V.planDeVigilancia(35, 100, 24).llamadasDia, V.planDeVigilancia(35, 100, 24).suficiente], [4, true]);
  assert.deepEqual([V.planDeVigilancia(10_000, 100, 24).suficiente, V.planDeVigilancia(10_000, 1_100, 24).suficiente], [false, true]);
  assert.equal(V.planDeVigilancia(1, 100, 24).capacidadMaxima, 900);
  assert.deepEqual([V.porPaso(35, 24), V.porPaso(10_000, 24)], [10, 140]);
});

/* ───────────── Migración simulada ───────────── */

test('migración: aparta sólo lo que es de Amazon, no cambia el enlace y se deshace sin dejar rastro', async () => {
  const { analizar, apartar, reponer } = await import('../../src/lib/networks/amazon/migracion.ts');
  const vieja = { ...ficha(1), affiliateUrl: `https://www.amazon.es/dp/${asin(1)}?language=es`, price: 759.99, originalPrice: 799, rating: 4.4, specs: { a: 'b' }, image: 'https://m.media-amazon.com/images/I/a.jpg', gallery: ['https://m.media-amazon.com/images/I/a.jpg', '/images/products/propia.webp'], extra: { importMeta: { x: 1 }, observations: [1], nota: 'propia' }, verdict: 'Mi opinión.' };
  const copia = JSON.stringify(vieja), c = apartar(vieja), cat = JSON.parse(fs.readFileSync(path.join(dir, 'categories.json'), 'utf8'));
  assert.equal(JSON.stringify(vieja), copia, 'no modifica la original');
  assert.doesNotMatch(JSON.stringify(c.ficha), /759|799|media-amazon|observations/);
  assert.deepEqual([c.ficha.verdict, c.ficha.affiliateUrl, c.ficha.gallery, c.ficha.extra], ['Mi opinión.', vieja.affiliateUrl, ['/images/products/propia.webp'], { importMeta: { x: 1 }, nota: 'propia' }]);
  assert.equal(JSON.stringify(reponer(c.ficha, c)), copia, 'idéntica al reponer');
  const f = analizar(vieja, [vieja, ficha(2), { ...ficha(1), id: 'otra' }], cat);
  assert.deepEqual([f.procedencia, f.enlace.valido, f.enlace.atribucionDeLaApi, f.categoria, f.duplicadas], ['importacion_json', true, false, 'completa', ['otra']]);
  assert.equal(analizar({ ...vieja, category: 'Fotografía y Vídeo' }, [], cat).categoria, 'nombre_antiguo');
});

test('ilustración: manda la subcategoría cuando el nombre de categoría es de la clasificación anterior', async () => {
  const { vistaPublica } = await import('../../src/lib/amazonVistaPublica.ts');
  const de = (x) => vistaPublica(ficha(1, { image: 'https://m.media-amazon.com/a.jpg', ...x })).image;
  assert.match(de({ category: 'Fotografía y Vídeo', subcategory_id: 'electronica-y-tecnologia--portatiles-y-sobremesa' }), /informatica/);
  assert.match(de({ category: 'Gaming', subcategory_id: 'x--y' }), /gaming/);
  // Creada oculta desde la API: sin foto guardada. Nunca un hueco roto, aunque las imágenes antiguas se muestren.
  const antes = process.env.AMAZON_IMAGENES_OCULTAS;
  for (const v of ['true', 'false']) { process.env.AMAZON_IMAGENES_OCULTAS = v; assert.match(de({ image: '', category: 'Motor y movilidad', subcategory_id: 'x--y' }), /^\/ilustraciones\/producto-general\.svg$/); }
  if (antes === undefined) delete process.env.AMAZON_IMAGENES_OCULTAS; else process.env.AMAZON_IMAGENES_OCULTAS = antes;
});

/* ───────────── Publicación ───────────── */

const pedir = async (body) => jsonOf(await rutaPublicar.POST({ request: apiRequest('/api/admin/catalog/publicar-amazon', { cookie, body }) }));
const PROPIO = { title: 'Casco integral para ciudad y carretera', description: 'Un casco pensado para quien usa la moto a diario. Lo comparamos por peso, visibilidad y comodidad en trayectos cortos, y explicamos para quién compensa y para quién no.' };

test('publicar: comprueba, exige confirmación y permiso, es reversible y no escribe nada de Amazon', async () => {
  limpiar(); poner([]); abrir('CONSULTA_MANUAL', 'ALTA_OCULTA');
  const s = amazon();
  try {
    await rutaCatalogo.POST({ request: apiRequest('/api/admin/catalog', { cookie, body: { networkId: 'amazon', query: asin(1) } }) });
    const alta = altaOculta({ network: 'amazon', externalIds: [asin(1)], categoryId: 'motor-movilidad', subcategoryId: SUB });
    assert.equal(alta.fichas.length, 1); const id = alta.fichas[0].id;
    let r = await pedir({ id, accion: 'revisar' });
    assert.deepEqual(r.revision.requisitos.filter((x) => !x.cumple).map((x) => x.id), ['titulo', 'descripcion']);
    const editar = (x) => poner(leer().map((p) => ({ ...p, ...x })));
    editar({ ...PROPIO, description: `${PROPIO.description} Carcasa ligera con ventilación superior ajustable y cierre micrométrico de seguridad.` });
    r = await pedir({ id, accion: 'revisar' }); assert.deepEqual(r.revision.requisitos.filter((x) => !x.cumple).map((x) => x.id), ['sin_copia']);
    editar({ ...PROPIO, pros: ['Oferta a 49,90 €'] });
    r = await pedir({ id, accion: 'revisar' }); assert.deepEqual(r.revision.requisitos.filter((x) => !x.cumple).map((x) => x.id), ['sin_datos']);
    editar({ ...PROPIO, pros: [], image: 'https://m.media-amazon.com/images/I/x.jpg' });
    r = await pedir({ id, accion: 'revisar' }); assert.deepEqual(r.revision.requisitos.filter((x) => !x.cumple).map((x) => x.id), ['imagen']);
    editar({ image: '' });
    const antes = fs.readFileSync(path.join(dir, 'products.json'), 'utf8');
    assert.match((await pedir({ id, accion: 'publicar' })).mensaje, /Confirma/);
    assert.match((await pedir({ id, accion: 'publicar', confirmado: true })).mensaje, /SIMULACIÓN/);
    abrir('APROBACION_ESCRITA'); assert.match((await pedir({ id, accion: 'publicar', confirmado: true })).mensaje, /la publicación está desactivada/);
    assert.equal(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), antes);
    assert.equal(getCatalogProducts().some((p) => p.id === id), false);
    abrir('PUBLICACION');
    assert.equal((await pedir({ id, accion: 'publicar', confirmado: true })).publicada, true);
    const v = getCatalogProducts().find((p) => p.id === id);
    assert.equal(v.precioOculto, true); assert.equal(v.title, PROPIO.title);
    assert.equal(leer()[0].affiliateUrl, 'https://www.amazon.es/dp/B0PUB00001?tag=tradylor-21', 'enlace propio y permanente: el de la API caduca y no se guarda');
    sinContenidoEnDisco();
    assert.equal((await pedir({ id, accion: 'ocultar' })).success, true);
    assert.deepEqual({ ...leer()[0], retirado: { ...leer()[0].retirado, en: 'x' } }, { ...JSON.parse(antes)[0], retirado: { ...JSON.parse(antes)[0].retirado, en: 'x' } }, 'vuelve a quedar como estaba');
  } finally { s.restore(); abrir(); }
});

test('editar una ficha nacida del alta oculta: ni descarga su página de Amazon, ni IA, ni foto de relleno', async () => {
  const { POST: guardarFicha } = await import('../../src/pages/api/products/add.ts');
  const oculta = ficha(1, { image: '', gallery: [], retirado: { motivo: 'alta_oculta_pendiente_de_revision', en: 'x' } }), real = globalThis.fetch;
  for (const inicial of [oculta, { ...oculta, retirado: undefined, altaOculta: true }]) {
    limpiar(); poner([JSON.parse(JSON.stringify(inicial))]); const fuera = [];
    globalThis.fetch = async (u) => { fuera.push(new URL(String(u?.url ?? u)).hostname); throw new TypeError('sin red'); };
    try {
      const r = await guardarFicha({ request: apiRequest('/api/products/add', { cookie, body: { id: oculta.id, affiliateUrl: oculta.affiliateUrl, asin: asin(1), price: 0, currency: 'EUR', image: '', merchant: 'Amazon', network: 'amazon', category: 'Motor y movilidad', ...PROPIO } }) });
      const cuerpo = await r.clone().json(); assert.equal(cuerpo.success, true, JSON.stringify(cuerpo).slice(0, 300));
    } finally { globalThis.fetch = real; }
    const p = leer()[0];
    assert.deepEqual(fuera, []); assert.equal(p.title, PROPIO.title); assert.equal(p.image, ''); assert.deepEqual(p.gallery, []);
    assert.equal(Boolean(p.retirado), Boolean(inicial.retirado)); assert.equal(p.altaOculta, inicial.altaOculta);
  }
});

test('publicar: ni sin sesión, ni desde otro sitio, ni fichas que no vienen del alta oculta', async () => {
  poner([ficha(1, { altaOculta: undefined }), ficha(2, { altaOculta: undefined, retirado: { motivo: 'ausencia_confirmada', en: 'x' } })]); abrir('PUBLICACION');
  assert.equal((await rutaPublicar.POST({ request: apiRequest('/x', { body: { id: ficha(1).id, accion: 'publicar', confirmado: true } }) })).status, 401);
  const ajena = new Request('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://otro.example', 'Sec-Fetch-Site': 'cross-site' }, body: '{}' });
  assert.equal((await rutaPublicar.POST({ request: ajena })).status, 403);
  for (const n of [1, 2]) assert.equal((await pedir({ id: ficha(n).id, accion: 'publicar', confirmado: true })).success, false);
  assert.ok(leer()[1].retirado);
  for (const [e, re] of [['https://www.amazon.es/dp/B0PUB00001?tag=otro-21&linkCode=osi', /etiqueta/], ['https://www.amazon.es/dp/B0PUB00001', /etiqueta/], ['https://amzn.to/x', /www\.amazon\.es/], ['https://www.amazon.es/dp/B0PUB00002?tag=tradylor-21&linkCode=osi', /ASIN/]]) assert.match(P.revisarEnlace(e, asin(1)), re);
  abrir();
});
