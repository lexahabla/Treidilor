// Reintentos de avisos: sólo si consta que no salieron, con espera creciente y sin duplicados. SMTP y webhook LOCALES de mentira: no sale ningún correo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { setupIsolatedData, writeCatalog } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-avisos-');
for (const k of ['error', 'warn', 'log']) console[k] = () => {};
/** SMTP mínimo. modo: ok · 451 · 550 · 535 · corte (recibe el mensaje entero y cuelga sin responder). */
let modo = 'ok'; const recibidos = [];
const smtp = net.createServer((s) => { let datos = false, m = ''; s.on('error', () => {}); s.write('220 prueba\r\n'); s.on('data', (b) => { const t = b.toString(); if (datos) { m += t; if (m.endsWith('\r\n.\r\n')) { datos = false; if (modo === 'corte') { recibidos.push(m); s.destroy(); return; } recibidos.push(m); s.write('250 ok\r\n'); } return; } for (const l of t.split('\r\n').filter(Boolean)) { if (/^EHLO/.test(l)) s.write('250-prueba\r\n250 AUTH PLAIN\r\n'); else if (/^AUTH/.test(l)) s.write(modo === '535' ? '535 clave\r\n' : '235 ok\r\n'); else if (/^MAIL/.test(l)) s.write('250 ok\r\n'); else if (/^RCPT/.test(l)) s.write(modo === '451' ? '451 luego\r\n' : modo === '550' ? '550 no existe\r\n' : '250 ok\r\n'); else if (/^DATA/.test(l)) { datos = true; m = ''; s.write('354 dime\r\n'); } else if (/^QUIT/.test(l)) s.end('221 adios\r\n'); else s.write('250 ok\r\n'); } }); });
let estadoWeb = 200; const webhooks = []; const web = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => { webhooks.push(JSON.parse(b)); r.statusCode = estadoWeb; r.end(); }); });
await new Promise((r) => smtp.listen(0, '127.0.0.1', r)); await new Promise((r) => web.listen(0, '127.0.0.1', r));
test.after(() => { smtp.close(); web.close(); web.closeAllConnections?.(); });
const WEB = `http://127.0.0.1:${web.address().port}/`;
const conSmtp = (puerto = smtp.address().port) => Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(puerto), SMTP_USER: 'u', SMTP_PASS: 'clave-secreta' }); conSmtp();
const limpiar = (m = 'ok') => { modo = m; recibidos.length = 0; webhooks.length = 0; estadoWeb = 200; delete process.env.N8N_PRICE_ALERT_WEBHOOK_URL; delete process.env.N8N_REMINDER_WEBHOOK_URL; };

const E = await import('../../src/lib/envioAvisos.ts');
const A = await import('../../src/lib/radarAuth.ts');
const S = await import('../../src/lib/radarStore.ts');
const correo = { to: 'persona@ejemplo.invalid', subject: 's', html: '<p>h</p>', clave: 'abc' };

test('clasificación: 4xx, clave rechazada y sin conexión = temporal; 5xx = permanente; corte tras entregar = incierto', async () => {
  for (const [m, tipo] of [['451', 'temporal'], ['535', 'temporal'], ['550', 'permanente'], ['corte', 'incierto']]) { limpiar(m); const r = await E.enviarAviso(correo); assert.equal(r.ok, false); assert.equal(r.tipo, tipo, m); assert.doesNotMatch(JSON.stringify(r), /persona@|clave-secreta/); }
  conSmtp(1); assert.equal((await E.enviarAviso(correo)).tipo, 'temporal'); conSmtp(); limpiar(); assert.equal((await E.enviarAviso(correo)).ok, true); assert.match(recibidos[0], /Message-ID: <abc@treidilor\.com>/i);
});

test('el webhook sólo se usa si el correo no salió, y su respuesta cuenta', async () => {
  const w = { url: WEB, cuerpo: { x: 1 } };
  limpiar('corte'); await E.enviarAviso(correo, w); limpiarYNada(); limpiar('550'); await E.enviarAviso(correo, w); limpiarYNada();
  limpiar('451'); assert.equal((await E.enviarAviso(correo, w)).ok, true); assert.equal(webhooks[0].idempotencyKey, 'abc');
  for (const [http, tipo] of [[503, 'temporal'], [429, 'temporal'], [404, 'temporal'], [500, 'incierto']]) { limpiar('451'); estadoWeb = http; const r = await E.enviarAviso(correo, w); assert.equal(r.ok, false, `HTTP ${http}`); assert.equal(r.tipo, tipo, `HTTP ${http}`); }
  function limpiarYNada() { assert.equal(webhooks.length, 0); }
});

test('la espera crece y tiene tope', () => { assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => E.esperaReintentoMs(n) / 60_000), [10, 30, 90, 270, 360, 360]); });

/* ── Alertas de Mi Radar ── */
const producto = (x = {}) => ({ id: 'aw-1', slug: 'aw-1', title: 'Auriculares', price: 40, currency: 'EUR', network: 'awin', inStock: true, affiliateUrl: 'https://www.awin1.com/x', image: '/x.jpg', pros: [], cons: [], ...x });
const RADAR = path.join(dir, 'radar-data.json');
const usuario = A.registerRadarUser({ email: 'persona@ejemplo.invalid', password: 'Prueba-12345-larga', name: 'Persona', verified: true }).id;
async function radar({ stock = false } = {}) {
  S.deleteRadar(usuario); writeCatalog(dir, [producto()]);
  S.addProduct(usuario, { id: 'aw-1', title: 'Auriculares', price: '60 €', priceValue: 60, initialPrice: 60, store: 'awin', ...(stock ? { notifyPriceDrop: false, notifyStock: true, priceAlert: { status: 'armed', lastInStock: false } } : { targetPrice: 50, notifyPriceDrop: true }) });
  const abrir = () => JSON.parse(fs.readFileSync(RADAR, 'utf-8')), ficha = (d) => d[usuario].projects.flatMap((p) => p.products).find((p) => p.id === 'aw-1');
  return { leer: () => ficha(abrir()).priceAlert, escribir: (f) => { const d = abrir(); f(ficha(d)); fs.writeFileSync(RADAR, JSON.stringify(d)); } };
}
const vencer = (r) => r.escribir((p) => { p.priceAlert.envio.proximo = new Date(Date.now() - 1000).toISOString(); });
const P = await import('../../src/lib/priceAlerts.ts');

test('alerta de precio: un fallo temporal se repite una vez y no se duplica', async () => {
  limpiar('451'); const r = await radar(); assert.equal(await P.runPriceAlertCheck(), 0); let a = r.leer(); assert.equal(a.status, 'armed'); assert.equal(a.envio.intentos, 1); assert.ok(Date.parse(a.envio.proximo) > Date.now());
  limpiar(); assert.equal(await P.runPriceAlertCheck(), 0, 'todavía no toca'); assert.equal(recibidos.length, 0);
  vencer(r); assert.equal(await P.runPriceAlertCheck({ soloReintentos: true }), 1); assert.equal(recibidos.length, 1); a = r.leer(); assert.equal(a.status, 'triggered'); assert.equal(a.envio, undefined);
  await P.runPriceAlertCheck(); await P.runPriceAlertCheck({ soloReintentos: true }); assert.equal(recibidos.length, 1, 'un solo correo');
});

test('alerta de precio: rechazo definitivo o resultado desconocido no se repiten', async () => {
  for (const m of ['550', 'corte']) { limpiar(m); const r = await radar(); await P.runPriceAlertCheck(); const a = r.leer(); assert.equal(a.status, 'triggered', m); assert.equal(a.envio, undefined, m); limpiar(); await P.runPriceAlertCheck(); assert.equal(recibidos.length, 0, m); }
});

test('alerta de precio: al quinto fallo temporal se deja de insistir', async () => {
  limpiar('451'); const r = await radar(); for (let i = 0; i < 4; i++) { await P.runPriceAlertCheck(); assert.equal(r.leer().envio.intentos, i + 1); vencer(r); }
  await P.runPriceAlertCheck(); assert.equal(r.leer().envio, undefined); assert.equal(r.leer().status, 'triggered');
});

test('al repetir se usa el precio de ese momento: si ya no se cumple, no se envía', async () => {
  limpiar('451'); const r = await radar(); await P.runPriceAlertCheck(); vencer(r); limpiar(); writeCatalog(dir, [producto({ price: 90 })]); assert.equal(await P.runPriceAlertCheck({ soloReintentos: true }), 0); assert.equal(recibidos.length, 0); assert.equal(r.leer().status, 'armed'); assert.equal(r.leer().envio, undefined);
});

test('vuelta a stock: el fallo temporal no pierde el aviso', async () => {
  limpiar('451'); const r = await radar({ stock: true }); await P.runPriceAlertCheck(); assert.equal(r.leer().lastInStock, false); vencer(r); limpiar(); assert.equal(await P.runPriceAlertCheck(), 1); assert.equal(r.leer().lastInStock, true); await P.runPriceAlertCheck(); assert.equal(recibidos.length, 1);
});

/* ── Centro de alertas ── */
test('centro de alertas: repite el temporal con el precio vuelto a comprobar; ni duplica ni repite lo dudoso; Amazon nunca', async () => {
  const C = await import('../../src/lib/priceAlertCenter.ts'); const ARCH = path.join(dir, 'price-alert-center.json'); const T = Date.now(); const en = (min) => new Date(T + min * 60_000);
  const notas = () => JSON.parse(fs.readFileSync(ARCH, 'utf-8')).notifications; const sembrar = () => { writeCatalog(dir, [producto()]); fs.writeFileSync(ARCH, JSON.stringify({ version: 1, alerts: [{ id: 'a1', userId: usuario, productId: 'aw-1', productTitle: 'x', productImage: '', targetPrice: 50, includeShipping: false, active: true, status: 'watching', createdAt: en(-60).toISOString(), updatedAt: en(-60).toISOString() }], notifications: [], prefs: {}, visits: {}, runs: [] })); };
  let respuesta; const enviados = []; const mailer = async (p) => { enviados.push(p); return respuesta; };
  sembrar(); respuesta = { ok: false, tipo: 'temporal' }; await C.evaluateAlerts({ now: en(0), mailer }); assert.equal(notas()[0].email.status, 'failed'); assert.equal(notas()[0].email.intentos, 1);
  respuesta = { ok: true }; await C.evaluateAlerts({ now: en(5), mailer }); assert.equal(enviados.length, 1, 'espera'); writeCatalog(dir, [producto({ price: 45 })]);
  await C.evaluateAlerts({ now: en(11), mailer }); assert.equal(enviados.length, 2); assert.equal(enviados[0].clave, enviados[1].clave); assert.match(enviados[1].html, /45,00/); assert.equal(notas()[0].email.status, 'sent'); await C.evaluateAlerts({ now: en(60), mailer }); assert.equal(enviados.length, 2);
  for (const tipo of ['permanente', 'incierto']) { sembrar(); enviados.length = 0; respuesta = { ok: false, tipo }; await C.evaluateAlerts({ now: en(0), mailer }); await C.evaluateAlerts({ now: en(600), mailer }); assert.equal(enviados.length, 1, tipo); }
  sembrar(); enviados.length = 0; respuesta = false; await C.evaluateAlerts({ now: en(0), mailer }); writeCatalog(dir, [producto({ price: 99 })]); await C.evaluateAlerts({ now: en(11), mailer }); assert.equal(enviados.length, 1); assert.equal(notas()[0].email.reason, 'ya_no_vigente');
  sembrar(); enviados.length = 0; await C.evaluateAlerts({ now: en(0), mailer }); writeCatalog(dir, [producto({ network: 'amazon', affiliateUrl: 'https://www.amazon.es/dp/B0ABCDEFGH' })]); await C.evaluateAlerts({ now: en(11), mailer }); assert.equal(enviados.length, 1, 'Amazon no se avisa');
  // Proceso caído a mitad del envío: no se sabe si llegó, no se repite.
  sembrar(); enviados.length = 0; await C.evaluateAlerts({ now: en(0), mailer }); const d = JSON.parse(fs.readFileSync(ARCH, 'utf-8')); d.notifications[0].email = { status: 'sending', at: en(0).toISOString(), intentos: 1 }; fs.writeFileSync(ARCH, JSON.stringify(d)); await C.evaluateAlerts({ now: en(600), mailer }); assert.equal(enviados.length, 1);
});

/* ── Avisos con fecha ── */
test('avisos con fecha: temporal se reprograma con espera creciente; definitivo o dudoso se cierra; nunca dos correos', async () => {
  const { dispatchDueReminders } = await import('../../src/lib/reminders.ts'); const leer = () => JSON.parse(fs.readFileSync(RADAR, 'utf-8'))[usuario].reminders[0];
  const sembrar = () => { S.deleteRadar(usuario); S.addProduct(usuario, { id: 'aw-1', title: 'Auriculares' }); const d = JSON.parse(fs.readFileSync(RADAR, 'utf-8')); d[usuario].reminders = [{ id: 'r1', productId: 'aw-1', title: 'Auriculares', reason: 'Regalo', remindAt: Date.now() - 1000, status: 'scheduled', createdAt: Date.now() }]; fs.writeFileSync(RADAR, JSON.stringify(d)); };
  const yaToca = () => { const d = JSON.parse(fs.readFileSync(RADAR, 'utf-8')); d[usuario].reminders[0].remindAt = Date.now() - 1; fs.writeFileSync(RADAR, JSON.stringify(d)); };
  sembrar(); limpiar('451'); await dispatchDueReminders(); assert.equal(leer().status, 'scheduled'); const e1 = leer().remindAt - Date.now(); yaToca(); await dispatchDueReminders(); assert.ok(leer().remindAt - Date.now() > e1 * 2);
  yaToca(); limpiar(); await dispatchDueReminders(); assert.equal(leer().status, 'sent'); await dispatchDueReminders(); assert.equal(recibidos.length, 1);
  for (const m of ['550', 'corte']) { sembrar(); limpiar(m); await dispatchDueReminders(); assert.equal(leer().status, 'cancelled', m); assert.doesNotMatch(leer().lastError, /persona@/); }
  sembrar(); limpiar('451'); for (let i = 0; i < 5; i++) { yaToca(); await dispatchDueReminders(); } assert.equal(leer().status, 'cancelled');
});
