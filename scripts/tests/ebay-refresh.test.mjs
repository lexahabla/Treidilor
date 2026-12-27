// EBAY REFRESH 01: lectura, decisión, escritura, cuota, reinicios, simultaneidad, caducidad y simulación. eBay simulado: sin red real.
import pruebas, { describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { adminCookie, setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-ebay-refresh-');
const SECRETO = 'secreto-NO-DEBE-SALIR';
Object.assign(process.env, { EBAY_CLIENT_ID: 'cliente', EBAY_CLIENT_SECRET: SECRETO, EBAY_CAMPAIGN_ID: '5338000000' });
for (const k of ['EBAY_REFRESH_ENABLED', 'EBAY_CADUCIDAD_ENABLED', 'EBAY_REFRESH_HORAS', 'EBAY_REFRESH_PRESUPUESTO_DIARIO']) delete process.env[k];
const registro = []; for (const n of ['log', 'warn', 'error']) console[n] = (...a) => registro.push(a.map(String).join(' '));

const V = await import('../../src/lib/ebay/vigilancia.ts');
const C = await import('../../src/lib/ebay/cliente.ts');
const E = await import('../../src/lib/ebay/estado.ts');
const K = await import('../../src/lib/ebay/config.ts');
const X = await import('../../src/lib/ebay/caducidad.ts');
const catalogo = await import('../../src/lib/catalog.ts');

const RUTA = path.join(dir, 'products.json'), ESTADO = path.join(dir, 'ebay-vigilancia.json'), CERROJO = path.join(dir, 'ebay-refresh.lock');
const huella = (f) => (fs.existsSync(f) ? crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'sin');
const leer = () => JSON.parse(fs.readFileSync(RUTA, 'utf-8'));
const de = (id) => leer().find((p) => p.id === id);
const estado = () => JSON.parse(fs.readFileSync(ESTADO, 'utf-8'));
const H = 3_600_000, T0 = Date.parse('2026-12-26T10:00:00Z'); let t = T0; const reloj = () => new Date(t);

const anuncio = (n) => String(300000000000 + n);
const ficha = (n, x = {}) => ({ id: `eb-${n}`, slug: `eb-${n}`, title: `Cargador rápido modelo ${n}`, network: 'eBay', sourceId: anuncio(n), price: 20, originalPrice: 30, currency: 'EUR', inStock: true, category: 'cargadores', imageUrl: 'https://i.ebayimg.com/x.jpg', affiliateUrl: `https://www.ebay.es/itm/${anuncio(n)}?campid=5338000000`, summary: 'Texto editorial propio', pros: ['uno'], cons: ['dos'], rating: 4.9, reviewsCount: 900, badge: 'Mejor Valorado', conversion_score: 88, status: 'published', priceHistory: [{ date: '2026-12-01', price: 20 }], ...x });
const OTROS = [
  { id: 'am-1', slug: 'am-1', title: 'De Amazon', network: 'Amazon', price: 50, inStock: true, affiliateUrl: 'https://www.amazon.es/dp/B0AAAAAAAA', priceHistory: [{ date: '2026-12-01', price: 50 }] },
  { id: 'aw-1', slug: 'aw-1', title: 'De Awin', network: 'Awin', price: 70, inStock: true, affiliateUrl: 'https://www.awin1.com/x' },
];
const item = (n, x = {}) => ({ itemId: `v1|${anuncio(n)}|0`, title: `Cargador rápido modelo ${n}`, price: { value: '20.00', currency: 'EUR' }, estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'IN_STOCK' }], shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' } }], seller: { username: 'tienda' }, condition: 'Nuevo', ...x });
const agotado = { estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }] };

/** eBay simulado. `respuestas[n]` = campos distintos, { http, codigo } o 'corte'. */
function ebay(respuestas = {}, { permiso = 200, cuota = { limit: 5000, remaining: 4990 } } = {}) {
  const c = { anuncios: 0, permisos: 0, ids: [] };
  const buscar = async (url) => {
    const u = String(url), j = (b, status = 200, h = {}) => new Response(JSON.stringify(b), { status, headers: h });
    if (u.includes('oauth2')) { c.permisos++; return permiso === 200 ? j({ access_token: `permiso-${c.permisos}`, expires_in: 7200 }) : j({ error: 'x' }, permiso); }
    if (u.includes('rate_limit')) return cuota ? j({ rateLimits: [{ resources: [{ name: 'buy.browse', rates: [{ ...cuota, reset: new Date(t + 12 * H).toISOString() }] }] }] }) : j({}, 500);
    const n = Number(decodeURIComponent(u).match(/3\d{11}/)[0]) - 300000000000; c.anuncios++; c.ids.push(n);
    let r = respuestas[n] ?? respuestas['*'] ?? {}; if (typeof r === 'function') r = r(c, n);
    if (r === 'corte') throw new TypeError('fetch failed');
    if (r.http) return j({ errors: [{ errorId: r.codigo ?? 1, message: 'x' }] }, r.http, r.cabeceras ?? {});
    return j(item(n, r));
  };
  return { buscar, c };
}
function preparar(fichas, { activo = true } = {}) {
  t = T0; C.olvidarPermiso(); for (const f of [ESTADO, `${ESTADO}.bak`, CERROJO, path.join(dir, 'abastecimiento-circuito.lock')]) fs.rmSync(f, { force: true });
  fs.writeFileSync(RUTA, JSON.stringify([...fichas, ...OTROS], null, 2));
  if (activo) process.env.EBAY_REFRESH_ENABLED = 'true'; else delete process.env.EBAY_REFRESH_ENABLED;
  for (const k of ['EBAY_CADUCIDAD_ENABLED', 'EBAY_REFRESH_PRESUPUESTO_DIARIO']) delete process.env[k];
}
const pasar = (s, o = {}) => V.pasada({ modo: 'real', reloj, buscar: s.buscar, pausaMs: 0, ...o });
const uno = async (r, f = {}, o = {}) => { preparar([ficha(1, f)]); const s = ebay({ 1: r }); return { s, r: await pasar(s, o) }; };
/** Compara todo lo que NO son campos del motor, y los otros proveedores enteros. */
const intacto = (antes) => { const quita = (p) => { const q = { ...p }; for (const k of V.CAMPOS) delete q[k]; return q; }; const d = leer(); assert.deepEqual(d.map(quita), antes.map(quita)); assert.deepEqual(d.filter((p) => p.network !== 'eBay'), antes.filter((p) => p.network !== 'eBay')); };

// En serie: todos los casos comparten la misma carpeta de datos.
describe('eBay Refresh 01', { concurrency: 1 }, () => {
const test = pruebas;
pruebas.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('interruptores apagados por defecto: no ejecuta, no programa, no caduca y el catálogo sale igual', async () => {
  preparar([ficha(1)], { activo: false }); const s = ebay();
  const r = await pasar(s);
  assert.equal(r.ejecutada, false); assert.match(r.motivo, /EBAY_REFRESH_ENABLED/); assert.equal(s.c.anuncios, 0);
  V.startEbayRefreshScheduler(); assert.equal(V.programadorEbayIniciado(), false);
  const lista = [ficha(1)]; assert.equal(X.conCaducidadEbay(lista), lista, 'misma referencia');
  assert.equal(catalogo.getCatalogProducts().find((p) => p.id === 'eb-1').price, 20); assert.equal(fs.existsSync(ESTADO), false);
});

test('actualización correcta: precio, precio anterior declarado, envío e historial; sólo campos del motor', async () => {
  preparar([ficha(1)]); const antes = leer(); const s = ebay({ 1: { price: { value: '18.50', currency: 'EUR' }, shippingOptions: [{ shippingCost: { value: '3.99', currency: 'EUR' } }] } });
  const r = await pasar(s); const p = de('eb-1');
  assert.equal(r.fichas[0].resultado, 'actualizada'); assert.equal(p.price, 18.5); assert.equal(p.originalPrice, undefined, 'eBay no declara precio anterior');
  assert.equal(p.freeShipping, false); assert.equal(p.shippingInfo, 'Envío: 3,99 €'); assert.equal(p.priceHistory.at(-1).price, 18.5); assert.equal(p.lastPriceSync, reloj().toISOString());
  intacto(antes); const i = estado().items['eb-1']; assert.equal(i.ultimaConsultaOk, reloj().toISOString()); assert.equal(i.ultimaModificacion, reloj().toISOString()); assert.equal(i.cambios[0].antes.price, 20, 'guarda el valor anterior');
});

test('precio sin cambios: el catálogo no se reescribe; última consulta avanza y última modificación no', async () => {
  preparar([ficha(1)]); await pasar(ebay()); const h = huella(RUTA), mod = estado().items['eb-1'].ultimaModificacion;
  t += 4 * H; const r = await pasar(ebay()); assert.equal(r.fichas[0].resultado, 'sin_cambios'); assert.equal(r.escrituras, 0); assert.equal(huella(RUTA), h);
  const i = estado().items['eb-1']; assert.equal(i.ultimaConsultaOk, reloj().toISOString()); assert.equal(i.ultimaModificacion, mod);
});

test('idempotente: repetir la misma lectura no vuelve a escribir', async () => {
  preparar([ficha(1), ficha(2)]); const s = { '*': { price: { value: '15.00', currency: 'EUR' } } };
  await pasar(ebay(s)); const h = huella(RUTA); const r = await pasar(ebay(s), { todos: true }); assert.equal(r.fichas.length, 2); assert.equal(huella(RUTA), h);
});

test('agotado: se oculta sin borrar y vuelve solo cuando eBay lo repone', async () => {
  const { r } = await uno(agotado); assert.equal(r.fichas[0].resultado, 'agotado'); let p = de('eb-1');
  assert.equal(p.retirado.motivo, 'ebay_agotado'); assert.equal(p.retirado.por, 'ebay-refresh'); assert.equal(p.summary, 'Texto editorial propio');
  assert.equal(catalogo.getCatalogProducts().some((q) => q.id === 'eb-1'), false);
  t += 4 * H; const v = await pasar(ebay()); assert.equal(v.fichas[0].resultado, 'repuesta'); p = de('eb-1'); assert.equal(p.retirado, undefined); assert.equal(p.inStock, true);
});

test('disponibilidad sin indicar no es «agotado»', async () => { await uno({ estimatedAvailabilities: [] }); assert.equal(de('eb-1').retirado, undefined); assert.equal(de('eb-1').inStock, undefined); });

test('retirado: hace falta que eBay lo confirme dos veces; un 404 genérico no cuenta', async () => {
  const { r } = await uno({ http: 404, codigo: 11001 }); assert.equal(r.fichas[0].resultado, 'por_confirmar'); assert.equal(de('eb-1').retirado, undefined);
  t += 31 * 60_000; await pasar(ebay({ 1: { http: 404, codigo: 11001 } })); assert.equal(de('eb-1').retirado.motivo, 'ebay_anuncio_no_encontrado');
  await uno({ http: 404 }); t += 31 * 60_000; await pasar(ebay({ 1: { http: 404 } })); assert.equal(de('eb-1').retirado, undefined);
});

test('anuncio finalizado: se oculta', async () => { await uno({ itemEndDate: '2026-12-25T00:00:00Z' }); assert.equal(de('eb-1').retirado.motivo, 'ebay_anuncio_finalizado'); });

test('lo que retiró otra persona o proceso ni se consulta ni se repone', async () => {
  const { s } = await uno({}, { retirado: { motivo: 'manual', por: 'editor', en: '2026-12-01' } }); assert.equal(s.c.anuncios, 0); assert.equal(de('eb-1').retirado.por, 'editor');
});

for (const [nombre, cambio, motivo] of [
  ['vendedor', { seller: { username: 'otra' }, price: { value: '19.00', currency: 'EUR' } }, 'cambio_de_vendedor'],
  ['variante (grupo)', { primaryItemGroup: { itemGroupId: '9' }, price: { value: '19.00', currency: 'EUR' } }, 'cambio_de_variante'],
  ['estado', { condition: 'Usado', price: { value: '19.00', currency: 'EUR' } }, 'cambio_de_estado'],
  ['producto (número reutilizado)', { title: 'Zapatillas deportivas hombre', price: { value: '19.00', currency: 'EUR' } }, 'anuncio_reutilizado'],
  ['moneda', { price: { value: '19.00', currency: 'GBP' } }, 'moneda_inesperada'],
  ['moneda convertida', { price: { value: '19.00', currency: 'EUR', convertedFromCurrency: 'USD' } }, 'moneda_inesperada'],
]) test(`cambio de ${nombre}: no se aplica, se avisa y no renueva la vigencia`, async () => {
  preparar([ficha(1)]); await pasar(ebay()); const h = huella(RUTA), ok = estado().items['eb-1'].ultimaConsultaOk; t += 4 * H;
  const r = await pasar(ebay({ 1: cambio })); assert.equal(r.fichas[0].resultado, 'a_revisar'); assert.equal(huella(RUTA), h);
  const e = estado(); assert.equal(e.items['eb-1'].revision.motivo, motivo); assert.equal(e.items['eb-1'].ultimaConsultaOk, ok); assert.ok(e.avisos.some((a) => a.clave === 'revision:eb-1' && !a.resueltoEn));
});

test('variante concreta: si eBay devuelve otra, no se aplica', async () => {
  const { r } = await uno({ itemId: `v1|${anuncio(1)}|222` }, { sourceId: `v1|${anuncio(1)}|111` }); assert.match(r.fichas[0].detalle, /cambio_de_variante/); assert.equal(de('eb-1').price, 20);
});

test('una persona acepta el cambio de vendedor y se aplica en la siguiente comprobación; la variante no se puede aceptar', async () => {
  preparar([ficha(1)]); await pasar(ebay()); t += 4 * H; const otra = { seller: { username: 'otra' }, price: { value: '19.00', currency: 'EUR' } };
  await pasar(ebay({ 1: otra })); assert.equal(V.aceptarRevision('eb-1', reloj()), true); await pasar(ebay({ 1: otra })); assert.equal(de('eb-1').price, 19); assert.equal(estado().avisos.filter((a) => !a.resueltoEn).length, 0);
  t += 4 * H; await pasar(ebay({ 1: { ...otra, primaryItemGroup: { itemGroupId: '9' } } })); assert.equal(V.aceptarRevision('eb-1', reloj()), false);
});

test('más de un 50 % de diferencia: se confirma con otra lectura y después lo decide una persona', async () => {
  const caro = { price: { value: '45.00', currency: 'EUR' } }; const { r } = await uno(caro); assert.equal(r.fichas[0].resultado, 'por_confirmar');
  t += 31 * 60_000; const b = await pasar(ebay({ 1: caro })); assert.equal(b.fichas[0].resultado, 'a_revisar'); assert.equal(de('eb-1').price, 20);
  V.aceptarRevision('eb-1', reloj()); await pasar(ebay({ 1: caro })); assert.equal(de('eb-1').price, 45);
});

test('campos bloqueados y datos editoriales protegidos', async () => {
  preparar([ficha(1, { extra: { lockedFields: ['price'] }, title: 'Título escrito a mano', specs: { Material: 'metal' } })]); const antes = leer();
  await pasar(ebay({ 1: { price: { value: '18.00', currency: 'EUR' } } })); assert.equal(de('eb-1').price, 20); intacto(antes);
});

test('credenciales no válidas: para a la primera, avisa y espera; ninguna ficha cambia', async () => {
  preparar([ficha(1), ficha(2), ficha(3)]); const h = huella(RUTA), s = ebay({}, { permiso: 401 }); const r = await pasar(s);
  assert.match(r.motivo, /credenciales/); assert.equal(s.c.anuncios, 0); assert.equal(huella(RUTA), h); assert.equal(estado().corte.motivo, 'credenciales'); assert.ok(estado().avisos.some((a) => a.nivel === 'critico'));
  const otra = ebay(); t += 10 * 60_000; assert.match((await pasar(otra)).motivo, /en_pausa/); assert.equal(otra.c.permisos, 0, 'no insiste durante la pausa');
  t += 60 * 60_000; await pasar(ebay()); assert.equal(estado().corte, null); assert.equal(estado().avisos.filter((a) => !a.resueltoEn).length, 0);
});

test('HTTP 401: renueva el permiso una sola vez y continúa; si persiste, para', async () => {
  const { s, r } = await uno((c) => (c.anuncios === 1 ? { http: 401 } : {})); assert.equal(s.c.permisos, 2); assert.equal(r.fichas[0].resultado, 'actualizada');
  const b = await uno({ http: 401 }); assert.equal(b.s.c.anuncios, 2); assert.match(b.r.motivo, /credenciales/);
});

test('HTTP 403: para y no toca nada', async () => { const { r } = await uno({ http: 403 }); assert.match(r.motivo, /credenciales/); assert.equal(de('eb-1').price, 20); assert.equal(de('eb-1').retirado, undefined); });

test('HTTP 429: respeta Retry-After', async () => {
  const { r } = await uno({ http: 429, cabeceras: { 'retry-after': '7200' } }); assert.match(r.motivo, /cuota/); assert.equal(Date.parse(estado().corte.hasta) - t, 2 * H);
});

test('HTTP 500, 503 y cortes de red: no retiran; la espera crece y a los tres fallos seguidos se detiene', async () => {
  for (const f of [{ http: 500 }, { http: 503 }, 'corte']) {
    preparar(Array.from({ length: 9 }, (_, n) => ficha(n + 1))); const h = huella(RUTA), s = ebay({ '*': f }); const r = await pasar(s);
    assert.match(r.motivo, /conexion/); assert.ok(s.c.anuncios <= 5, `${s.c.anuncios} consultas`); assert.equal(huella(RUTA), h); const p1 = Date.parse(estado().corte.hasta) - t;
    t += p1 + 1; await pasar(ebay({ '*': f })); assert.ok(Date.parse(estado().corte.hasta) - t > p1, 'espera progresiva');
  }
});

test('un fallo aislado se reintenta más tarde y no frena a los demás', async () => {
  preparar([1, 2, 3, 4].map((n) => ficha(n))); await pasar(ebay({ 2: { http: 503 } })); const e = estado();
  assert.equal(e.corte, null); assert.equal(e.items['eb-2'].ultimaConsultaOk, null); assert.equal(e.items['eb-2'].fallos, 1); assert.ok(e.items['eb-1'].ultimaConsultaOk);
  t += 16 * 60_000; const s = ebay(); await pasar(s); assert.deepEqual(s.c.ids, [2], 'sólo repite el que falló');
});

test('permiso reutilizado: una petición para muchas lecturas simultáneas', async () => { preparar(Array.from({ length: 25 }, (_, n) => ficha(n + 1))); const s = ebay(); const r = await pasar(s); assert.equal(r.fichas.length, 25); assert.equal(s.c.permisos, 1); });

test('límites de cuota: tope propio en 24 horas móviles y reserva de la cuota de eBay', async () => {
  preparar(Array.from({ length: 30 }, (_, n) => ficha(n + 1))); process.env.EBAY_REFRESH_PRESUPUESTO_DIARIO = '12'; let s = ebay(); let r = await pasar(s);
  assert.equal(r.motivo, 'cuota_reservada'); assert.ok(r.consultas <= 13, `${r.consultas}`); s = ebay(); t += H; await pasar(s); assert.equal(s.c.anuncios, 0, 'sin cupo no consulta');
  assert.ok(estado().avisos.some((a) => a.clave === 'capacidad'));
  preparar([ficha(1)]); s = ebay({}, { cuota: { limit: 5000, remaining: 480 } }); r = await pasar(s); assert.equal(s.c.anuncios, 0, 'respeta los 500 reservados'); assert.equal(r.motivo, 'cuota_reservada');
});

test('presupuesto y escala: 12, 100, 300, 500 y 700 anuncios', () => {
  for (const [n, d] of [[12, 72], [100, 600], [300, 1800], [500, 3000], [700, 4200]]) { const p = K.planDeConsultas(n, 4500); assert.equal(p.intervaloHoras <= 4.01, true, `${n}: ${p.intervaloHoras}`); assert.ok(Math.abs(p.consultasDia - d) <= 6); assert.equal(p.suficiente, true); assert.ok(V.porPaso(n, 4) * 24 >= n, 'da la vuelta en 4 h'); }
  assert.equal(K.planDeConsultas(300, 1000).suficiente, false, 'con el tope inicial de 1.000 no caben 300'); assert.ok(K.planDeConsultas(5000, 4500).intervaloHoras <= 5.5);
});

test('700 anuncios repartidos en pasos de 10 minutos: todos se renuevan antes de 6 horas y dentro de la cuota', async () => {
  preparar(Array.from({ length: 700 }, (_, n) => ficha(n + 1))); process.env.EBAY_REFRESH_PRESUPUESTO_DIARIO = '4500'; const s = ebay(); let peor = 0, total = 0;
  const paso = V.porPaso(700, 4); let mayor = 0;
  for (let i = 0; i < 6 * 11; i++) { const r = await pasar(s, { limite: paso }); total += r.consultas; mayor = Math.max(mayor, r.fichas.length); if (i > 24) peor = Math.max(peor, ...Object.values(estado().items).map((x) => t - Date.parse(x.ultimaConsultaOk ?? 0))); t += 10 * 60_000; }
  assert.ok(mayor <= 60); assert.ok(peor < 6 * H, `peor antigüedad ${peor / H} h`); assert.ok(total / 11 * 24 < 5000, `${Math.round(total / 11 * 24)} al día`);
});

test('reinicio: continúa donde iba, sin repetir lo reciente, y hereda la pausa', async () => {
  preparar(Array.from({ length: 6 }, (_, n) => ficha(n + 1))); await pasar(ebay(), { limite: 4 });
  const guion = `import fs from 'node:fs'; const V = await import('./src/lib/ebay/vigilancia.ts'); const E = await import('./src/lib/ebay/estado.ts'); const { readProductsFromFile } = await import('./src/lib/productStore.ts'); const a = new Date(${t + 60_000}); const e = E.leerVigilancia(); const v = V.sincronizar(e, readProductsFromFile(), a); process.stdout.write('R:' + V.pendientes(e, v, a, 4*3600000).map((i) => i.productId).join(','));`;
  const salida = await new Promise((res) => { let o = ''; const h = spawn(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', '--input-type=module', '-e', guion], { env: process.env }); h.stdout.on('data', (d) => (o += d)); h.on('close', () => res(o)); });
  assert.match(salida, /R:eb-5,eb-6$/);
});

test('ejecuciones simultáneas: una en el mismo proceso, ninguna si otra instancia tiene el turno; un turno abandonado se recupera', async () => {
  preparar([ficha(1), ficha(2)]); const s = ebay(); const [a, b] = await Promise.all([pasar(s), pasar(s)]);
  assert.deepEqual([a.ejecutada, b.ejecutada].sort(), [false, true]); assert.equal(s.c.anuncios, 2);
  t += 4 * H; fs.writeFileSync(CERROJO, 'otra-instancia'); assert.equal((await pasar(ebay())).motivo, 'otra_instancia_en_curso'); assert.equal(fs.readFileSync(CERROJO, 'utf-8'), 'otra-instancia', 'no borra el turno ajeno');
  const viejo = new Date(Date.now() - 200_000); fs.utimesSync(CERROJO, viejo, viejo); assert.equal((await pasar(ebay())).ejecutada, true); assert.equal(fs.existsSync(CERROJO), false);
});

test('si pierde el turno a mitad, no escribe', async () => {
  preparar([ficha(1)]); const h = huella(RUTA); const r = await pasar(ebay({ 1: () => { fs.writeFileSync(CERROJO, 'otra'); return { price: { value: '10.50', currency: 'EUR' } }; } })); assert.equal(r.motivo, 'turno_perdido'); assert.equal(huella(RUTA), h);
});

test('mientras trabaja el ciclo diario no se toca el catálogo: queda aplazado', async () => {
  preparar([ficha(1)]); const M = await import('../../src/lib/abastecimiento/circuito.ts'); assert.equal(M.tomarCerrojo(), true); const h = huella(RUTA);
  try { const r = await pasar(ebay({ 1: { price: { value: '15.00', currency: 'EUR' } } })); assert.equal(r.fichas[0].resultado, 'aplazada_por_otro_proceso'); assert.equal(huella(RUTA), h); } finally { M.soltarCerrojo(); }
  t += 11 * 60_000; await pasar(ebay({ 1: { price: { value: '15.00', currency: 'EUR' } } })); assert.equal(de('eb-1').price, 15);
});

test('si alguien edita la ficha mientras se consulta, gana esa edición', async () => {
  preparar([ficha(1)]); const r = await pasar(ebay({ 1: () => { const d = leer(); d[0].price = 22; fs.writeFileSync(RUTA, JSON.stringify(d)); return { price: { value: '18.00', currency: 'EUR' } }; } })); assert.equal(r.fichas[0].resultado, 'cambiada_mientras_se_leia'); assert.equal(de('eb-1').price, 22);
});

test('simulación: consulta y compara, y no escribe NINGÚN archivo; funciona con el interruptor apagado', async () => {
  preparar([ficha(1), ficha(2), ficha(3)], { activo: false }); const foto = () => fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort().map((f) => `${f}:${huella(path.join(dir, f))}`).join('|'); const antes = foto();
  const r = await V.pasada({ modo: 'simulacion', todos: true, reloj, buscar: ebay({ 1: { price: { value: '18.00', currency: 'EUR' } }, 2: agotado }).buscar, pausaMs: 0 });
  assert.equal(r.escrituras, 0); assert.equal(foto(), antes); assert.equal(r.fichas[0].despues.price, 18); assert.equal(r.fichas[1].resultado, 'agotado'); assert.equal(fs.existsSync(ESTADO), false);
});

test('freno: no retira más de 3 fichas (o el 25 %) en 24 horas, ni repartidas en varios pasos', async () => {
  preparar(Array.from({ length: 10 }, (_, n) => ficha(n + 1))); for (let i = 0; i < 4; i++) { await pasar(ebay({ '*': agotado }), { limite: 3 }); t += 10 * 60_000; }
  assert.equal(leer().filter((p) => p.retirado).length, 3); assert.ok(estado().avisos.some((a) => a.clave === 'retirada_frenada' && a.nivel === 'critico'));
});

test('caducidad: 6 horas oculta precio, existencias, envío e historial; 24 horas deja de publicar la ficha; el resto, igual', async () => {
  preparar([ficha(1)]); await pasar(ebay({ 1: { price: { value: '18.00', currency: 'EUR' } } })); const it = estado().items['eb-1'], p = de('eb-1');
  const v = X.vistaEbay(p, it, t + 5.9 * H); assert.equal(v.price, 18); assert.equal(v.rating, undefined, 'la valoración es del vendedor'); assert.equal(v.badge, undefined); assert.deepEqual(v.priceHistory.map((x) => x.date), ['2026-12-26']);
  const c = X.vistaEbay(p, it, t + 6 * H + 1); assert.equal(c.price, 0); assert.equal(c.precioOculto, true); assert.equal(c.precioOcultoTienda, 'eBay'); for (const k of ['originalPrice', 'inStock', 'shippingInfo', 'freeShipping', 'lastPriceSync']) assert.equal(c[k], undefined, k); assert.deepEqual(c.priceHistory, []); assert.equal(c.summary, p.summary);
  assert.equal(v.extra.Sincronizado, it.ultimaConsultaOk, 'existencias y envío llevan la fecha de esta lectura');
  assert.doesNotMatch(fs.readFileSync('src/pages/producto/[slug].astro', 'utf8'), /los que muestre Amazon/, 'el aviso nombra la tienda del producto');
  assert.equal(X.vistaEbay(p, it, t + 24 * H + 1), null); const [o] = [OTROS[1]]; assert.equal(X.conCaducidadEbay([o], t + 90 * H)[0], o);
  assert.equal(X.vistaEbay(p, undefined, t).precioOculto, true, 'nunca leída: sin precio, pero publicada'); assert.equal(de('eb-1').price, 18, 'la vista no cambia lo guardado');
});

test('caducidad con el motor caído: la web oculta sola, sin que se ejecute nada', async () => {
  preparar([ficha(1)]); await pasar(ebay()); const e = estado(); const poner = (h) => { e.items['eb-1'].ultimaConsultaOk = new Date(Date.now() - h * H).toISOString(); fs.writeFileSync(ESTADO, JSON.stringify(e)); const m = new Date(Date.now() + h * 1000); fs.utimesSync(ESTADO, m, m); /* fecha distinta aunque el reloj no avance entre escrituras */ };
  const ver = () => catalogo.getCatalogProducts().find((p) => p.id === 'eb-1'); poner(1); assert.equal(ver().price, 20); poner(7.5); assert.equal(ver().precioOculto, true); poner(25.25); assert.equal(ver(), undefined); assert.equal(catalogo.findCatalogProduct('eb-1'), undefined);
  assert.equal(X.comprobacionEbay(de('eb-1')), null, 'no puede disparar alertas');
  delete process.env.EBAY_REFRESH_ENABLED; assert.equal(ver().price, 20, 'apagar lo deja como estaba');
});

test('las visitas no escriben historial de eBay con la caducidad activa', async () => {
  preparar([ficha(1)]); const { recordPricePoint } = await import('../../src/lib/priceHistory.ts'); const h = huella(RUTA); assert.equal(recordPricePoint('eb-1', 20), false); assert.equal(huella(RUTA), h);
});

test('API del panel: sólo administrador y desde el propio sitio; ejecutar exige el interruptor; sin secretos', async () => {
  preparar([ficha(1)], { activo: false }); const A = await import('../../src/pages/api/admin/abastecimiento/ebay.ts'); const cookie = await adminCookie(); const U = 'http://localhost/api/admin/abastecimiento/ebay';
  const post = (b, h = {}) => A.POST({ request: new Request(U, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', host: 'localhost', ...h }, body: JSON.stringify(b) }) });
  assert.equal((await A.GET({ request: new Request(U) })).status, 401); assert.equal((await A.GET({ request: new Request(U, { headers: { Authorization: 'Bearer test-token-123' } }) })).status, 401);
  const g = await A.GET({ request: new Request(U, { headers: { cookie } }) }); const cuerpo = await g.text(); assert.equal(g.status, 200); assert.equal(g.headers.get('cache-control'), 'private, no-store'); assert.ok(!cuerpo.includes(SECRETO)); assert.equal(JSON.parse(cuerpo).ebay.activo, false);
  assert.equal((await post({ accion: 'simular' })).status, 401); assert.equal((await post({ accion: 'simular' }, { cookie, Origin: 'https://otro.example' })).status, 403);
  const e = await post({ accion: 'comprobar' }, { cookie }); assert.equal(e.status, 409); assert.match((await e.json()).message, /EBAY_REFRESH_ENABLED/); assert.equal((await post({ accion: 'borrar' }, { cookie })).status, 400);
});

test('ni el registro ni la consola contienen secretos o permisos', () => { const todo = registro.join('\n') + (fs.existsSync(ESTADO) ? fs.readFileSync(ESTADO, 'utf-8') : ''); assert.ok(!todo.includes(SECRETO)); assert.doesNotMatch(todo, /permiso-\d/); });
});
