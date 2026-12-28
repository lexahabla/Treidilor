// Descuento, comisión estimada, puesto en los más vendidos y ventas propias en el catálogo unificado. SIN RED: todo simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { adminCookie, apiRequest, jsonOf, mockFetch, setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-datos-comerciales-');
for (const k of Object.keys(process.env)) if (/^(PUBLIC_)?(AMAZON|EBAY|ALIEXPRESS|AWIN|CJ|ADMITAD)_/.test(k)) delete process.env[k];
Object.assign(process.env, { AMAZON_CREATORS_ORIGEN: 'entorno', AMAZON_CREATORS_CREDENTIAL_ID: 'amzn1.prueba', AMAZON_CREATORS_CREDENTIAL_SECRET: 'secreto-NO-REAL', AMAZON_CREATORS_CREDENTIAL_VERSION: '3.2', AMAZON_ASSOCIATE_TAG: 'tradylor-21' });
fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, reservaProgramadaApi: 70 }));

const { RECURSOS, leerItem } = await import('../../src/lib/networks/amazon/items.ts');
const { REGLAS, REVISAR_A_LOS_DIAS, TARIFA, estimarComisionAmazon } = await import('../../src/lib/networks/amazon/comisiones.ts');
const { AmazonProductAdapter } = await import('../../src/lib/networks/connectors/adapters/amazonProductAdapter.ts');
const { AlmacenContenido } = await import('../../src/lib/networks/amazon/contenido.ts');
const { canonicalToUnified } = await import('../../src/lib/networks/connectors/base.ts');
const { getConnector } = await import('../../src/lib/networks/index.ts');
const F = await import('../../src/utils/aliCatalogFilters.ts');
const { ventasPorProducto } = await import('../../src/lib/ventasAfiliados/consulta.ts');
const rutaVentas = await import('../../src/pages/api/admin/ventas-afiliados/index.ts');

const HOY = Date.parse('2026-12-28T12:00:00Z');
/** «A > B > C» → nodo de Amazon con sus antecesores. */
const nodo = (ruta, salesRank) => ({ ...ruta.split(' > ').reduce((ancestor, displayName) => ({ displayName, ...(ancestor ? { ancestor } : {}) }), undefined), ...(salesRank ? { salesRank } : {}) });
const ESCOBA = 'Hogar y cocina > Categorías > Aspiración, limpieza y cuidado de suelo y ventanas > Aspiradoras > Aspiradoras escoba';
const PROMO = 'Hogar y cocina > Arborist Merchandising Root > Self Service > Special Features Stores > Los favoritos';
const crudo = ({ asin = 'B0SIM00001', precio = 121, base, pct, tipo = 'LIST_PRICE', etiqueta = 'Precio recomendado:', nodos = [nodo(PROMO), nodo(ESCOBA, 12)], rank = 345, condicion = 'New' } = {}) => ({
  asin, detailPageURL: `https://www.amazon.es/dp/${asin}?tag=tradylor-21&linkCode=osi`,
  itemInfo: { title: { displayValue: `Producto ${asin}` }, classifications: { productGroup: { displayValue: 'Cocina' } } },
  offersV2: { listings: [{ isBuyBoxWinner: true, availability: { type: 'IN_STOCK' }, condition: { value: condicion }, merchantInfo: { name: 'V', id: 'V1' },
    price: precio ? { money: { amount: precio, currency: 'EUR' }, ...(base ? { savingBasis: { money: { amount: base, currency: 'EUR' }, savingBasisType: tipo, savingBasisTypeLabel: etiqueta }, ...(pct ? { savings: { money: { amount: base - precio }, percentage: pct } } : {}) } : {}) } : undefined }] },
  browseNodeInfo: { browseNodes: nodos, ...(rank ? { websiteSalesRank: { salesRank: rank } } : {}) },
});
const unificado = (o) => canonicalToUnified(new AmazonProductAdapter('tradylor-21').adapt([leerItem(crudo(o))])[0]);
const estimar = (ruta, extra = {}) => estimarComisionAmazon({ nodos: [{ ruta: ruta.split(' > ') }], precio: 121, moneda: 'EUR', condicion: 'New', ...extra }, HOY);

test('descuento: manda el porcentaje oficial y se conserva con qué precio compara Amazon', () => {
  const p = unificado({ precio: 84.6, base: 100, pct: 15 });
  assert.deepEqual(p.comercial.descuento, { pct: 15, origen: 'oficial', referencia: 'Precio recomendado' });
  assert.equal(F.discountPct(p), 15);
  assert.equal(p.originalPrice, 100);
  assert.equal(unificado({ precio: 93, base: 100, pct: 7, tipo: 'WAS_PRICE', etiqueta: '' }).comercial.descuento.referencia, 'Precio anterior');
  assert.match(unificado({ precio: 95, base: 100, pct: 5, tipo: 'LOWEST_PRICE_STRIKETHROUGH', etiqueta: '' }).comercial.descuento.referencia, /más bajo/);
});

test('descuento: sin porcentaje se calcula y se dice; sin precio de referencia no se inventa', () => {
  assert.deepEqual(unificado({ precio: 80, base: 100 }).comercial.descuento, { pct: 20, origen: 'calculado', referencia: 'Precio recomendado' });
  const sin = unificado({ precio: 80 });
  assert.equal(sin.comercial.descuento, undefined);
  assert.equal(F.discountPct(sin), null);
  assert.equal(F.celdasDe(sin).descuento.texto, '—');
  assert.match(F.celdasDe(sin).descuento.titulo, /no da un precio de referencia/);
  assert.equal(unificado({ precio: 100, base: 90 }).comercial.descuento, undefined, 'una referencia más barata no es un descuento');
});

test('categoría: los nodos promocionales de Amazon no cuentan', () => {
  assert.deepEqual(leerItem(crudo()).nodos, [{ ruta: ['Hogar y cocina', 'Aspiración, limpieza y cuidado de suelo y ventanas', 'Aspiradoras', 'Aspiradoras escoba'], puesto: 12 }]);
  assert.deepEqual(leerItem(crudo({ nodos: [nodo(PROMO)] })).nodos, []);
});

test('tarifa: cada regla usa nombres literales de la tabla oficial, sin porcentajes propios', () => {
  const nombres = TARIFA.filas.flatMap((f) => f.categorias);
  assert.equal(new Set(nombres).size, nombres.length, 'ninguna categoría en dos filas');
  for (const r of REGLAS) for (const c of r.categorias) assert.ok(nombres.includes(c), c);
  assert.match(TARIFA.fuente, /^https:\/\/afiliados\.amazon\.es\//);
});

test('comisión: tarifa única, intervalo cuando caben dos y nada cuando no hay correspondencia', () => {
  const casos = [
    ['Informática > Portátiles', 'estimada', 3, 3], ['Grandes electrodomésticos > Lavadoras', 'estimada', 2.5, 2.5], ['Belleza > Maquillaje', 'estimada', 4, 4],
    ['Bricolaje y herramientas > Herramientas eléctricas > Aspiradoras industriales', 'estimada', 5, 5], ['Relojes > Hombre', 'estimada', 6, 6],
    ['Hogar y cocina > Muebles > Sillas', 'estimada', 5, 5], ['Hogar y cocina > Textiles', 'estimada', 5, 5], ['Videojuegos > PlayStation 5 > Juegos', 'estimada', 1, 1],
    ['Hogar y cocina > Aspiración > Aspiradoras', 'intervalo', 2.5, 5], ['Electrónica > Comunicación móvil > Móviles', 'intervalo', 2.5, 3],
    ['Alimentación y bebidas > Bebidas > Vinos', 'estimada', 0, 0],
  ];
  for (const [ruta, estado, min, max] of casos) { const c = estimar(ruta); assert.deepEqual([c.estado, c.pctMin, c.pctMax], [estado, min, max], ruta); }
  const nada = estimar('Departamento nuevo > Cosas');
  assert.deepEqual([nada.estado, nada.pctMin, nada.eurMin], ['no_disponible', undefined, undefined]);
  assert.match(nada.motivo, /Departamento nuevo/);
  const mezcla = estimarComisionAmazon({ nodos: [{ ruta: ['Informática'] }, { ruta: ['Departamento nuevo'] }], precio: 10 }, HOY);
  assert.equal(mezcla.estado, 'no_disponible', 'una categoría desconocida basta para no estimar');
});

test('comisión en €: sobre el precio sin IVA, con el IVA que cabe en cada categoría', () => {
  assert.deepEqual((({ eurMin, eurMax, ivaMin, ivaMax }) => [eurMin, eurMax, ivaMin, ivaMax])(estimar('Informática > Portátiles')), [3, 3, 21, 21]);
  const libro = estimar('Libros > Novela', { precio: 10.4 });
  assert.deepEqual([libro.eurMin, libro.eurMax, libro.ivaMax], [0.5, 0.5, 4]);
  const comida = estimar('Alimentación y bebidas > Desayuno', { precio: 121 });
  assert.deepEqual([comida.ivaMin, comida.ivaMax, comida.eurMin, comida.eurMax], [4, 21, 1, 1.16]);
  const usado = estimar('Informática > Portátiles', { condicion: 'Used' });
  assert.deepEqual([usado.ivaMin, usado.eurMin, usado.eurMax], [0, 3, 3.63]);
  assert.equal(estimar('Informática > Portátiles', { precio: undefined }).eurMin, undefined, 'sin precio hay porcentaje, no importe');
  assert.equal(estimar('Informática > Portátiles', { moneda: 'USD' }).eurMin, undefined);
});

test('comisión: nunca se presenta como dato de la red y envejece si no se revisa la tarifa', () => {
  const p = unificado();
  assert.equal(p.commissionRate, undefined);
  assert.equal(p.commissionAmount, undefined);
  assert.equal(p.extra['Comisión (%)'], undefined);
  const { comisionPct, comisionEur } = F.celdasDe(p);
  assert.deepEqual([comisionPct.texto, comisionPct.procedencia, comisionEur.procedencia], ['2,5 – 5 %', 'estimado', 'estimado']);
  assert.match(comisionPct.titulo, /No está garantizada/);
  const c = (dias) => estimarComisionAmazon({ nodos: [{ ruta: ['Informática'] }], precio: 10 }, Date.parse(TARIFA.consultada) + dias * 86_400_000);
  assert.equal(c(REVISAR_A_LOS_DIAS).confianza, 'media');
  assert.equal(c(REVISAR_A_LOS_DIAS + 1).confianza, 'baja');
  assert.match(c(REVISAR_A_LOS_DIAS + 1).motivo, /revisarla/);
});

test('puesto en los más vendidos: aparte de las ventas, y nunca convertido en unidades', () => {
  const p = unificado();
  assert.deepEqual(p.comercial.puesto, { general: 345, categoria: { nombre: 'Aspiradoras escoba', puesto: 12 } });
  assert.equal(F.sales30d(p), null);
  assert.equal(p.popularity, undefined);
  const c = F.celdasDe(p);
  assert.equal(c.puesto.texto, 'n.º 345');
  assert.equal(c.ventasRed.texto, 'n. d.');
  assert.equal(F.celdasDe(unificado({ rank: 0, nodos: [nodo(ESCOBA)] })).puesto.texto, 'n. d.');
});

test('caducidad: a la hora desaparecen descuento, comisión y puesto, en el servidor y en la pestaña', () => {
  const a = new AlmacenContenido();
  a.guardar([leerItem(crudo({ precio: 80, base: 100, pct: 20 }))], HOY);
  const [v] = a.vigentes(HOY + 3_600_000);
  assert.deepEqual([v.item.ahorroPct, v.item.referencia, v.item.posicionVentas, v.item.nodos], [undefined, undefined, undefined, []]);
  const servidor = canonicalToUnified(new AmazonProductAdapter('tradylor-21').adapt([v.item])[0]);
  assert.equal(servidor.comercial, undefined);
  const caducado = { ...unificado({ precio: 80, base: 100, pct: 20 }), caducaEn: new Date(HOY + 8.64e7).toISOString(), ofertaCaducaEn: new Date(HOY - 1).toISOString() };
  const lista = F.caducarTemporales([caducado], HOY);
  assert.equal(lista[0].comercial, undefined);
  assert.deepEqual([F.discountPct(lista[0]), F.commissionPct(lista[0]), F.puestoVentas(lista[0])], [null, null, null]);
  assert.equal(F.caducarTemporales(lista, HOY), lista, 'la segunda vez no hay nada que cambiar');
});

test('la categoría y el puesto sólo se piden en la consulta manual, en la misma llamada', async (t) => {
  t.after(() => { delete process.env.AMAZON_CREATORS_CONSULTA_MANUAL; delete process.env.AMAZON_CREATORS_CATALOGO; delete process.env.AMAZON_CREATORS_APROBACION_ESCRITA; delete process.env.AMAZON_CREATORS_DESCUBRIMIENTO; });
  const vistas = [];
  const restore = mockFetch(async (u, init) => {
    if (String(u).includes('/auth/o2/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } });
    vistas.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ searchResult: { totalResultCount: 1, items: [crudo()] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  t.after(restore);
  process.env.AMAZON_CREATORS_CONSULTA_MANUAL = 'true';
  const c = getConnector('amazon');
  const [p] = await c.searchCanonical({ query: 'aspiradoras', uso: 'manual' });
  assert.equal(p.comercial.comision.estado, 'intervalo');
  assert.equal(vistas.length, 1);
  for (const r of RECURSOS.comercial) assert.ok(vistas[0].resources.includes(r), r);
  Object.assign(process.env, { AMAZON_CREATORS_CATALOGO: 'true', AMAZON_CREATORS_APROBACION_ESCRITA: 'true', AMAZON_CREATORS_DESCUBRIMIENTO: 'true' });
  await c.searchCanonical({ query: 'aspiradoras', uso: 'descubrimiento' });
  assert.equal(vistas.length, 2);
  assert.ok(!vistas[1].resources.some((r) => r.startsWith('browseNodeInfo')), 'un proceso automático no recibe estos datos');
  c.olvidar();
});

/* ───────────── Ventas propias ───────────── */
const imp = (x = {}) => ({ id: 'i1', plataforma: 'amazon', origenInforme: 'amazon-ganancias', nombreArchivo: 'x.csv', huella: 'h', fecha: '2026-12-28T08:00:00.000Z', usuario: 'admin', periodoDesde: '2026-11-01', periodoHasta: '2026-12-27', filas: 1, nuevas: 1, actualizadas: 0, sinCambios: 0, obsoletas: 0, rechazadas: 0, duplicadasEnArchivo: 0, sinIdTransaccion: 0, ...x });
const op = (x = {}) => ({ clave: String(Math.random()), plataforma: 'amazon', fuente: 'informe', origenInforme: 'amazon-ganancias', importacionId: 'i1', productoIdPlataforma: 'B0SIM00001', atribucion: 'sin_atribucion', tipo: 'venta', estado: 'aprobada', fechaPedido: '2026-12-10', moneda: 'EUR', importeVenta: 100, unidades: 2, comision: 5, creadaEn: '', actualizadaEn: '', ...x });
const ventas = (operaciones, importaciones = [imp()]) => ventasPorProducto({ version: 1, operaciones, importaciones }, new Date(HOY));
const P = (o) => unificado(o);

test('ventas propias: sin informes no se sabe; un cero sólo si el informe cubre los 30 días y lo identifica todo', () => {
  const p = P();
  const texto = (v) => F.celdasDe(p, v).ventasPropias.texto;
  assert.equal(texto(null), 'n. d.');
  assert.equal(texto(ventas([], [])), 'n. d.');
  assert.equal(texto(ventas([])), '0');
  assert.equal(texto(ventas([], [imp({ periodoDesde: '2026-12-20' })])), 'n. d.', 'el informe no cubre el periodo');
  assert.equal(texto(ventas([op({ productoIdPlataforma: undefined })])), 'n. d.', 'hay ventas sin producto identificado');
  assert.equal(texto(ventas([op({ productoIdPlataforma: 'B0OTRO0001' })])), '0');
});

test('ventas propias: 30 días, histórico y comisión real por venta, por ASIN', () => {
  const v = ventas([op(), op({ fechaPedido: '2026-11-05', unidades: 3, comision: 10 }), op({ tipo: 'devolucion', fechaPedido: '2026-12-11', unidades: undefined, importeVenta: -50, comision: -2.5 })]);
  const c = F.celdasDe(P(), v).ventasPropias;
  assert.equal(c.texto, '2');
  assert.equal(c.procedencia, 'informe');
  assert.match(c.titulo, /5 ud\./);
  const orden = F.filterAliCatalog([P({ asin: 'B0SIM00009' }), P()], { sortBy: 'rentabilidad', sortDir: 'desc' }, { ventas: v });
  assert.equal(orden[0].externalId, 'B0SIM00001');
});

test('ventas propias: el id de eBay de la API casa con el del informe y no se mezclan redes', () => {
  const v = ventas([op({ plataforma: 'ebay', productoIdPlataforma: '123456', unidades: 1 })], [imp({ plataforma: 'ebay' })]);
  const de = (network, externalId) => F.celdasDe({ network, externalId, price: 5, currency: 'EUR', extra: {} }, v).ventasPropias.texto;
  assert.equal(de('ebay', 'v1|123456|0'), '1');
  assert.equal(de('aliexpress', '123456'), 'n. d.');
  assert.equal(de('awin', '123456'), 'n. d.');
});

test('API: la vista por producto exige administrador y con el almacén vacío no afirma ceros', async () => {
  const url = '/api/admin/ventas-afiliados?vista=por-producto';
  assert.equal((await rutaVentas.GET({ request: apiRequest(url, { method: 'GET' }) })).status, 401);
  const r = await jsonOf(await rutaVentas.GET({ request: apiRequest(url, { method: 'GET', cookie: await adminCookie() }) }));
  const cuerpo = r.body ?? r;
  assert.equal(cuerpo.success, true);
  assert.equal(cuerpo.ventas.plataformas.amazon.ceroFiable, false);
  assert.deepEqual(cuerpo.ventas.productos, {});
});

/* ───────────── Orden, filtros y otras redes ───────────── */
const otro = (network, externalId, x = {}) => ({ network, externalId, title: externalId, description: '', price: 10, currency: 'EUR', image: '', category: '', productUrl: '', inStock: true, estimated: false, extra: {}, ...x });

test('orden: lo desconocido al final (no es cero), el intervalo cuenta por su mínimo y nadie desaparece', () => {
  const l = [otro('ebay', 'sin'), otro('aliexpress', 'ali4', { commissionRate: 4, commissionAmount: 0.4 }), P(), P({ asin: 'B0SIM00002', nodos: [nodo('Alimentación y bebidas > Categorías > Vinos', 3)], rank: 5 })];
  const ids = (sortBy, sortDir = 'desc') => F.filterAliCatalog(l, { sortBy, sortDir }).map((p) => p.externalId);
  assert.deepEqual(ids('comision_pct'), ['ali4', 'B0SIM00001', 'B0SIM00002', 'sin'], 'un 0 % oficial va antes que «no se sabe»');
  assert.deepEqual(ids('puesto', 'asc').slice(0, 2), ['B0SIM00002', 'B0SIM00001']);
  assert.equal(ids('puesto', 'asc').length, 4);
  assert.deepEqual(F.sinDatoDeOrden(l, { sortBy: 'puesto' }), { dato: 'puesto en los más vendidos', sin: 2, total: 4 });
  assert.equal(F.sinDatoDeOrden(l, { sortBy: 'precio' }), null);
  assert.deepEqual(F.filterAliCatalog(l, { commissionPctMin: 3 }).map((p) => p.externalId), ['ali4'], 'el filtro usa el mínimo del intervalo');
});

test('otras redes: mismos valores que antes, con su procedencia', () => {
  const ali = F.celdasDe(otro('aliexpress', '1', { commissionRate: 7, commissionAmount: 0.7, popularity: 120, extra: { Descuento: '30%' } }));
  assert.deepEqual([ali.descuento.texto, ali.comisionPct.texto, ali.comisionPct.procedencia, ali.comisionEur.procedencia, ali.ventasRed.texto, ali.puesto.texto], ['30 %', '7 %', 'oficial', 'calculado', '120', '—']);
  const ebay = F.celdasDe(otro('ebay', '2', { commissionRate: 5, commissionAmount: 0.5 }));
  assert.deepEqual([ebay.comisionPct.procedencia, ebay.comisionEur.procedencia], ['estimado', 'estimado'], 'el 5 % de eBay es una referencia interna');
  const awin = F.celdasDe(otro('awin', '3'));
  assert.deepEqual([awin.comisionPct.texto, awin.comisionEur.texto, awin.ventasRed.texto], ['n. d.', 'n. d.', 'n. d.']);
});
