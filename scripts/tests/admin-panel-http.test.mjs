// Integración HTTP del panel con el servidor ya compilado (dist/): redirecciones, permisos, rutas heredadas y menú. Se omite si no hay build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setupIsolatedData } from './_helpers.mjs';

const ENTRADA = path.resolve('dist/server/entry.mjs');
const hayBuild = fs.existsSync(ENTRADA);
const DATOS = setupIsolatedData('treidilor-panel-http-');
const lib = (r) => import(`../../src/lib/${r}`);

const puertoLibre = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
let srv; let base; let cMaster; let cAdmin;
test.before(async () => {
  if (!hayBuild) return;
  const { authenticateUser, createAdminSession } = await lib('adminAuth.ts');
  const { createUser, findUserByUsername } = await lib('userStore.ts');
  const m = authenticateUser('tester', 'Test-pass-123'); cMaster = createAdminSession(m).split(';')[0];
  createUser({ username: 'otro-admin', password: 'Otra-pass-12345', name: 'Otro', role: 'admin' }, m);
  cAdmin = createAdminSession(findUserByUsername('otro-admin')).split(';')[0];
  const port = await puertoLibre(); base = `http://127.0.0.1:${port}`;
  srv = spawn(process.execPath, [ENTRADA], { env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch { /* arrancando */ } await new Promise((r) => setTimeout(r, 250)); }
  throw new Error('el servidor no arrancó');
});
test.after(() => { srv?.kill(); });

const get = (ruta, cookie) => fetch(base + ruta, { redirect: 'manual', headers: cookie ? { cookie } : {} });
const opts = { skip: !hayBuild && 'sin build (npm run build)' };

test('sin sesión: la raíz muestra el acceso y las subrutas redirigen a la raíz; no hay bucle', opts, async () => {
  assert.equal((await get('/upayp1b4')).status, 200);
  for (const r of ['/upayp1b4/resumen', '/upayp1b4/abastecimiento', '/upayp1b4/director-ia', '/upayp1b4/editorial', '/upayp1b4/trafico-ventas/']) { const x = await get(r); assert.equal(x.status, 302, r); assert.equal(new URL(x.headers.get('location'), base).pathname, '/upayp1b4', r); }
});

test('administrador: /upayp1b4 y /upayp1b4/ conducen al Resumen; ?section= conserva cada sección; sin bucles', opts, async () => {
  for (const r of ['/upayp1b4', '/upayp1b4/']) { const x = await get(r, cMaster); assert.equal(x.status, 302, r); assert.equal(new URL(x.headers.get('location'), base).pathname, '/upayp1b4/resumen', r); }
  const resumen = await get('/upayp1b4/resumen', cMaster); assert.equal(resumen.status, 200);
  for (const s of ['products', 'affiliates', 'categories', 'transparency', 'desarrollo-ia', 'analytics']) assert.equal((await get(`/upayp1b4?section=${s}`, cMaster)).status, 200, s);
});

test('rutas heredadas: curation y amazon-import siguen redirigiendo; las páginas del panel responden 200 al administrador', opts, async () => {
  assert.match((await get('/upayp1b4/curation', cMaster)).headers.get('location'), /trafico-ventas/);
  assert.match((await get('/upayp1b4/amazon-import', cMaster)).headers.get('location'), /section=affiliates/);
  for (const r of ['/upayp1b4/abastecimiento', '/upayp1b4/trafico-ventas/', '/upayp1b4/trafico-ventas/guia', '/upayp1b4/marketing', '/upayp1b4/marketing/usuarios', '/upayp1b4/marketing/market-map', '/upayp1b4/marketing/calendario', '/upayp1b4/marketing/market-action', '/upayp1b4/marketing/tendencias', '/upayp1b4/portada', '/upayp1b4/editorial', '/upayp1b4/campanas', '/upayp1b4/usuarios', '/upayp1b4/perfil', '/upayp1b4/director-ia']) assert.equal((await get(r, cMaster)).status, 200, r);
});

test('Director IA: el master entra y lo ve en el menú; un administrador no master no lo ve y es redirigido', opts, async () => {
  const menuMaster = await (await get('/upayp1b4/resumen', cMaster)).text(); const menuAdmin = await (await get('/upayp1b4/resumen', cAdmin)).text();
  assert.match(menuMaster, /href="\/upayp1b4\/director-ia"/); assert.doesNotMatch(menuAdmin, /href="\/upayp1b4\/director-ia"/);
  const x = await get('/upayp1b4/director-ia', cAdmin); assert.equal(x.status, 302); assert.equal(new URL(x.headers.get('location'), base).pathname, '/upayp1b4/perfil');
  assert.equal((await get('/upayp1b4/director-ia', cMaster)).status, 200);
  const api = await get('/api/admin/director-ia/status', cAdmin); assert.ok(api.status === 403 || api.status === 401 || api.status === 404, `API del Director a un no master: ${api.status}`);
  assert.equal((await get('/api/admin/director-ia/status', cMaster)).status, 200);
});

test('menú: siete áreas, Herramientas avanzadas plegable y secciones del área activa; accesos conservados', opts, async () => {
  const h = await (await get('/upayp1b4/resumen', cMaster)).text();
  for (const a of ['resumen', 'catalogo', 'abastecimiento', 'trafico', 'marketing', 'portada']) assert.match(h, new RegExp(`data-admin-area="${a}"`), a);
  assert.match(h, /<details[^>]*admin-adv/); assert.match(h, /Herramientas avanzadas/);
  for (const href of ['/upayp1b4/trafico-ventas/', '/upayp1b4/editorial', '/upayp1b4/campanas', '/upayp1b4/usuarios', '/upayp1b4?section=transparency', '/upayp1b4?section=desarrollo-ia']) assert.ok(h.includes(`href="${href}"`), href);
  const mk = await (await get('/upayp1b4/editorial', cMaster)).text(); assert.match(mk, /data-area-panel="marketing"(?![^>]*hidden)/);
});

test('sin sesión no se listan datos del Resumen ni se filtra información; el Resumen no escribe en los datos', opts, async () => {
  const antes = fs.readdirSync(DATOS).sort().join(',');
  const x = await get('/upayp1b4/resumen'); assert.equal(x.status, 302);
  await get('/upayp1b4/resumen', cMaster);
  const sinNuevos = fs.readdirSync(DATOS).filter((f) => !antes.split(',').includes(f) && !/^(users|credentials|.*\.tmp)/.test(f));
  assert.deepEqual(sinNuevos, [], 'el Resumen no crea archivos de datos');
});
