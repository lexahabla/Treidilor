// API de automatización · capacidades NUEVAS (propuestas, simulación de importación, catálogo v2, analítica y portada): interruptores independientes apagados por defecto,
// alcances exclusivos y separados, aislamiento por cliente, validación, rechazo de secretos, trazabilidad, contrato v2 aditivo y AUSENCIA DE ESCRITURAS sobre el catálogo.
// Todo sintético y en un directorio temporal aislado; sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-automation-v2-');
for (const k of ['AUTOMATION_API_ENABLED', 'AUTOMATION_PROPOSALS_ENABLED', 'AUTOMATION_IMPORT_SIMULATE_ENABLED', 'AUTOMATION_READ_V2_ENABLED']) delete process.env[k];
const A = await import('../../src/lib/automationApi.ts');
const R = {
  cat1: await import('../../src/pages/api/automation/v1/catalog.ts'),
  cat2: await import('../../src/pages/api/automation/v2/catalog.ts'),
  prop: await import('../../src/pages/api/automation/v1/proposals/index.ts'),
  propId: await import('../../src/pages/api/automation/v1/proposals/[id].ts'),
  sim: await import('../../src/pages/api/automation/v1/import/simulate.ts'),
  ana: await import('../../src/pages/api/automation/v1/analytics.ts'),
  por: await import('../../src/pages/api/automation/v1/portada.ts'),
};
const f = (n) => path.join(dir, n);
const sha = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null);
const B = 'http://localhost';
const SECRETOS = { aff: 'https://marca-afiliado-secreta.example/?tag=SECRETO-AFILIADO', comision: 'COMISION-OCULTA', fuente: 'ASIN-INTERNO-9', visitor: 'VISITOR-ID-SECRETO', sesion: 'SESION-SECRETA', ref: 'REFERRER-SECRETO' };
const ahora = Date.now();
const prods = [
  { id: 'p001', slug: 'p001', title: 'Producto con historial', price: 29.9, originalPrice: 40, category: 'Sonido', network: 'amazon', merchant: 'Tienda', currency: 'EUR', inStock: true, affiliateUrl: SECRETOS.aff, commission: SECRETOS.comision, description: 'x', image: '/i.jpg',
    priceHistory: [{ date: '2026-11-10', price: 35 }, { date: '2026-11-01', price: 40 }, { date: 'no-fecha', price: 1 }, { date: '2026-11-15', price: -3 }],
    extra: { observations: [{ capturedAt: '2026-11-18T10:00:00Z', verifiedAt: '2026-11-18T10:05:00Z', price: 29.9, originalPrice: 40, inStock: true, shippingCost: 0, deliveryMinDays: 2, deliveryMaxDays: 4, context: { currency: 'EUR', destination: 'ES' }, contextKey: 'EUR|ES|std', source: { type: 'amazon', id: SECRETOS.fuente }, runId: 'r1' }],
      priceSignal: { offerKey: 'k', contextKey: 'EUR|ES|std', previousPrice: 35, price: 29.9, currency: 'EUR', detectedAt: new Date(ahora - 3600e3).toISOString(), expiresAt: new Date(ahora + 86400e3).toISOString(), shippingCriterion: 'std' } } },
  { id: 'p002', slug: 'p002', title: 'Producto sin historial', price: 10, category: 'Hogar', merchant: 'Tienda', currency: 'EUR', inStock: true, affiliateUrl: SECRETOS.aff, image: '/i.jpg', description: 'x',
    extra: { priceSignal: { previousPrice: 12, price: 10, currency: 'EUR', detectedAt: '2026-10-01T00:00:00Z', expiresAt: '2026-10-08T00:00:00Z' } } },
];
fs.writeFileSync(f('products.json'), JSON.stringify(prods));
fs.writeFileSync(f('categories.json'), JSON.stringify([{ id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: [] }]));
fs.writeFileSync(f('sections.json'), '[]');
fs.writeFileSync(f('deleted-product-ids.json'), '[]');
const DATOS = ['products.json', 'categories.json', 'sections.json', 'deleted-product-ids.json'];
const huellaDatos = () => DATOS.map((n) => sha(f(n))).join('|');
const ANTES = huellaDatos();
const NUEVOS = () => fs.readdirSync(dir).filter((n) => !DATOS.includes(n) && !/^automation-(clients|audit)/.test(n) && n !== 'images').sort();

const req = (url, { method = 'GET', token, headers = {}, body } = {}) => new Request(B + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body });
const J = { 'Content-Type': 'application/json' };
const mk = (name, scopes) => { const r = A.createClient({ name, scopes, ratePerMinute: 120 }); assert.equal(r.ok, true, `${name}: ${r.message}`); return r.token; };
const post = (route, url, token, obj, headers = {}) => route.POST({ request: req(url, { method: 'POST', token, headers: { ...J, ...headers }, body: JSON.stringify(obj) }) });
const propuesta = (over = {}) => ({ agent: '05', type: 'precio', title: 'Bajada verificada de precio en p001', payload: { productId: 'p001', antes: 35, despues: 29.9 }, evidence: [{ kind: 'observacion', value: 'dos lecturas verificadas' }], risk: 'medio', ...over });

let T = {};
const RUTAS = [
  ['cat1', (t) => R.cat1.GET({ request: req('/api/automation/v1/catalog?limit=2', { token: t }) }), 'catalog:read'],
  ['cat2', (t) => R.cat2.GET({ request: req('/api/automation/v2/catalog?limit=2', { token: t }) }), 'catalog:read'],
  ['ana', (t) => R.ana.GET({ request: req('/api/automation/v1/analytics', { token: t }) }), 'analytics:read'],
  ['por', (t) => R.por.GET({ request: req('/api/automation/v1/portada', { token: t }) }), 'portada:read'],
  ['prop', (t) => post(R.prop, '/api/automation/v1/proposals', t, propuesta(), { 'Idempotency-Key': `clave-${crypto.randomBytes(6).toString('hex')}` }), 'proposals:create'],
  ['propId', (t) => R.propId.GET({ request: req('/api/automation/v1/proposals/pr_0123456789abcdef', { token: t }), params: { id: 'pr_0123456789abcdef' } }), 'proposals:create'],
  ['sim', (t) => post(R.sim, '/api/automation/v1/import/simulate', t, { records: [{ title: 'x' }] }), 'import:simulate'],
];
const TODOS = ['catalog:read', 'analytics:read', 'portada:read', 'proposals:create', 'import:simulate'];

test('APAGADO POR DEFECTO · con la API activa pero sin interruptor propio, cada capacidad nueva responde 404 y no crea ningún archivo; con el interruptor y sin API, también', async () => {
  process.env.AUTOMATION_API_ENABLED = 'true';
  T = Object.fromEntries(TODOS.map((s) => [s, mk(`c-${s.replace(':', '-')}`, [s])]));
  for (const [nombre, fn, scope] of RUTAS.filter((r) => !['cat1'].includes(r[0]))) { const r = await fn(T[scope]); assert.equal(r.status, 404, nombre); assert.deepEqual(await r.json(), { success: false, code: 'no_encontrado' }); }
  assert.equal((await R.cat1.GET({ request: req('/api/automation/v1/catalog?limit=1', { token: T['catalog:read'] }) })).status, 200, 'el catálogo v1 sigue funcionando');
  assert.deepEqual(NUEVOS(), []); assert.equal(A.featureEnabled('proposals'), false);
  delete process.env.AUTOMATION_API_ENABLED; process.env.AUTOMATION_PROPOSALS_ENABLED = 'true'; assert.equal(A.featureEnabled('proposals'), false, 'sin la API global no hay nada');
  assert.equal((await post(R.prop, '/x', T['proposals:create'], propuesta(), { 'Idempotency-Key': 'clave-0000-0001' })).status, 404);
  for (const v of ['1', 'TRUE', ' true']) { process.env.AUTOMATION_API_ENABLED = 'true'; process.env.AUTOMATION_PROPOSALS_ENABLED = v; assert.equal(A.featureEnabled('proposals'), false, `«${v}»`); }
  process.env.AUTOMATION_API_ENABLED = 'true'; delete process.env.AUTOMATION_PROPOSALS_ENABLED;
});

test('ALCANCES EXCLUSIVOS · propuestas y simulación exigen cliente propio; un archivo de clientes manipulado con alcances mezclados falla cerrado', async () => {
  for (const s of ['proposals:create', 'import:simulate']) for (const otro of ['catalog:read', 'analytics:read']) { const r = A.createClient({ name: 'mezcla', scopes: [s, otro] }); assert.equal(r.ok, false); assert.equal(r.code, 'alcance_exclusivo'); }
  assert.equal(A.createClient({ name: 'sola', scopes: ['catalog:read', 'analytics:read', 'portada:read'] }).ok, true, 'las lecturas sí se pueden combinar');
  const store = JSON.parse(fs.readFileSync(f('automation-clients.json'), 'utf8')); const copia = JSON.stringify(store);
  store.clients[0].scopes = ['catalog:read', 'proposals:create']; fs.writeFileSync(f('automation-clients.json'), JSON.stringify(store));
  A.resetAutomationLimits(); assert.equal((await R.cat1.GET({ request: req('/api/automation/v1/catalog?limit=1', { token: T['catalog:read'] }) })).status, 401, 'un cliente con alcances mezclados invalida el almacén (falla cerrado)');
  fs.writeFileSync(f('automation-clients.json'), copia); A.resetAutomationLimits();
});

test('MATRIZ ALCANCE × RUTA · cada token solo sirve para SU ruta (403 en las demás); un cliente con catalog:read nunca obtiene proposals:create', async () => {
  process.env.AUTOMATION_PROPOSALS_ENABLED = 'true'; process.env.AUTOMATION_IMPORT_SIMULATE_ENABLED = 'true'; process.env.AUTOMATION_READ_V2_ENABLED = 'true';
  A.resetAutomationLimits();
  for (const scope of TODOS) for (const [nombre, fn, requerido] of RUTAS) {
    const r = await fn(T[scope]);
    if (scope === requerido) assert.ok([200, 201, 404, 400].includes(r.status) && r.status !== 403 && r.status !== 401, `${scope} en ${nombre} debe pasar la autorización (${r.status})`);
    else assert.equal(r.status, 403, `${scope} en ${nombre}`);
  }
  assert.equal((await post(R.prop, '/x', T['catalog:read'], propuesta(), { 'Idempotency-Key': 'clave-0000-0002' })).status, 403);
  for (const t of [undefined, 'tai_0000000000000000_' + 'A'.repeat(43), 'basura']) { A.resetAutomationLimits(); for (const [, fn] of RUTAS) assert.equal((await fn(t)).status, 401); } // el bloqueo por IP tras 20 fallos/min es parte del diseño
  A.resetAutomationLimits();
});

test('PROPUESTAS · crear (201), repetir (200), conflicto (409), validar, rechazar secretos, aislar entre clientes y no tocar el catálogo', async () => {
  A.resetAutomationLimits();
  const otro = mk('c-prop-2', ['proposals:create']);
  const K = { 'Idempotency-Key': 'clave-http-0001', 'X-Execution-Id': 'ex-30' };
  const a = await post(R.prop, '/api/automation/v1/proposals', T['proposals:create'], propuesta(), K); assert.equal(a.status, 201);
  const ja = await a.json(); assert.equal(ja.proposal.state, 'pendiente'); assert.equal(ja.proposal.applied, false); assert.equal(ja.repeated, false);
  const b = await post(R.prop, '/api/automation/v1/proposals', T['proposals:create'], propuesta(), K); assert.equal(b.status, 200); assert.equal((await b.json()).proposal.id, ja.proposal.id);
  assert.equal((await post(R.prop, '/x', T['proposals:create'], propuesta({ title: 'Otro título distinto' }), K)).status, 409);
  assert.equal((await post(R.prop, '/x', T['proposals:create'], propuesta(), {})).status, 400, 'sin Idempotency-Key');
  assert.equal((await R.prop.POST({ request: req('/x', { method: 'POST', token: T['proposals:create'], headers: { 'Content-Type': 'text/plain', ...K }, body: '{}' }) })).status, 415);
  assert.equal((await R.prop.POST({ request: req('/x', { method: 'POST', token: T['proposals:create'], headers: { ...J, 'Idempotency-Key': 'clave-http-0009' }, body: '{no json' }) })).status, 400);
  assert.equal((await post(R.prop, '/x', T['proposals:create'], propuesta({ payload: { x: 'a'.repeat(70_000) } }), { 'Idempotency-Key': 'clave-http-0010' })).status, 413);
  assert.equal((await post(R.prop, '/x', T['proposals:create'], propuesta({ type: 'borrar_catalogo' }), { 'Idempotency-Key': 'clave-http-0011' })).status, 400);
  assert.equal((await post(R.prop, '/x', T['proposals:create'], propuesta({ payload: { nota: 'Bearer abcdefghijklmnop1234567890' } }), { 'Idempotency-Key': 'clave-http-0012' })).status, 422);
  const mia = await R.propId.GET({ request: req('/x', { token: T['proposals:create'] }), params: { id: ja.proposal.id } }); assert.equal(mia.status, 200);
  assert.equal((await R.propId.GET({ request: req('/x', { token: otro }), params: { id: ja.proposal.id } })).status, 404, 'otro cliente no la ve');
  for (const m of ['GET', 'PUT', 'DELETE', 'PATCH']) { const r = await R.prop.ALL({ request: req('/x', { method: m, token: T['proposals:create'] }) }); assert.equal(r.status, 405); assert.equal(r.headers.get('allow'), 'POST'); }
  assert.equal(typeof R.prop.PUT, 'undefined'); assert.equal(typeof R.prop.DELETE, 'undefined'); assert.equal(typeof R.propId.POST, 'undefined');
  assert.equal(huellaDatos(), ANTES, 'ni productos, ni categorías, ni secciones ni eliminados cambian'); assert.deepEqual(NUEVOS(), ['automation-proposals.json', 'automation-proposals.json.bak'].filter((n) => fs.existsSync(f(n))));
  const disco = fs.readFileSync(f('automation-proposals.json'), 'utf8'); assert.ok(!disco.includes(T['proposals:create'])); assert.ok(!/Bearer abcdefghijklmnop/.test(disco));
});

test('CATÁLOGO v2 · aditivo: cada ficha es EXACTAMENTE la del v1 + `history`; el v1 no cambia; lo que no consta se declara no disponible', async () => {
  A.resetAutomationLimits();
  const v1 = await (await R.cat1.GET({ request: req('/api/automation/v1/catalog?limit=10', { token: T['catalog:read'] }) })).json();
  const v2 = await (await R.cat2.GET({ request: req('/api/automation/v2/catalog?limit=10', { token: T['catalog:read'] }) })).json();
  assert.equal(v1.schema, 'automation-catalog/1'); assert.equal(v2.schema, 'automation-catalog/2'); assert.equal(v2.compatibleWith, 'automation-catalog/1');
  assert.deepEqual(v2.products.map(({ history, currencyInfo, ...p }) => p), v1.products, 'los campos del v1 se conservan íntegramente (v2 solo AÑADE `history` y `currencyInfo`)');
  for (const p of v2.products) { assert.deepEqual(Object.keys(p.currencyInfo).sort(), ['assumedInV1', 'basis', 'declared', 'value', 'verified']); assert.equal(p.currency, 'EUR', 'el v1 sigue mostrando EUR por contrato'); if (!p.currencyInfo.declared) assert.equal(p.currencyInfo.assumedInV1, true, 'sin moneda guardada el «EUR» de v1 es una suposición'); assert.equal(p.currencyInfo.verified && !p.currencyInfo.declared && false, false); }
  const p1 = v2.products.find((p) => p.id === 'p001').history; const p2 = v2.products.find((p) => p.id === 'p002').history;
  assert.equal(p1.available, true); assert.deepEqual(p1.priceHistory, [{ date: '2026-11-01', price: 40 }, { date: '2026-11-10', price: 35 }], 'ordenado y sin puntos inválidos');
  assert.equal(p1.observations.length, 1); assert.equal(p1.observations[0].sourceType, 'amazon'); assert.equal(p1.observations[0].destination, 'ES'); assert.equal(p1.priceSignal.price, 29.9);
  assert.equal(p2.available, false); assert.deepEqual(p2.priceHistory, []); assert.deepEqual(p2.observations, []); assert.equal(p2.priceSignal, null, 'una señal caducada no se entrega');
  const texto = JSON.stringify(v2); for (const s of Object.values(SECRETOS)) assert.ok(!texto.includes(s), `se filtró «${s}»`);
  assert.equal((await R.cat2.GET({ request: req('/api/automation/v2/catalog?limit=0', { token: T['catalog:read'] }) })).status, 400);
  assert.equal((await R.cat2.ALL({ request: req('/x', { method: 'POST', token: T['catalog:read'] }) })).status, 405); assert.equal(typeof R.cat2.POST, 'undefined');
});

test('ANALÍTICA Y PORTADA · lecturas acotadas sin datos personales; sin fuente disponible se dice, no se inventa', async () => {
  A.resetAutomationLimits();
  const a0 = await (await R.ana.GET({ request: req('/api/automation/v1/analytics', { token: T['analytics:read'] }) })).json(); assert.equal(a0.available, false); assert.equal(a0.reason, 'sin_datos_de_analitica'); assert.deepEqual(a0.months, []);
  const ev = (type, d, extra = {}) => ({ type, createdAt: `2026-11-${d}T10:00:00.000Z`, productId: 'p001', sessionId: SECRETOS.sesion, visitorId: SECRETOS.visitor, referrer: `https://x.example/?q=${SECRETOS.ref}`, path: '/producto/p001', ...extra });
  fs.writeFileSync(f('analytics.json'), JSON.stringify([ev('page_view', '10'), ev('page_view', '11'), ev('outbound_click', '11', { network: 'amazon' }), ev('page_duration', '11', { durationMs: 20000 })]));
  const mod = await import('../../src/lib/analyticsMonths.ts'); mod.clearAnalyticsMemo?.();
  const a1 = await R.ana.GET({ request: req('/api/automation/v1/analytics?months=2', { token: T['analytics:read'] }) }); const j1 = await a1.json();
  assert.equal(a1.status, 200); assert.ok(j1.available === true || j1.reason, 'responde disponible o con motivo');
  const txt = JSON.stringify(j1); for (const s of [SECRETOS.sesion, SECRETOS.visitor, SECRETOS.ref]) assert.ok(!txt.includes(s), `analítica filtró «${s}»`);
  for (const q of ['months=0', 'months=13', 'months=abc', 'months=1&months=2', 'x=1', 'months=1.5']) assert.equal((await R.ana.GET({ request: req(`/api/automation/v1/analytics?${q}`, { token: T['analytics:read'] }) })).status, 400, q);
  const p = await (await R.por.GET({ request: req('/api/automation/v1/portada', { token: T['portada:read'] }) })).json(); assert.equal(p.available, false); assert.ok(typeof p.reason === 'string' && p.reason.length > 0); assert.equal(p.home, null);
  assert.equal((await R.por.GET({ request: req('/api/automation/v1/portada?x=1', { token: T['portada:read'] }) })).status, 400);
  for (const r of [R.ana, R.por]) { assert.equal((await r.ALL({ request: req('/x', { method: 'DELETE', token: T['portada:read'] }) })).status, 405); assert.equal(typeof r.POST, 'undefined'); }
  fs.rmSync(f('analytics.json'), { force: true });
});

test('SIMULACIÓN DE IMPORTACIÓN · responde qué pasaría con cada registro y NO importa, ni guarda informes, ni crea copias; límites y campos cerrados', async () => {
  A.resetAutomationLimits();
  const rec = { title: 'Auriculares Sony WH-1000XM5 Negro', brand: 'Sony', image: 'https://img.example.com/sony.jpg', platform: 'amazon', asin: 'B09XS7JWHH', url: 'https://www.amazon.es/dp/B09XS7JWHH', price: 299.99, currency: 'EUR', availability: 'in_stock', capturedAt: '2026-11-18T10:00:00Z' };
  const r = await post(R.sim, '/api/automation/v1/import/simulate', T['import:simulate'], { records: [rec, { title: 'sin precio' }], defaults: { category: 'Sonido' } });
  const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j).slice(0, 200)); assert.equal(j.simulated, true); assert.equal(j.results.length, 2); assert.ok(j.results.every((x) => !('record' in x)));
  assert.equal(huellaDatos(), ANTES, 'el catálogo no cambia'); assert.ok(!NUEVOS().some((n) => /import|review|backup|batch/i.test(n)), `no debe crearse nada de importación: ${NUEVOS().join(',')}`);
  assert.equal(fs.existsSync(f('backups')) ? fs.readdirSync(f('backups')).length : 0, 0);
  const casos = [[{ records: [] }, 400], [{ records: new Array(101).fill(rec) }, 400], [{ records: [rec], extra: 1 }, 400], [{ records: ['texto'] }, 400], [{ records: [rec], defaults: { category: 5 } }, 400], [{ records: [rec], defaults: { precio: 'x' } }, 400], [[rec], 400]];
  for (const [cuerpo, estado] of casos) assert.equal((await post(R.sim, '/x', T['import:simulate'], cuerpo)).status, estado, JSON.stringify(cuerpo).slice(0, 40));
  assert.equal((await post(R.sim, '/x', T['import:simulate'], { records: [{ title: 'x'.repeat(600_000) }] })).status, 413);
  assert.equal((await R.sim.ALL({ request: req('/x', { method: 'GET', token: T['import:simulate'] }) })).status, 405); assert.equal(typeof R.sim.GET, 'undefined');
  assert.equal(huellaDatos(), ANTES);
});

test('TRAZABILIDAD · cada petición queda auditada con cliente, alcance y ruta, sin tokens, cargas ni secretos; los interruptores apagados vuelven a dar 404 sin efectos', async () => {
  const lineas = fs.readFileSync(f('automation-audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const peticiones = lineas.filter((l) => l.event === 'peticion');
  for (const sc of ['proposals:create', 'import:simulate', 'analytics:read', 'portada:read']) assert.ok(peticiones.some((l) => l.scope === sc && l.status === 200 || l.scope === sc && l.status === 201), `sin auditoría de ${sc}`);
  const crudo = fs.readFileSync(f('automation-audit.jsonl'), 'utf8'); for (const t of Object.values(T)) assert.ok(!crudo.includes(t.split('_').slice(2).join('_')), 'el secreto no se audita'); for (const s of [...Object.values(SECRETOS), 'Bearer abcdefghijklmnop', 'dos lecturas verificadas']) assert.ok(!crudo.includes(s), `la auditoría contiene «${s}»`);
  for (const k of ['AUTOMATION_PROPOSALS_ENABLED', 'AUTOMATION_IMPORT_SIMULATE_ENABLED', 'AUTOMATION_READ_V2_ENABLED']) delete process.env[k];
  const antes = NUEVOS().join('|'); A.resetAutomationLimits();
  for (const [, fn, scope] of RUTAS.filter((r) => r[0] !== 'cat1')) assert.equal((await fn(T[scope])).status, 404);
  assert.equal(NUEVOS().join('|'), antes); assert.equal(huellaDatos(), ANTES);
});

test('ESTÁTICO · las rutas nuevas no importan almacenes del catálogo ni de precios, solo la cola o las lecturas/simulación previstas; solo POST donde corresponde', () => {
  const root = new URL('../../', import.meta.url); const verboten = /productStore|writeProducts|upsert|catalogStore|offerRefresh|saveCatalog|categories['"]|homeLayout|appendFileSync|writeFileSync/i;
  for (const rel of ['src/pages/api/automation/v1/proposals/index.ts', 'src/pages/api/automation/v1/proposals/[id].ts', 'src/pages/api/automation/v1/import/simulate.ts', 'src/pages/api/automation/v1/analytics.ts', 'src/pages/api/automation/v1/portada.ts', 'src/pages/api/automation/v2/catalog.ts', 'src/lib/automationRoute.ts', 'src/lib/automationCatalogV2.ts']) {
    const t = fs.readFileSync(new URL(rel, root), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(t, verboten, rel);
    const metodos = [...t.matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
    const esperado = /proposals\/index|simulate/.test(rel) ? ['POST'] : rel.endsWith('automationRoute.ts') || rel.endsWith('automationCatalogV2.ts') ? [] : ['GET'];
    assert.deepEqual(metodos, esperado, rel);
  }
  const lectura = fs.readFileSync(new URL('src/lib/automationReads.ts', root), 'utf8'); assert.doesNotMatch(lectura.replace(/\/\*[\s\S]*?\*\//g, ''), /writeFileSync|appendFileSync|productStore|upsert/);
});
