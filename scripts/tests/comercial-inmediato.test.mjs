// BUILD comercial inmediato: criterio comercial único (PCV), demanda real, ranking estable con rotación, portada de 30 y historias.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-comercial-inmediato-');
delete process.env.TREIDILOR_CRITERIO_COMERCIAL;
const E = await import('../../src/lib/comercial/elegibilidad.ts');
const D = await import('../../src/lib/comercial/demanda.ts');
const R = await import('../../src/lib/comercial/ranking.ts');
const S = await import('../../src/lib/comercial/seleccion.ts');
const P = await import('../../src/lib/homeLayout/public.ts');
const A = await import('../../src/lib/homeLayout/automatic.ts');

const AHORA = new Date('2026-12-07T10:00:00Z');
const hace = (d) => new Date(AHORA.getTime() - d * 86_400_000).toISOString();
const DESC = 'Auriculares inalámbricos con cancelación de ruido, estuche de carga y hasta veinte horas de autonomía para el día a día.';
const prod = (i, over = {}) => ({
  id: `p${i}`, title: `Producto de prueba número ${i}`, price: 20 + i, image: `https://img.example.com/p${i}.jpg`, description: DESC, merchant: i % 3 ? 'AliExpress' : 'Amazon',
  affiliateUrl: `https://s.click.aliexpress.com/e/_p${i}`, link_status: 'active', category_id: i % 2 ? 'electronica-tecnologia' : 'hogar-cocina', category: 'x', inStock: true,
  lastPriceSync: hace(2), ...over,
});

test('criterio único: un producto válido es elegible y cada carencia lo excluye con su motivo', () => {
  assert.equal(E.evaluarElegibilidad(prod(1), AHORA).elegible, true);
  const caso = (over, motivo) => { const r = E.evaluarElegibilidad(prod(1, over), AHORA); assert.equal(r.elegible, false, motivo); assert.ok(r.motivos.includes(motivo), `${motivo}: ${r.motivos}`); };
  caso({ lastPriceSync: undefined }, 'precio_sin_verificar');
  caso({ lastPriceSync: hace(15) }, 'precio_caducado');
  caso({ price: 0 }, 'sin_precio');
  caso({ image: '' }, 'sin_imagen');
  caso({ description: 'Corta.' }, 'descripcion_corta');
  caso({ description: 'This wireless headset has noise cancelling, charging case and twenty hours of battery life for everyday use anywhere.' }, 'descripcion_no_espanol');
  caso({ inStock: false }, 'agotado');
  caso({ affiliateUrl: 'https://www.aliexpress.com/item/1.html' }, 'enlace_no_afiliado');
  caso({ link_status: 'pending' }, 'enlace_inactivo');
  caso({ merchant: '[object Object]', network: '' }, 'sin_vendedor');
  caso({ retirado: { motivo: 'x' } }, 'retirado');
});

test('demanda: solo sesiones independientes que cuentan para el tráfico; sin eventos no hay señal ni etiqueta', () => {
  const ev = [];
  for (let s = 0; s < 25; s++) ev.push({ type: 'page_view', productId: 'a', sessionId: `s${s}`, path: '/producto/a', source: 'cliente', createdAt: hace(1) });
  for (let k = 0; k < 10; k++) ev.push({ type: 'page_view', productId: 'b', sessionId: 'misma', path: '/producto/b', source: 'cliente', createdAt: hace(1) });
  for (let k = 0; k < 10; k++) ev.push({ type: 'outbound_click', productId: 'b', sessionId: 'misma', createdAt: hace(1) });
  ev.push({ type: 'page_view', productId: 'c', sessionId: 'x', path: '/upayp1b4/x', source: 'cliente', createdAt: hace(1) });
  ev.push({ type: 'page_view', productId: 'd', sessionId: 'x', path: '/producto/d', source: 'middleware', createdAt: hace(1) });
  const d = D.calcularDemanda(ev, AHORA);
  assert.equal(d.get('a').visitas, 25);
  assert.equal(d.get('b').visitas, 1, 'repetir en la misma sesión no suma');
  assert.equal(d.get('b').salidas, 1);
  assert.equal(d.has('c'), false, 'el panel no cuenta');
  assert.equal(d.has('d'), false, 'la vista del servidor no cuenta');
  assert.equal(D.etiquetaDemanda(d.get('a')), 'Visto por muchos esta semana');
  assert.equal(D.etiquetaDemanda(d.get('b')), null, 'sin evidencia suficiente no hay etiqueta');
  assert.equal(D.etiquetaDemanda(undefined), null);
});

test('ranking: la demanda real sube, el orden es estable el mismo día, rota al cambiar de día y respeta la diversidad', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ id: `p${String(i).padStart(2, '0')}`, comercio: i < 20 ? 'AliExpress' : i < 35 ? 'Amazon' : 'eBay', raiz: i % 2 ? 'a' : 'b', verificadoEn: hace(1), descuentoPct: 0, valoracion: 0, alta: null }));
  const ev = [];
  for (let s = 0; s < 40; s++) ev.push({ type: 'page_view', productId: 'p17', sessionId: `s${s}`, path: '/producto/p17', source: 'cliente', createdAt: hace(1) });
  for (let s = 0; s < 8; s++) ev.push({ type: 'outbound_click', productId: 'p17', sessionId: `s${s}`, createdAt: hace(1) });
  const dem = D.calcularDemanda(ev, AHORA);
  const r1 = R.rankear(items, dem, { ahora: AHORA, tramo: 30 }), r2 = R.rankear(items, dem, { ahora: AHORA, tramo: 30 });
  assert.deepEqual(r1.ids, r2.ids, 'mismo día y datos ⇒ mismo orden (paginar no reordena)');
  assert.equal(r1.ids[0], 'p17', 'el producto con demanda real sube');
  assert.equal(r1.ids.length, 40, 'nadie se pierde');
  for (let i = 2; i < 30; i++) {
    const c = [r1.ids[i - 2], r1.ids[i - 1], r1.ids[i]].map((id) => items.find((x) => x.id === id).comercio);
    assert.ok(new Set(c).size > 1, `tres seguidos del mismo vendedor en la posición ${i}`);
  }
  const manana = R.rankear(items, dem, { ahora: new Date(AHORA.getTime() + 86_400_000), tramo: 30 });
  assert.notDeepEqual(manana.ids.slice(1, 30), r1.ids.slice(1, 30), 'la exploración rota con la semilla del día');
});

test('estado comercial: 30 elegibles distintos alimentan la portada; los no válidos no se usan para llegar al objetivo', () => {
  const productos = [...Array.from({ length: 34 }, (_, i) => prod(i + 1)), prod(100, { lastPriceSync: undefined }), prod(101, { inStock: false })];
  const e = S.calcularEstado({ productos, eventos: [], ahora: AHORA, ajustes: { objetivoPortada: 30, completarPortada: true, historiasAuto: true, minimoHistoria: 3, maxHistorias: 7, ventanaDias: 30, maxSeguidosComercio: 2 } });
  assert.equal(e.elegibles, 34);
  assert.ok(!e.orden.includes('p100') && !e.orden.includes('p101'));
  assert.equal(e.exclusiones.precio_sin_verificar, 1);
  assert.equal(e.porRaiz['electronica-tecnologia'] + e.porRaiz['hogar-cocina'], 34);
});

function fuentes(n) {
  const cats = new Map([['electronica-tecnologia', { id: 'electronica-tecnologia', name: 'Electrónica y tecnología', slug: 'electronica-tecnologia', parentId: null }], ['hogar-cocina', { id: 'hogar-cocina', name: 'Hogar y cocina', slug: 'hogar-cocina', parentId: null }]]);
  const products = new Map(), ranking = new Map();
  for (let i = 1; i <= n; i++) {
    products.set(`p${i}`, { id: `p${i}`, title: `Producto ${i}`, price: 20 + i, hasImage: true, inStock: true, network: 'aliexpress', category: 'x', linkStatus: 'active', categoryId: i % 2 ? 'electronica-tecnologia' : 'hogar-cocina', image: `https://img.example.com/p${i}.jpg`, addedAt: null, discountPct: null, elegible: true });
    ranking.set(`p${i}`, i - 1);
  }
  products.set('x1', { ...products.get('p1'), id: 'x1', title: 'No válido', elegible: false });
  return { products, retiredIds: new Set(), categories: cats, networks: new Map(), sections: new Map(), sectionList: [], ranking, status: { products: { status: 'ok', count: n }, categories: { status: 'ok', count: 2, origin: 'file' }, sections: { status: 'ok', count: 0, invalidEntries: 0 } } };
}
const AJ = { objetivoPortada: 30, completarPortada: true, historiasAuto: true, minimoHistoria: 3, maxHistorias: 7, ventanaDias: 30, maxSeguidosComercio: 2 };
const bloqueRanking = { id: 'rk', modality: 'automatica', format: 'carrusel', width: 12, title: 'Ranking', card: 'producto', config: { rules: { order: 'ranking', limit: 6, pinnedIds: ['p9', 'x1', 'nope'] } }, refs: [], visible: true };

test('modo mixto: los fijados válidos van primero, los no elegibles o inexistentes se descartan y el resto sigue el ranking', () => {
  const r = A.runAutomatic(bloqueRanking.config.rules, fuentes(40));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.ids, ['p9', 'p1', 'p2', 'p3', 'p4', 'p5']);
});

test('portada: se completa hasta 30 productos distintos con el ranking, sin repetidos ni no elegibles; sin suficientes, muestra los que hay', () => {
  const deps = (n) => ({ sources: () => fuentes(n), ajustes: () => AJ, stories: () => ({ status: 'ok', doc: { draft: { stories: [] } } }), sectionDescriptions: () => new Map(), imageExists: () => true });
  const home = P.composeHome([bloqueRanking], { version: 1, publishedAt: '2026-12-07' }, deps(40));
  assert.equal(home.mode, 'layout');
  const ids = [...home.top, ...home.bottom].flatMap((b) => b.productIds);
  assert.equal(new Set(ids).size, 30, 'treinta distintos');
  assert.equal(ids.length, 30, 'sin repetidos');
  assert.ok(!ids.includes('x1'));
  const pocos = P.composeHome([bloqueRanking], { version: 1, publishedAt: '2026-12-07' }, deps(12));
  assert.equal(new Set([...pocos.top, ...pocos.bottom].flatMap((b) => b.productIds)).size, 12, 'con 12 elegibles se muestran 12, no 30 inventados');
});

test('historias: una por categoría con suficientes elegibles, enlazadas a la categoría y a las fichas; sin elegibles no hay historia', () => {
  const deps = (n) => ({ sources: () => fuentes(n), ajustes: () => AJ, stories: () => ({ status: 'ok', doc: { draft: { stories: [] } } }), sectionDescriptions: () => new Map(), imageExists: () => true });
  const home = P.composeHome([bloqueRanking], { version: 1, publishedAt: '2026-12-07' }, deps(40));
  assert.equal(home.stories.length, 2);
  const h = home.stories[0];
  assert.match(h.screens[0].href, /category=/);
  assert.ok(h.screens.slice(1).every((s) => /^\/producto\//.test(s.href)));
  assert.match(h.screens[0].text, /precio verificado/);
  const sin = P.composeHome([bloqueRanking], { version: 1, publishedAt: '2026-12-07' }, deps(4));
  assert.equal(sin.stories.length, 0, 'con 2 elegibles por categoría (mínimo 3) no se inventa ninguna historia');
});
