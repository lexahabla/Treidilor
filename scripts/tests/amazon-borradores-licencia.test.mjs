// El ciclo comercial no llama a la Creators API con el descubrimiento cerrado, y abierto sólo guarda ASIN: nunca su contenido
// (Licencia §2(e) y §2(h)). Cliente real de Amazon con la red simulada: se cuentan los tokens y las búsquedas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-amazon-borradores-');
process.env.CATALOG_DISCOVERY_ENABLED = 'true';
for (const k of Object.keys(process.env)) if (/^AMAZON_/.test(k)) delete process.env[k];
Object.assign(process.env, { AMAZON_CREATORS_ORIGEN: 'entorno', AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.prueba', AMAZON_CREATORS_CREDENTIAL_SECRET: 'secreto-NO-REAL', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.2', AMAZON_ASSOCIATE_TAG: 'tradylor-21' });
const M = await import('../../src/lib/comercio/motor.ts');
const F = await import('../../src/lib/comercio/fuentes.ts');
const E = await import('../../src/lib/abastecimiento/estado.ts');
const { comprobarConexion } = await import('../../src/lib/networks/amazon/comprobacion.ts');
const { olvidarTokens } = await import('../../src/lib/networks/amazon/tokens.ts');
const { AmazonConnector } = await import('../../src/lib/networks/connectors/amazon.ts');
const { nodoPorId, RAICES_APROBADAS } = await import('../../src/lib/taxonomia/arbol.ts');
const { idEnCatalogo } = await import('../../src/lib/categoriasComerciales.ts');
const { PLAN_BUSQUEDAS, terminosPara } = await import('../../src/lib/taxonomia/busquedas.ts');
const D = await import('../../src/lib/networks/amazon/descubrimiento.ts');
const AHORA = new Date('2026-12-27T04:07:00Z');
const SUB = 'electronica-tecnologia--audio-y-sonido', TERMINOS = terminosPara('amazon', SUB);

const ali = (n, fecha) => ({
  network: 'aliexpress', externalId: String(1005002000000000 + n), affiliateUrl: `https://s.click.aliexpress.com/e/_k${n}`, directUrl: `https://es.aliexpress.com/item/${1005002000000000 + n}.html`,
  title: `Auriculares bluetooth deportivos modelo Z${n}`, description: 'Auriculares', price: 20 + (n % 50), originalPrice: 90, currency: 'EUR', inStock: true, availability: 'in_stock',
  mainImage: `https://ae01.alicdn.com/kf/${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`, merchantId: `t${n}`, category: 'Audio', rating: 4.6, reviewCount: 30, syncedAt: fecha, firstSeenAt: fecha,
});
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const item = (asin) => ({ asin, detailPageURL: `https://www.amazon.es/dp/${asin}?tag=tradylor-21`, itemInfo: { title: { displayValue: `Auriculares inalámbricos CONTENIDO-AMAZON ${asin}` } }, images: { primary: { large: { url: `https://m.media-amazon.com/images/I/${asin}.jpg` } } }, offersV2: { listings: [{ isBuyBoxWinner: true, price: { money: { amount: 59.49, currency: 'EUR' } }, availability: { type: 'IN_STOCK' } }] } });
/** Red simulada. Cuenta lo que llega a Amazon; `rechazo` imita a una cuenta sin las ventas exigidas. */
function red({ rechazo = false } = {}) {
  const n = { token: 0, api: 0, cuerpos: [] };
  const fetchImpl = async (u, o) => {
    if (String(u).includes('/auth/o2/token')) { n.token += 1; return J({ access_token: 't', expires_in: 3600 }); }
    if (!String(u).includes('creatorsapi.amazon')) return new Response('{}', { status: 404 });
    n.api += 1;
    if (rechazo) return J({ type: 'AccessDeniedException', reason: 'AssociateNotEligible' }, 403);
    const c = JSON.parse(o.body); n.cuerpos.push(c); const items = c.itemIds ? c.itemIds.map(item) : Array.from({ length: 10 }, (_, i) => item(`B0PRUEBA${String(i).padStart(2, '0')}`));
    return J(c.itemIds ? { itemsResult: { items } } : { searchResult: { totalResultCount: 300, items } });
  };
  return { n, fetchImpl };
}
const PERMISOS = ['CONSULTA_MANUAL', 'ALTA_OCULTA', 'CATALOGO', 'APROBACION_ESCRITA', 'DESCUBRIMIENTO', 'ACTUALIZACION', 'PUBLICACION'];
const abrir = (...v) => { for (const k of PERMISOS) delete process.env[`AMAZON_CREATORS_${k}`]; for (const k of v) process.env[`AMAZON_CREATORS_${k}`] = 'true'; olvidarTokens(); };
test.afterEach(() => abrir());
const OBSERVADA = { estado: 'OPERATIVA', incidencia: '10 producto(s).', en: '2026-12-26T04:14:00.000Z' };

async function ciclo({ cuantos = 100, fecha = '2026-12-26T03:00:00Z', rechazo, observada = OBSERVADA, subs = true } = {}) {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(dir, 'products.json'), '[]');
  fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: fecha, products: Array.from({ length: cuantos }, (_, i) => ali(i + 1, fecha)) }));
  // Las categorías de la tienda y una subcategoría que además tiene búsquedas preparadas.
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify([...RAICES_APROBADAS, ...(subs ? [SUB] : [])].map((id) => ({ id: idEnCatalogo(id), name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: id === SUB ? idEnCatalogo(nodoPorId(id).padre) : null }))));
  fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto' } }));
  F.guardarFuentes({ observaciones: observada ? { amazon: observada } : {}, descubiertas: {} });
  const r = red({ rechazo });
  const { ejecucion: ej } = await M.ejecutarCiclo({ ahora: AHORA, filas: async () => [], pausaMs: 0, buscar: async () => ({ ok: true, results: [] }), fetchImpl: r.fetchImpl, detalleAliExpress: async () => new Map() });
  const con = fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile() && fs.readFileSync(path.join(dir, f), 'utf8').includes('CONTENIDO-AMAZON'));
  const items = Object.values(M.leerBorradores());
  return { ...r.n, estado: ej.estado, mensaje: ej.amazon, errores: ej.errores, otros: items.filter((b) => b.red !== 'amazon').length, amazon: items.filter((b) => b.red === 'amazon').length, archivosConContenido: con, consumo: E.consumoApiDelDia(E.leerEstado().estado, '2026-12-27'), observada: F.leerFuentes().observaciones.amazon, fuentes: F.listaDeFuentes().fuentes };
}

const CERRADO = [
  ['ningún permiso', []], ['sólo el de descubrimiento, sin la aprobación', ['DESCUBRIMIENTO']], ['catálogo y aprobación, sin descubrimiento', ['CATALOGO', 'APROBACION_ESCRITA']],
  ['consulta manual y alta oculta', ['CONSULTA_MANUAL', 'ALTA_OCULTA']], ['descubrimiento sin la aprobación escrita', ['DESCUBRIMIENTO', 'CATALOGO']],
];
for (const [nombre, permisos] of CERRADO) test(`descubrimiento cerrado (${nombre}): ni token ni búsqueda, y no figura como fallo`, async () => {
  abrir(...permisos);
  const r = await ciclo();
  assert.deepEqual([r.token, r.api], [0, 0]);
  assert.match(r.mensaje, /^Función desactivada/);
  assert.deepEqual(r.errores.filter((e) => /amazon/i.test(e)), []);
  assert.deepEqual(r.observada, OBSERVADA, 'la última comprobación real no se toca');
  const f = r.fuentes.find((x) => x.id === 'amazon');
  assert.equal(f.estado, 'DESACTIVADA'); assert.match(f.incidencia, /La conexión no cambia/); assert.equal(f.autenticacion, 'credenciales presentes'); assert.equal(f.comprobadaEn, OBSERVADA.en);
  assert.equal(r.amazon, 0); assert.deepEqual(r.archivosConContenido, []);
  assert.ok(r.otros > 0, 'las demás redes siguen generando borradores');
});

test('descubrimiento cerrado: mismo resultado para las demás redes y una llamada menos de cuota que abierto', async () => {
  abrir(); const cerrado = await ciclo();
  abrir('DESCUBRIMIENTO', 'CATALOGO', 'APROBACION_ESCRITA'); const abierto = await ciclo();
  assert.equal(abierto.consumo.llamadas - cerrado.consumo.llamadas, 1);
  assert.equal(abierto.otros, cerrado.otros); assert.equal(abierto.estado, cerrado.estado); assert.deepEqual(abierto.errores, cerrado.errores);
  const sinAmazon = (l) => l.filter((x) => x.id !== 'amazon'); assert.deepEqual(sinAmazon(cerrado.fuentes), sinAmazon(abierto.fuentes));
});

test('descubrimiento abierto (con su aprobación, sin sincronización general): busca lo preparado, guarda sólo ASIN y la fuente queda operativa', async () => {
  abrir('DESCUBRIMIENTO', 'APROBACION_ESCRITA');
  const r = await ciclo();
  assert.deepEqual([r.token, r.api], [1, 1]); assert.equal(r.mensaje, '1 búsqueda(s), 10 ASIN nuevo(s) para revisar.');
  assert.ok(TERMINOS.includes(r.cuerpos[0].keywords), 'un término preparado de la subcategoría, no una búsqueda fija');
  assert.equal(r.amazon, 0, 'sin borradores de Amazon'); assert.deepEqual(r.archivosConContenido, [], 'ni título, ni precio, ni foto en disco');
  const guardado = fs.readFileSync(path.join(dir, D.ARCHIVO), 'utf8'); assert.doesNotMatch(guardado, /media-amazon|59[.,]49|https?:/);
  assert.deepEqual(Object.keys(Object.values(JSON.parse(guardado).asins)[0]), ['sub', 'en']);
  assert.equal(D.propuestosPara(SUB).length, 10);
  assert.equal(r.fuentes.find((x) => x.id === 'amazon').estado, 'OPERATIVA');
});

test('descubrimiento: rota, respeta el presupuesto y un fallo no avanza la rotación', async () => {
  abrir('DESCUBRIMIENTO', 'APROBACION_ESCRITA'); await ciclo(); // deja la primera búsqueda hecha
  const r = red(); const manana = new Date(AHORA.getTime() + 8 * 86_400_000); // cada término descansa 7 días
  assert.equal((await D.rondaAmazon({ ahora: manana, fetchImpl: r.fetchImpl, gastar: () => false })).consultas, 0); assert.equal(r.n.api, 0, 'sin presupuesto no se pregunta');
  const caida = async (u, o) => (String(u).includes('/auth/o2/token') ? r.fetchImpl(u, o) : J({}, 503));
  const antes = JSON.stringify(D.leerDescubrimiento().consultas); assert.equal((await D.rondaAmazon({ ahora: manana, fetchImpl: caida })).estado, 'error'); assert.equal(JSON.stringify(D.leerDescubrimiento().consultas), antes);
  await D.rondaAmazon({ ahora: manana, fetchImpl: r.fetchImpl }); const [x] = r.n.cuerpos;
  assert.ok(x.keywords !== TERMINOS[0] || x.itemPage === 2, `otro término o la página siguiente: ${x.keywords} ${x.itemPage}`);
  fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify([{ id: 'amazon-b0prueba00', network: 'amazon', sourceId: 'B0PRUEBA00', affiliateUrl: 'https://www.amazon.es/dp/B0PRUEBA00?tag=tradylor-21' }]));
  assert.ok(!D.propuestosPara(SUB).includes('B0PRUEBA00'), 'lo que ya está en el catálogo no se propone');
  abrir(); assert.deepEqual(D.propuestosPara(SUB), []); const c = red(); assert.equal((await D.rondaAmazon({ fetchImpl: c.fetchImpl })).estado, 'sin_permiso'); assert.deepEqual([c.n.token, c.n.api], [0, 0]);
});

test('descubrimiento abierto y cuenta no elegible: se anota y no se insiste en una semana; al cerrar, la pérdida no se inventa ni se borra', async () => {
  const todos = ['DESCUBRIMIENTO', 'CATALOGO', 'APROBACION_ESCRITA'];
  abrir(...todos); const r = await ciclo({ rechazo: true });
  assert.equal(r.api, 1); assert.equal(r.observada.estado, 'LIMITADA');
  abrir(...todos); const otra = await ciclo({ observada: r.observada }); assert.deepEqual([otra.token, otra.api], [0, 0]); assert.match(otra.mensaje, /Sin nueva consulta/);
  abrir(); const cerrada = await ciclo({ observada: r.observada }); assert.deepEqual(cerrada.observada, r.observada); assert.match(cerrada.mensaje, /^Función desactivada/);
});

test('sin credenciales sigue diciendo que falta configurarlas, no que esté desactivada', () => {
  const id = process.env.AMAZON_CREATORS_CREDENTIAL_ID; delete process.env.AMAZON_CREATORS_CREDENTIAL_ID;
  try { assert.equal(F.listaDeFuentes().fuentes.find((x) => x.id === 'amazon').estado, 'PENDIENTE_DE_CONFIGURACION'); } finally { process.env.AMAZON_CREATORS_CREDENTIAL_ID = id; }
});

test('la comprobación de conexión y la consulta manual no dependen del descubrimiento', async () => {
  abrir(); let r = red(); const previo = globalThis.fetch;
  assert.equal((await comprobarConexion({ fetchImpl: r.fetchImpl })).ok, true); assert.deepEqual([r.n.token, r.n.api], [1, 1]);
  try {
    r = red(); globalThis.fetch = r.fetchImpl; const c = new AmazonConnector();
    assert.equal((await c.searchCanonical({ query: 'x', uso: 'manual' })).length, 0); assert.equal(r.n.api, 0);
    abrir('CONSULTA_MANUAL'); assert.equal((await c.searchCanonical({ query: 'x', uso: 'manual' })).length, 10); assert.equal(r.n.api, 1);
    assert.equal((await ciclo()).api, 0, 'abrir la consulta manual no reactiva el ciclo');
  } finally { globalThis.fetch = previo; }
});

for (const [nombre, cuantos, fecha] of [['más de 600 candidatos de otras redes', 700, '2026-12-26T03:00:00Z'], ['sincronización parada hace más de 14 días', 700, '2026-12-10T03:00:00Z']]) {
  test(`cerrado, ningún archivo guarda contenido de Amazon: ${nombre}`, async () => {
    const r = await ciclo({ cuantos, fecha });
    assert.equal(r.api, 0); assert.equal(r.amazon, 0); assert.deepEqual(r.archivosConContenido, []);
  });
}
