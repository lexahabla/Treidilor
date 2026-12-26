// Amazon Compliance 02 (2.ª parte): las visitas no anotan precios de Amazon; compartir y el aviso de clic no sacan su contenido de la web; el aviso de
// Mi Radar no se repite; y las imágenes se pueden dejar de publicar sin tocar los originales. Datos sintéticos; correo y red simulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, writeCatalog, mockFetch } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-amazon-03-');
for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'PRICE_ALERTS_ENABLED', 'AMAZON_IMAGENES_OCULTAS']) delete process.env[k];
const HOOK = 'https://correo.invalid/simulado'; process.env.N8N_PRICE_ALERT_WEBHOOK_URL = HOOK; process.env.N8N_CLICK_WEBHOOK_URL = HOOK;
const enviados = []; let falla = false;
mockFetch(async (url, init) => { assert.equal(String(url), HOOK); if (falla) throw new Error('caído'); enviados.push(JSON.parse(init.body)); return new Response('{}'); });

const historial = await import('../../src/lib/priceHistory.ts');
const catalogo = await import('../../src/lib/catalog.ts');
const auth = await import('../../src/lib/radarAuth.ts');
const radar = await import('../../src/lib/radarStore.ts');
const vigilante = await import('../../src/lib/priceAlerts.ts');
const S = await import('../../src/utils/share.ts');
const SE = await import('../../src/utils/shareEmail.ts');
const A = await import('../../src/lib/amazonCumplimiento.ts');
const card = await import('../../src/pages/api/share/card.ts');
const redirect = await import('../../src/pages/api/redirect.ts');
const alertas = await import('../../src/pages/api/alertas-precio/index.ts');
const { publicStories } = await import('../../src/lib/homeLayout/public.ts');

const FOTO = 'https://m.media-amazon.com/images/I/71abc.jpg'; const AMZ = 'amazon-b0prueba01', EB = 'ebay-1';
const base = { description: 'Texto propio de la ficha.', currency: 'EUR', inStock: true, pros: ['Ventaja propia'], cons: [], status: 'active' };
const HIST = [{ date: '2026-11-07', price: 77.77 }];
const amazon = (o = {}) => ({ ...base, id: AMZ, slug: AMZ, title: 'Cámara compacta Uno con descuento del 20 %', category: 'Fotografía y vídeo', price: 77.77, image: FOTO, gallery: [FOTO, 'https://images-eu.ssl-images-amazon.com/images/I/2.jpg'], network: 'amazon', merchant: 'Amazon', asin: 'B0PRUEBA01', affiliateUrl: 'https://www.amazon.es/dp/B0PRUEBA01?tag=tradylor-21', priceHistory: HIST, ...o });
const ebay = (o = {}) => ({ ...base, id: EB, slug: EB, title: 'Altavoz Dos', category: 'Sonido', price: 33.33, image: 'https://i.ebayimg.com/x.jpg', network: 'ebay', merchant: 'eBay', affiliateUrl: 'https://www.ebay.es/itm/110000000001', ...o });
const poner = (...l) => writeCatalog(dir, l);
const disco = () => { const j = JSON.parse(fs.readFileSync(path.join(dir, 'products.json'), 'utf8')); return Array.isArray(j) ? j : j.products; };
const src = (f) => fs.readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');
const ocultando = (fn) => { process.env.AMAZON_IMAGENES_OCULTAS = 'true'; try { return fn(); } finally { delete process.env.AMAZON_IMAGENES_OCULTAS; } };

test('historial: una visita a una ficha de Amazon no anota su precio antiguo ni borra lo guardado; en eBay sí se anota', async () => {
  poner(amazon(), ebay());
  assert.equal(historial.recordPricePoint(AMZ, 77.77), false);
  assert.equal(historial.recordPricePoint(EB, 33.33), true);
  await historial.flushPriceHistory();
  assert.deepEqual(disco().find((p) => p.id === AMZ).priceHistory, HIST);
  assert.equal(disco().find((p) => p.id === EB).priceHistory.length, 1);
});

test('Mi Radar: con aviso de precio y de stock a la vez, la bajada se avisa UNA vez; el stock sigue avisando y cambiar el objetivo rearma', async () => {
  poner(ebay({ pricing: { stockStatus: 'En stock' } })); enviados.length = 0;
  const u = auth.registerRadarUser({ email: 'a@example.com', password: 'Clave-segura-123', name: 'a', verified: true });
  radar.addProduct(u.id, { id: EB, title: 'Altavoz Dos', price: '', image: '', buyUrl: '/x', store: 'ebay', dateAdded: new Date().toISOString(), targetPrice: 40, notifyPriceDrop: true, notifyStock: true, priceAlert: { status: 'armed', lastInStock: true } });
  for (let i = 0; i < 4; i++) await vigilante.runPriceAlertCheck();
  assert.equal(enviados.length, 1, 'cuatro revisiones, un correo');
  assert.match(enviados[0].subject, /Bajó de precio/);
  const f = path.join(dir, 'radar-data.json'); const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  d[u.id].projects.flatMap((p) => p.products).find((p) => p.id === EB).priceAlert.lastInStock = false; fs.writeFileSync(f, JSON.stringify(d));
  await vigilante.runPriceAlertCheck();
  assert.equal(enviados.length, 2); assert.match(enviados[1].subject, /En stock de nuevo/);
  radar.updateProductAlert(u.id, EB, { targetPrice: 35 });
  await vigilante.runPriceAlertCheck(); await vigilante.runPriceAlertCheck();
  assert.equal(enviados.length, 3, 'objetivo nuevo: un aviso más');
});

test('compartir: el mensaje de Amazon es neutro en los 9 idiomas y en todos los canales; el de otras tiendas no cambia', () => {
  const PROMO = /preci|prezo|preu|prezio|price|prix|preis|prezz|preço|calidad|qualit|histor|compar|top/i;
  for (const l of S.SHARE_LANG_CODES) for (const c of ['whatsapp', 'telegram', 'x', 'facebook', 'reddit', 'pinterest', 'email', 'native']) {
    const t = S.buildShareText(c, { productId: AMZ, title: 'Cámara', category: 'Foto' }, 'https://treidilor.com/producto/x', l);
    assert.doesNotMatch(t.replace(/https:\S+/, ''), PROMO, `${l}/${c}`); assert.match(t, /treidilor\.com\/producto\/x/);
  }
  assert.match(S.buildShareText('email', { productId: EB, title: 'A' }, 'https://x', 'es'), /comparar precios/);
  assert.doesNotMatch(S.buildShareText('email', { productId: 'otro-slug', title: 'A', amazon: true }, 'https://x', 'es'), /precio/);
});

test('correo de compartir: sin imagen la tarjeta no deja hueco; con imagen es la de siempre; la ruta quita imagen y ofertas del título en Amazon', () => {
  const c = { message: 'm', title: 't', category: 'c', ctaUrl: 'https://treidilor.com/producto/x', lang: 'es' };
  const sin = SE.buildShareEmailDocument(c); assert.doesNotMatch(sin, /<img|class="tz-img"|class="tz-gap"|undefined/);
  assert.match(SE.buildShareEmailDocument({ ...c, imageUrl: 'https://i.ebayimg.com/x.jpg' }), /class="tz-img"[\s\S]*<img src="https:\/\/i\.ebayimg\.com\/x\.jpg"[\s\S]*class="tz-gap"/);
  for (const f of ['pages/api/share/email.ts', 'pages/share/[id].astro']) { const s = src(f); assert.match(s, /deAmazon = precioOculto\(product\)/); assert.match(s, /deAmazon \? undefined : /); assert.match(s, /deAmazon \? recortarClausulas/); assert.match(s, /amazon: deAmazon/); }
});

test('tarjeta que se copia: de Amazon sólo título sin oferta, categoría y enlace; eBay completa', async () => {
  poner(amazon(), ebay());
  const pedir = async (id) => (await card.GET({ request: new Request(`http://localhost/api/share/card?productId=${id}`) })).json();
  const a = await pedir(AMZ); assert.equal(a.image, ''); assert.deepEqual(a.pros, []); assert.doesNotMatch(JSON.stringify(a), /media-amazon|20 %|descuento/);
  assert.match(a.title, /^Cámara compacta Uno$/); assert.match(a.url, /treidilor\.com\/producto\/amazon-b0prueba01/);
  const e = await pedir(EB); assert.match(e.image, /ebayimg/); assert.deepEqual(e.pros, ['Ventaja propia']);
});

test('aviso de clic a un servicio externo: de Amazon sólo identifica la ficha; la salida y la etiqueta no cambian', async () => {
  poner(amazon(), ebay()); enviados.length = 0;
  const salir = (id) => redirect.GET({ url: new URL(`http://localhost/api/redirect?id=${id}&src=ficha`), request: new Request('http://localhost/', { headers: { 'user-agent': 'Mozilla/5.0' } }) });
  const r = await salir(AMZ); await salir(EB); await new Promise((x) => setTimeout(x, 20));
  assert.equal(r.status, 302); assert.match(r.headers.get('Location'), /amazon\.es\/.*tag=tradylor-21/);
  const a = enviados.find((x) => x.id === AMZ); assert.deepEqual(Object.keys(a).sort(), ['clickedAt', 'event', 'id', 'slug', 'source']);
  const e = enviados.find((x) => x.id === EB); assert.equal(e.referencePrice, 33.33); assert.equal(e.title, 'Altavoz Dos'); assert.equal(e.source, 'ficha');
});

test('imágenes: apagado no cambia nada; encendido no publica ninguna de Amazon, pone la ilustración de su categoría y conserva los originales', () => {
  poner(amazon(), ebay()); const antes = fs.readFileSync(path.join(dir, 'products.json'), 'utf8');
  const leer = () => catalogo.getCatalogProducts();
  const a0 = leer().find((p) => p.id === AMZ); assert.equal(a0.image, FOTO); assert.equal(a0.gallery.length, 2);
  fs.utimesSync(path.join(dir, 'products.json'), new Date(), new Date(Date.now() + 5000)); // la caché se renueva: en producción la variable exige reiniciar
  ocultando(() => {
    const l = leer(); const a = l.find((p) => p.id === AMZ);
    assert.equal(a.image, '/ilustraciones/producto-foto.svg'); assert.deepEqual(a.gallery, []);
    assert.doesNotMatch(JSON.stringify(l), /media-amazon|ssl-images-amazon/);
    assert.match(l.find((p) => p.id === EB).image, /ebayimg/);
    assert.equal(catalogo.getCatalogProductsInterno().find((p) => p.id === AMZ).image, FOTO, 'el original sigue en la lectura interna');
  });
  assert.equal(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), antes);
  for (const c of ['Fotografía y vídeo', 'Sonido', 'Gaming', 'Informática', 'Hogar', undefined]) assert.ok(fs.existsSync(new URL(`../../public${A.ilustracionDeCategoria(c)}`, import.meta.url)), String(c));
});

test('imágenes: las historias pierden sólo las pantallas de Amazon y la API de alertas no devuelve sus imágenes guardadas', async () => {
  const st = [{ id: 's', name: 'S', status: 'publicada', screens: [{ image: FOTO, title: 'Uno', duration: 5 }, { image: 'https://i.ebayimg.com/x.jpg', title: 'Dos', duration: 5 }] }];
  const fuentes = { products: new Map(), categories: new Map(), sections: new Map(), retiredIds: new Set() };
  assert.equal(publicStories(st, fuentes, () => true)[0].screens.length, 2);
  assert.deepEqual(ocultando(() => publicStories(st, fuentes, () => true))[0].screens.map((x) => x.title), ['Dos']);
  const u = auth.registerRadarUser({ email: 'b@example.com', password: 'Clave-segura-123', name: 'b', verified: true });
  const f = path.join(dir, 'price-alert-center.json');
  fs.writeFileSync(f, JSON.stringify({ version: 1, alerts: [{ id: 'al', userId: u.id, productId: AMZ, productTitle: 'T', productImage: FOTO, targetPrice: 5, active: true, status: 'watching', createdAt: '2026-12-01', updatedAt: '2026-12-01' }], notifications: [{ id: 'n', userId: u.id, kind: 'target_met', productId: AMZ, title: 'T', image: FOTO, createdAt: '2026-12-01', dedupeKey: 'k', email: { status: 'sent' } }], prefs: {}, visits: {}, runs: [] }));
  const antes = fs.readFileSync(f, 'utf8');
  const pedir = async () => (await alertas.GET({ request: new Request('http://localhost/api', { headers: { Cookie: `${auth.SESSION_COOKIE_NAME}=${auth.radarSessionValue(auth.findRadarUserById(u.id))}` } }) })).text();
  assert.match(await pedir(), /media-amazon/);
  process.env.AMAZON_IMAGENES_OCULTAS = 'true';
  try { assert.doesNotMatch(await pedir(), /media-amazon/); } finally { delete process.env.AMAZON_IMAGENES_OCULTAS; }
  assert.equal(fs.readFileSync(f, 'utf8'), antes, 'lo guardado no cambia');
});

test('navegador: Mi Radar sólo sustituye la imagen si la página lo indica, y no queda ningún contador sin definir', () => {
  assert.equal(A.imagenGuardada(FOTO), FOTO);
  globalThis.document = { documentElement: { dataset: { imagenesAmazon: 'ocultas' } } };
  try { assert.match(A.imagenGuardada(FOTO), /^\/ilustraciones\//); assert.equal(A.imagenGuardada('https://i.ebayimg.com/x.jpg'), 'https://i.ebayimg.com/x.jpg'); } finally { delete globalThis.document; }
  const s = src('pages/mi-radar.astro');
  for (const v of ['profilesCountEl', 'comparisonsCountEl', 'aichatsCountEl']) assert.match(s, new RegExp(`const ${v} = `));
});
