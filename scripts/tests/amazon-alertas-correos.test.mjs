// Amazon Compliance 02: ninguna alerta de una ficha de Amazon se crea, se reactiva ni se ejecuta (centro, Mi Radar, sincronización y APIs), las
// existentes se conservan; interruptor global reversible; y los correos de carrito y recordatorio no llevan contenido promocional de Amazon.
// Datos sintéticos aislados. El correo se simula sustituyendo `fetch` (webhook ficticio): ningún SMTP, ninguna red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, writeCatalog, mockFetch } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-amazon-02-');
for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'PRICE_ALERTS_ENABLED', 'PRICE_DROP_VISITS_ENABLED']) delete process.env[k];
const HOOK = 'https://correo.invalid/simulado';
for (const k of ['N8N_PRICE_ALERT_WEBHOOK_URL', 'N8N_REMINDER_WEBHOOK_URL', 'N8N_CART_WEBHOOK_URL']) process.env[k] = HOOK;
const correos = [];
mockFetch(async (url, init) => {
  assert.equal(String(url), HOOK, 'sólo se admite el transporte simulado');
  correos.push(JSON.parse(init.body));
  return new Response('{}');
});

const center = await import('../../src/lib/priceAlertCenter.ts');
const auth = await import('../../src/lib/radarAuth.ts');
const radar = await import('../../src/lib/radarStore.ts');
const worker = await import('../../src/lib/priceAlerts.ts');
const marketing = await import('../../src/lib/marketingEmail.ts');
const avisos = await import('../../src/lib/reminders.ts');
const api = {
  index: await import('../../src/pages/api/alertas-precio/index.ts'),
  id: await import('../../src/pages/api/alertas-precio/[id].ts'),
  radarAlert: await import('../../src/pages/api/radar/alert.ts'),
  radar: await import('../../src/pages/api/radar/index.ts'),
};

const AMZ = 'amazon-b0prueba01', EB = 'ebay-1';
const base = { description: 'd', category: 'Audio', currency: 'EUR', inStock: true, pros: [], cons: [], status: 'active' };
const amazon = (over = {}) => ({ ...base, id: AMZ, slug: AMZ, title: 'Auriculares Uno', price: 77.77, image: 'https://m.media-amazon.com/images/I/x.jpg', network: 'amazon', merchant: 'Amazon', asin: 'B0PRUEBA01', sourceId: 'B0PRUEBA01', affiliateUrl: 'https://www.amazon.es/dp/B0PRUEBA01?tag=tradylor-21', ...over });
const ebay = (over = {}) => ({ ...base, id: EB, slug: EB, title: 'Altavoz Dos', price: 33.33, image: 'https://i.ebayimg.com/x.jpg', network: 'ebay', merchant: 'eBay', sourceId: '110000000001', affiliateUrl: 'https://www.ebay.es/itm/110000000001', ...over });
const poner = (...l) => writeCatalog(dir, l);
const CENTRO = path.join(dir, 'price-alert-center.json');
const centro = () => JSON.parse(fs.readFileSync(CENTRO, 'utf8'));
let n = 0;
const persona = () => auth.registerRadarUser({ email: `p${++n}@example.com`, password: 'Clave-segura-123', name: `p${n}`, verified: true });
const cookie = (u) => `${auth.SESSION_COOKIE_NAME}=${auth.radarSessionValue(auth.findRadarUserById(u.id))}`;
const pedir = (mod, metodo, u, body, id) => mod[metodo]({ request: new Request('http://localhost/api', { method: metodo, headers: { 'Content-Type': 'application/json', Cookie: cookie(u) }, body: body && JSON.stringify(body) }), params: { id } });
const guardado = (id, over = {}) => ({ id, title: `Guardado ${id}`, price: '', image: '', buyUrl: `/checkout/${id}`, store: 'amazon', dateAdded: new Date().toISOString(), ...over });
const enRadar = (u, id) => radar.getRadar(u.id).projects.flatMap((p) => p.products).find((p) => p.id === id);
const conPausa = async (fn) => { process.env.PRICE_ALERTS_ENABLED = 'false'; try { return await fn(); } finally { delete process.env.PRICE_ALERTS_ENABLED; } };
/** Alerta del centro anterior al bloqueo: se escribe como quedó guardada en su día. */
const sembrar = (u, productId, over = {}) => {
  const a = { id: `al-${++n}`, userId: u.id, productId, productTitle: 'T', productImage: '', targetPrice: 999, includeShipping: false, active: true, status: 'watching', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...over };
  const s = fs.existsSync(CENTRO) ? centro() : { version: 1, alerts: [], notifications: [], prefs: {}, visits: {}, runs: [] };
  s.alerts.push(a); fs.writeFileSync(CENTRO, JSON.stringify(s));
  return a;
};

test('centro: no se puede crear una alerta de Amazon (servicio y API) y no se escribe nada; en eBay sí', async () => {
  poner(amazon(), ebay()); fs.rmSync(CENTRO, { force: true });
  const u = persona();
  assert.throws(() => center.createAlert(u.id, { productId: AMZ, targetPrice: 5 }), (e) => e.code === 'alertas_no_disponibles_amazon');
  const r = await pedir(api.index, 'POST', u, { productId: AMZ, targetPrice: 5 });
  assert.equal(r.status, 400);
  assert.match((await r.json()).message, /no están disponibles para productos de Amazon/);
  assert.equal(fs.existsSync(CENTRO), false);
  assert.equal((await pedir(api.index, 'POST', u, { productId: EB, targetPrice: 5 })).status, 201);
});

test('centro: la alerta de Amazon que ya existía no se ejecuta ni se toca; no se puede reactivar, sí pausar y eliminar', async () => {
  poner(amazon(), ebay()); fs.rmSync(CENTRO, { force: true }); correos.length = 0;
  const u = persona();
  const vieja = sembrar(u, AMZ), pausada = sembrar(u, AMZ, { active: false }), borrada = sembrar(u, 'amazon-b0retirada');
  const testigo = sembrar(u, EB);
  const enviados = [];
  const run = await center.evaluateAlerts({ mailer: async (m) => { enviados.push(m); return true; } });
  assert.equal(run.alertsChecked, 1, 'sólo la de eBay');
  assert.equal(run.targetsMet, 1);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].subject, /Altavoz Dos/);
  for (const a of [vieja, pausada, borrada]) assert.deepEqual(centro().alerts.find((x) => x.id === a.id), a, 'registro idéntico');
  assert.equal(centro().alerts.find((x) => x.id === testigo.id).status, 'met');
  for (const patch of [{ active: true }, { targetPrice: 1 }, { includeShipping: true }]) {
    const r = await pedir(api.id, 'PATCH', u, patch, pausada.id);
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.equal((await r.json()).error, 'alertas_no_disponibles_amazon');
  }
  assert.deepEqual(centro().alerts.find((x) => x.id === pausada.id), pausada);
  assert.equal((await pedir(api.id, 'PATCH', u, { active: false }, vieja.id)).status, 200);
  assert.equal((await pedir(api.id, 'DELETE', u, undefined, vieja.id)).status, 200);
});

test('centro: la API no devuelve ningún importe de Amazon, ni siquiera de avisos antiguos', async () => {
  poner(amazon(), ebay()); fs.rmSync(CENTRO, { force: true });
  const u = persona();
  sembrar(u, AMZ, { status: 'met', metAt: '2026-12-02T00:00:00.000Z', metPrice: 71.11, targetPrice: 80 });
  sembrar(u, EB);
  const s = centro();
  s.notifications.push({ id: 'nt-1', userId: u.id, kind: 'price_drop', productId: AMZ, title: 'T', image: '', oldPrice: 88.88, newPrice: 71.11, pct: 20, createdAt: '2026-12-02T00:00:00.000Z', dedupeKey: 'k', email: { status: 'sent' } });
  fs.writeFileSync(CENTRO, JSON.stringify(s));
  const j = await (await pedir(api.index, 'GET', u)).json();
  assert.doesNotMatch(JSON.stringify(j), /71\.11|88\.88|77\.77/);
  assert.equal(j.alerts.find((a) => a.productId === AMZ).restricted, true);
  assert.equal(j.notifications.length, 1, 'el aviso se conserva');
  assert.equal(j.alerts.find((a) => a.productId === EB).current.price, 33.33);
});

test('bajadas de productos visitados: ni se registra la visita ni se avisa de una ficha de Amazon', async () => {
  process.env.PRICE_DROP_VISITS_ENABLED = 'true';
  try {
    const señal = (k) => ({ extra: { refresh: { lastVerifiedAt: new Date().toISOString() }, priceSignal: { offerKey: k, contextKey: 'k', previousPrice: 100, price: 20, currency: 'EUR', detectedAt: new Date(Date.now() + 5000).toISOString(), expiresAt: new Date(Date.now() + 864e5).toISOString() } }, price: 20 });
    poner(amazon(señal('amazon:b0prueba01')), ebay(señal('ebay:110000000001'))); fs.rmSync(CENTRO, { force: true });
    const u = persona();
    assert.equal(center.recordVisit(u.id, AMZ, 'x'), false);
    assert.equal(center.recordVisit(u.id, EB, 'x'), true);
    const s = centro(); s.visits[u.id][AMZ] = { ...s.visits[u.id][EB], productId: AMZ }; fs.writeFileSync(CENTRO, JSON.stringify(s)); // visita antigua
    const run = await center.evaluateAlerts({ mailer: async () => true });
    assert.equal(run.dropsFound, 1);
    assert.deepEqual(center.listNotifications(u.id).map((x) => x.productId), [EB]);
  } finally { delete process.env.PRICE_DROP_VISITS_ENABLED; }
});

test('Mi Radar: precio objetivo y aviso de stock rechazados en Amazon; quitar sí se puede; eBay igual que antes', async () => {
  poner(amazon(), ebay());
  const u = persona();
  radar.addProduct(u.id, guardado(AMZ)); radar.addProduct(u.id, guardado(EB));
  for (const b of [{ targetPrice: 5 }, { notifyStock: true }, { notifyPriceDrop: true }]) {
    const r = await pedir(api.radarAlert, 'PUT', u, { productId: AMZ, ...b });
    assert.equal(r.status, 400, JSON.stringify(b));
    assert.match((await r.json()).message, /Amazon/);
  }
  assert.equal(enRadar(u, AMZ).targetPrice, undefined);
  assert.equal((await pedir(api.radarAlert, 'PUT', u, { productId: AMZ, clear: true })).status, 200);
  assert.equal((await pedir(api.radarAlert, 'PUT', u, { productId: EB, targetPrice: 5, notifyStock: true })).status, 200);
  assert.equal(enRadar(u, EB).targetPrice, 5);
});

test('Mi Radar · sincronización: no sirve para colar una alerta de Amazon, conserva la que hubiera y respeta desactivarla', async () => {
  poner(amazon(), ebay());
  const u = persona();
  const alerta = { targetPrice: 5, notifyPriceDrop: true, notifyStock: true, priceAlert: { status: 'armed' } };
  const sync = async (...products) => { const r = await pedir(api.radar, 'POST', u, { projects: [{ id: 'general', name: 'General', products }] }); assert.equal(r.status, 200); };
  await sync(guardado(AMZ, alerta), guardado('amazon-b0retirada', alerta), guardado('suelto', { ...alerta, buyUrl: 'https://www.amazon.es/dp/B0PRUEBA01' }), guardado(EB, alerta));
  for (const id of [AMZ, 'amazon-b0retirada', 'suelto']) {
    const p = enRadar(u, id);
    assert.ok(p, `${id} sigue guardado`);
    for (const k of Object.keys(alerta)) assert.equal(p[k], undefined, `${id}.${k}`);
  }
  assert.equal(enRadar(u, EB).targetPrice, 5, 'eBay se sincroniza igual que antes');

  const f = path.join(dir, fs.readdirSync(dir).find((x) => /^radar.*data.*\.json$/.test(x) || x === 'radar.json'));
  const todo = JSON.parse(fs.readFileSync(f, 'utf8'));
  Object.assign(todo[u.id].projects[0].products.find((p) => p.id === AMZ), { ...alerta, targetPrice: 50 }); // alerta anterior al bloqueo
  fs.writeFileSync(f, JSON.stringify(todo));
  await sync(guardado(AMZ, { ...alerta, targetPrice: 9 }));
  assert.equal(enRadar(u, AMZ).targetPrice, 50, 'vale la de la nube, no la enviada');
  await sync(guardado(AMZ, { ...alerta, notifyPriceDrop: false, notifyStock: false }));
  assert.equal(enRadar(u, AMZ).notifyPriceDrop, false);
  assert.equal(enRadar(u, AMZ).notifyStock, false);
  assert.equal(enRadar(u, AMZ).targetPrice, 50);
});

test('Mi Radar · vigilante: la alerta de Amazon guardada no se comprueba ni avisa (precio y stock); la de eBay sí', async () => {
  poner(ebay(), ebay({ id: AMZ, slug: AMZ, network: 'awin' }));
  const u = persona();
  for (const id of [AMZ, EB]) radar.addProduct(u.id, guardado(id, { targetPrice: 900, notifyPriceDrop: true, notifyStock: true, priceAlert: { status: 'armed', lastInStock: false } }));
  poner(amazon(), ebay()); correos.length = 0;
  const antes = JSON.stringify(enRadar(u, AMZ));
  assert.equal(await worker.runPriceAlertCheck(), 1);
  assert.deepEqual(correos.map((c) => c.productId), [EB]);
  assert.equal(JSON.stringify(enRadar(u, AMZ)), antes);
  assert.equal(enRadar(u, EB).priceAlert.status, 'triggered');
});

test('interruptor global: apagado no crea, no comprueba y no escribe; conserva todo; al volver funciona igual', async () => {
  poner(amazon(), ebay()); fs.rmSync(CENTRO, { force: true }); correos.length = 0;
  const u = persona();
  sembrar(u, EB);
  radar.addProduct(u.id, guardado(EB, { targetPrice: 900, notifyPriceDrop: true, priceAlert: { status: 'armed' } }));
  const antes = fs.readFileSync(CENTRO, 'utf8');
  await conPausa(async () => {
    const run = await center.evaluateAlerts({ mailer: async () => true });
    assert.equal(run.alertsChecked, 0);
    const r = await pedir(api.index, 'POST', u, { productId: EB, targetPrice: 5 });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, 'alertas_pausadas');
    assert.equal((await pedir(api.radarAlert, 'PUT', u, { productId: EB, targetPrice: 5 })).status, 400);
    assert.equal((await pedir(api.radarAlert, 'PUT', u, { productId: EB, notifyStock: true })).status, 200, 'el aviso de stock no es una alerta de precio');
    assert.equal((await (await pedir(api.index, 'GET', u)).json()).paused, true);
    await worker.runPriceAlertCheck();
    assert.equal(correos.length, 0);
    assert.notEqual(enRadar(u, EB).priceAlert.status, 'triggered');
    assert.equal(enRadar(u, EB).priceAlert.lastPrice, undefined, 'tampoco se anota el precio');
    assert.equal(fs.readFileSync(CENTRO, 'utf8'), antes, 'el almacén no cambia');
  });
  for (const v of ['', 'true', '1']) { process.env.PRICE_ALERTS_ENABLED = v; assert.equal((await (await pedir(api.index, 'GET', u)).json()).paused, false, `«${v}»`); }
  delete process.env.PRICE_ALERTS_ENABLED;
  assert.equal((await center.evaluateAlerts({ mailer: async () => true })).targetsMet, 1);
  await worker.runPriceAlertCheck();
  assert.equal(correos.filter((c) => c.to === u.email).length, 1);
});

const salida = (productId, title) => ({ productId, title, timestamp: Date.now(), status: 'pending' });
const SIN_AMAZON = /amazon|77[.,]77|Auriculares Uno/i;

test('correo de carrito: los productos de Amazon no aparecen; los demás, completos y bien contados', async () => {
  poner(amazon(), ebay()); correos.length = 0;
  const u = persona();
  assert.equal(await marketing.sendCartRecoveryEmail(u, [salida(AMZ, 'Auriculares Uno'), salida(EB, 'Altavoz Dos'), salida('amazon-b0retirada', 'Auriculares Uno')]), true);
  const [c] = correos;
  assert.equal(c.to, u.email);
  assert.doesNotMatch(JSON.stringify(c), SIN_AMAZON);
  assert.match(c.subject, /^🛒 Tu producto te espera/u);
  assert.match(c.html, />1<\/strong> producto sin terminar/);
  assert.match(c.html, /33\.33 €/);
  assert.match(c.html, /i\.ebayimg\.com/);
  assert.match(c.html, /api\/redirect\?id=ebay-1&src=cart-reminder/);
});

test('correo de carrito: sólo con productos de Amazon no se manda nada ni se cuenta como enviado', async () => {
  poner(amazon(), ebay()); correos.length = 0;
  const u = persona();
  assert.equal(await marketing.sendCartRecoveryEmail(u, [salida(AMZ, 'Auriculares Uno')]), false);
  assert.equal(correos.length, 0);
  assert.equal(auth.findRadarUserById(u.id).cartReminder, undefined);
});

test('recordatorio pedido por la persona: en Amazon llega sin imagen, precio, oferta ni invitación a comprar; en eBay no cambia', async () => {
  poner(amazon(), ebay()); correos.length = 0;
  const u = persona();
  const aviso = (id, productId, title) => ({ id, productId, title, remindAt: Date.now() - 1000, reason: 'Otro', reasonNote: 'mi nota', status: 'scheduled', createdAt: new Date().toISOString() });
  radar.syncRadar(u.id, { projects: [], reminders: [aviso('r1', AMZ, 'Auriculares Uno con descuento del 20 %'), aviso('r2', EB, 'Altavoz Dos')] });
  await avisos.dispatchDueReminders();
  const de = (id) => correos.find((c) => c.reminderId === id);
  assert.equal(correos.length, 2);
  const a = de('r1');
  assert.doesNotMatch(JSON.stringify(a), /amazon\.|media-amazon|<img|77[.,]77|20 %|descuento|historial de precio|retomar la compra|api\/redirect|Sin imagen/i);
  assert.match(a.subject, /Auriculares Uno/);
  assert.match(a.html, /mi nota/);
  assert.match(a.html, /\/p\/amazon-b0prueba01/, 'enlaza a la ficha de Treidilor');
  const e = de('r2');
  assert.match(e.html, /i\.ebayimg\.com/);
  assert.match(e.html, /historial de precio/);
  assert.match(e.html, /retomar la compra/);
});
