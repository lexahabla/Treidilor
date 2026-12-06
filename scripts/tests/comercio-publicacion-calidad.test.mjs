// Regresión de la primera publicación automática: idioma, comercio frente a red, precio comprobado, clics y modelos. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-calidad-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);

const lib = (r) => import(`../../src/lib/${r}`);
const { estaEnEspanol } = await lib('comercio/idioma.ts');
const M = await lib('comercio/motor.ts');
const S = await lib('comercio/puntuacion.ts');
const C = await lib('comercio/competidores.ts');
const P = await lib('abastecimiento/politica.ts');
const I = await lib('comercio/investigacion.ts');
const V = await lib('comercio/reverificacion.ts');
const O = await lib('comparableOffers.ts');
const E = await lib('commercialClaims.ts');
const { anunciantePorId } = await lib('comercio/anunciantes.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const GTIN = '6976367680756';
const INGLES = 'Mibro GS Explorer S is a waterproof smartwatch with a dedicated outdoor mode. It has 10 ATM water resistance and is suitable for swimming, surfing and snorkelling. The battery lasts up to 20 days of normal use.';
const ESPANOL = 'Reloj inteligente resistente al agua con un modo específico para actividades al aire libre. Tiene resistencia de 10 ATM y es apto para natación y surf. La batería dura hasta 20 días en un uso normal.';
const OTROS = {
  portugues: 'O relógio inteligente é resistente à água e tem um modo específico para atividades ao ar livre. A bateria dura até 20 dias com uma utilização normal do seu dispositivo.',
  frances: 'La montre connectée est étanche et dispose d’un mode dédié pour les activités de plein air. La batterie dure jusqu’à 20 jours avec une utilisation normale de votre appareil.',
  italiano: 'Lo smartwatch è resistente all’acqua e ha una modalità specifica per le attività all’aperto. La batteria dura fino a 20 giorni con un uso normale del tuo dispositivo.',
  aleman: 'Die Smartwatch ist wasserdicht und verfügt über einen speziellen Modus für Aktivitäten im Freien. Der Akku hält bei normaler Nutzung bis zu 20 Tage.',
};
const TITULO = 'Mibro GS Explorer S - Black';
const fila = (descripcion) => ({ merchant_id: '131533', aw_product_id: '46000000009', merchant_product_id: '77', mpn: 'MI-S', ean: GTIN, brand_name: 'Mibro', product_name: TITULO, merchant_category: 'Smart Watch', search_price: '139.99', currency: 'EUR', in_stock: '1', description: descripcion, merchant_deep_link: 'https://www.mibrofit.com/products/mibro-gs-explorer-s', aw_deep_link: 'https://www.awin1.com/pclick.php?p=1&a=2&m=131533', merchant_image_url: 'https://x/a.jpg', large_image: 'https://x/b.jpg', aw_image_url: 'https://x/c.jpg' });
const ficha = (descripcion = INGLES) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: TITULO, gtin13: GTIN, sku: 'MI-S', description: descripcion, image: ['a', 'b', 'c'], aggregateRating: { ratingValue: 4.6, reviewCount: 300 }, offers: { '@type': 'Offer', price: 139.99, priceCurrency: 'EUR', availability: 'https://schema.org/InStock' } })}</script>`;
const rival = (precio) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Mibro GS Explorer S', offers: { '@type': 'Offer', price: precio, priceCurrency: 'EUR' } })}</script>`;

function limpiar() {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto' } }));
}
async function ciclo(descripcionFeed, descripcionFicha) {
  limpiar();
  const fetchImpl = async (u) => { const url = new URL(String(u)); if (url.hostname.includes('trends.google')) return new Response('<rss></rss>'); if (url.pathname === '/robots.txt') return new Response(''); if (url.hostname.includes('mibrofit')) { const r = new Response(ficha(descripcionFicha)); Object.defineProperty(r, 'url', { value: 'https://www.mibrofit.com/products/mibro-gs-explorer-s' }); return r; } return new Response(rival(159)); };
  const buscar = async (i) => ({ ok: true, results: /precio|comprar/.test(i.query) ? ['a', 'b'].map((x) => ({ title: 'Mibro GS Explorer S', url: `https://${x}.example/p`, snippet: '', date: null })) : ['uno', 'dos', 'tres', 'cuatro', 'cinco'].map((d) => ({ title: 'Relojes inteligentes más vendidos: Mibro en tendencia', url: `https://${d}.example/p`, snippet: 'relojes inteligentes mibro populares, tendencia y novedad', date: null })) });
  const r = await M.ejecutarCiclo({ filas: async () => [fila(descripcionFeed)], fetchImpl, buscar, pausaMs: 0 });
  return { r, productos: JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8')), registro: Object.values(M.leerProductosComerciales())[0], fetchImpl };
}

test('idioma: sólo el español pasa; otras lenguas y las mezclas se rechazan', () => {
  assert.equal(estaEnEspanol(ESPANOL), true);
  assert.equal(estaEnEspanol(INGLES), false);
  for (const [lengua, texto] of Object.entries(OTROS)) assert.equal(estaEnEspanol(texto), false, lengua);
  assert.equal(estaEnEspanol(`${INGLES} Descripción facilitada por Mibro. Precio y existencias comprobados en la tienda el 06/12/2026.`), false, 'las coletillas en español no salvan una ficha en inglés');
  assert.equal(estaEnEspanol('Mibro GS Explorer S 10ATM AMOLED GNSS'), false);
});

test('puerta de publicación: una descripción verificada que no está en español no se publica', () => {
  const v = (descripcion) => ({ precio: 139.99, moneda: 'EUR', verificacion: { varianteId: GTIN, varianteNombre: TITULO, precio: 139.99, moneda: 'EUR', disponibilidad: 'in_stock', descripcion, fuente: 'ficha', verificadoEn: new Date().toISOString() } });
  assert.deepEqual(P.motivosPublicacion(P.politicaPorDefecto(), v(ESPANOL)), []);
  assert.deepEqual(P.motivosPublicacion(P.politicaPorDefecto(), v(INGLES)), ['descripcion_no_esta_en_espanol']);
});

test('ciclo: descripción en inglés → borrador sin publicar; no se extrae texto de la página del comercio; con feed en español publica', async () => {
  const no = await ciclo(INGLES, ESPANOL);
  assert.equal(no.productos.length, 0, 'aunque la página tuviera texto en español, no se toma');
  assert.ok(no.registro.razones.includes('descripcion_no_esta_en_espanol'), JSON.stringify(no.registro.razones));
  assert.equal(no.registro.ficha.descripcion, undefined, 'la descripción de la página no se almacena');
  const si = await ciclo(ESPANOL, INGLES);
  assert.equal(si.productos.length, 1, si.r.mensaje);
  assert.ok(si.productos[0].description.startsWith('Reloj inteligente'));
});

test('comercio, red y precio comprobado en la ficha publicada', async () => {
  const { productos: [p], registro, fetchImpl } = await ciclo(ESPANOL, ESPANOL);
  assert.equal(p.merchant, 'Mibro');
  assert.equal(p.network, 'awin');
  assert.equal(p.brand, 'Mibro', 'la marca del fabricante no se borra por llamarse como su tienda');
  assert.equal(O.resolveSeller(p).name, 'Mibro', 'el anunciante sigue reconocido como vendedor');
  assert.equal(E.verifiedAtOf(p), registro.ficha.consultadoEn);
  assert.equal(p.extra.comprobacionPrecio.metodo, 'ficha_del_comercio');
  assert.equal(p.extra.comprobacionPrecio.precio, p.price);
  assert.equal(V.marcarPrecioComprobado(p.id, { url: p.extra.comprobacionPrecio.url, precio: 1, en: new Date().toISOString() }), false, 'un precio distinto del leído no se marca');
  const comparaciones = registro.puntuacion.comparaciones;
  assert.equal(comparaciones.length, 2);
  for (const c of comparaciones) { assert.equal(c.metodo, 'directa'); assert.ok(c.url && c.comercio && c.modelo === 'gs explorer s' && c.precio === 159 && c.observadoEn); }
  const mañana = new Date(Date.now() + 86_400_000);
  const r = await V.reverificar({ ahora: mañana, politica: P.cargarPolitica().politica, fetchImpl, pausaMs: 0 });
  assert.equal(r.revisadas, 1);
  assert.equal(E.verifiedAtOf(JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'))[0]), mañana.toISOString());
});

test('un extracto o una estimación nunca marcan el precio como verificado', () => {
  assert.equal(E.verifiedAtOf({ price: 10, extra: { priceReading: { capturedAt: new Date().toISOString() } } }), null);
  const inv = I.investigacionVacia();
  inv.consultas.c = { clave: `competencia|${GTIN}`, consultadoEn: new Date().toISOString(), fuentes: ['a', 'b'].map((d) => ({ titulo: 'Mibro GS Explorer S', extracto: 'por 159,99 €', url: `https://${d}.example/p`, fecha: null })) };
  const p = S.puntuar({ titulo: TITULO, marca: 'Mibro', tipo: 'Relojes', raiz: 'electronica-tecnologia', precio: 139.99, descripcion: ESPANOL, imagenes: 3, gtin: GTIN }, anunciantePorId('131533'), inv, null);
  assert.equal(p.senales.find((s) => s.dimension === 'competitividad').naturaleza, 'estimado');
  assert.ok(p.comparaciones.every((c) => c.metodo === 'extracto'));
});

test('modelos y variantes parecidos no son el mismo producto', () => {
  const b = { marca: 'Mibro', titulo: TITULO, gtin: GTIN, precio: 139.99 };
  assert.equal(C.mismoProducto(b, 'Mibro GS Explorer S reloj deportivo GPS', null), 'modelo');
  for (const otro of ['Mibro GS Explorer 70 €', 'Mibro GS Explorer S Titanium', 'Mibro GS Explorer S Pro', 'Mibro GS Explorer S reloj de titanio', 'Mibro GS Explorer S Ultra', 'Mibro GS Explorer SE', 'Mibro GS Active', 'Correa para Mibro GS Explorer S']) assert.equal(C.mismoProducto(b, otro, null), null, otro);
  assert.equal(C.mismoProducto(b, 'Mibro GS Explorer S', '0000000000017'), null, 'otro GTIN descarta');
  const inv = I.investigacionVacia();
  inv.consultas.c = { clave: `competencia|${GTIN}`, fuentes: [], precios: ['a', 'b'].map((d) => ({ url: `https://${d}.example/p`, dominio: `${d}.example`, precio: 70, nombre: 'Mibro GS Explorer S Titanium', identidad: 'modelo', consultadoEn: new Date().toISOString() })) };
  assert.equal(S.puntuar({ titulo: TITULO, marca: 'Mibro', tipo: 'Relojes', raiz: 'electronica-tecnologia', precio: 139.99, descripcion: ESPANOL, imagenes: 3, gtin: GTIN }, anunciantePorId('131533'), inv, null).dimensiones.competitividad, 0, 'un precio guardado de otra variante deja de contar');
});

test('clics: sólo cuenta una visita llegada de fuera; ni propios, ni directos, ni sin sesión, ni de quien usa el panel', () => {
  limpiar();
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify([{ id: 'p1', title: 'x', price: 10, category_id: 'electronica-tecnologia' }]));
  const en = (min) => new Date(Date.now() - min * 60_000).toISOString();
  const par = (s, referrer, extra = {}) => [{ type: 'page_view', productId: 'p1', path: '/producto/p1', sessionId: s, referrer, createdAt: en(10), ...extra }, { type: 'outbound_click', productId: 'p1', source: 'redirect', sessionId: s, createdAt: en(5), ...extra }];
  const propios = [...par('directo', ''), ...par('interno', 'https://treidilor.com/'), { type: 'outbound_click', productId: 'p1', source: 'redirect', createdAt: en(3) }, { type: 'outbound_click', productId: 'p1', source: 'redirect', sessionId: 'solo-clic', createdAt: en(3) },
    ...par('dueno', 'https://www.google.com/', { visitorId: 'v-dueno' }), { type: 'page_view', path: '/upayp1b4', sessionId: 'otra', visitorId: 'v-dueno', createdAt: en(100) }];
  assert.equal(M.rendimientoPorRaiz(new Date(), propios)['electronica-tecnologia']?.salidas ?? 0, 0);
  assert.equal(M.rendimientoPorRaiz(new Date(), [...propios, ...par('real', 'https://www.google.com/', { visitorId: 'v-real' })])['electronica-tecnologia'].salidas, 1);
});

test('umbral: 80 con confianza alta pasa; 78, confianza media o más caro que lecturas directas, no', () => {
  const base = { total: 80, confianza: 'alta', dimensiones: { demanda: 20 }, senales: [] };
  assert.equal(S.decidir(base, 80), 'seleccionado');
  assert.notEqual(S.decidir({ ...base, total: 78 }, 80), 'seleccionado');
  assert.notEqual(S.decidir({ ...base, total: 95, confianza: 'media' }, 80), 'seleccionado');
  assert.notEqual(S.decidir({ ...base, total: 90, senales: [{ dimension: 'competitividad', naturaleza: 'observado', puntos: 3 }] }, 80), 'seleccionado');
});
