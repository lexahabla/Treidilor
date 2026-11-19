// X06 · matriz de permisos y rutas GENERADA desde el código y SONDEADA: cada ruta de la matriz se prueba con cada token (y sin token, y sin sesión) y debe comportarse como dice la matriz;
// interruptores apagados → 404; alcances exclusivos; administración solo con sesión de administrador; ejecutores sin escritura. Todo sintético y aislado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setupIsolatedData, adminCookie } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-matriz-');
for (const k of ['AUTOMATION_API_ENABLED', 'AUTOMATION_PROPOSALS_ENABLED', 'AUTOMATION_IMPORT_SIMULATE_ENABLED', 'AUTOMATION_READ_V2_ENABLED', 'AUTOMATION_APPLY_ENABLED', 'AUTOMATION_DRAFTS_ENABLED']) delete process.env[k];
for (const n of ['categories', 'sections', 'deleted-product-ids', 'products']) fs.writeFileSync(path.join(dir, `${n}.json`), '[]');
const M = await import('../automation/matriz-permisos.mjs');
const A = await import('../../src/lib/automationApi.ts');
const Auth = await import('../../src/lib/adminAuth.ts');
const Users = await import('../../src/lib/userStore.ts');
const matriz = await M.matriz();
const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
const modulo = (r) => import(pathToFileURL(path.join(RAIZ, r.archivo)).href);
const B = 'http://localhost';
const FLAGS = { proposals: 'AUTOMATION_PROPOSALS_ENABLED', importSimulate: 'AUTOMATION_IMPORT_SIMULATE_ENABLED', readV2: 'AUTOMATION_READ_V2_ENABLED', apply: 'AUTOMATION_APPLY_ENABLED', drafts: 'AUTOMATION_DRAFTS_ENABLED' };
const rutasToken = matriz.rutas.filter((r) => r.acceso === 'token'); const rutasAdmin = matriz.rutas.filter((r) => r.acceso === 'sesion_admin');

const llamar = async (r, token) => {
  const m = await modulo(r); const metodo = r.metodos[0]; const url = `${B}${r.ruta.replace('[id]', 'pr_0123456789abcdef')}`;
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': 'clave-matriz-0001' };
  const req = new Request(url, { method: metodo, headers, ...(metodo === 'POST' ? { body: '{}' } : {}) });
  return m[metodo]({ request: req, params: { id: 'pr_0123456789abcdef' } });
};

test('GENERACIÓN · toda ruta de automatización tiene método y exactamente un alcance (token) o sesión de administrador; los alcances de la matriz son los del código', () => {
  assert.deepEqual(matriz.alcances.map((a) => a.alcance), [...A.AUTOMATION_SCOPES]);
  assert.deepEqual(matriz.alcances.filter((a) => a.exclusivo).map((a) => a.alcance), [...A.EXCLUSIVE_SCOPES]);
  assert.deepEqual(matriz.alcances.filter((a) => a.escribe !== 'nada').map((a) => a.alcance), ['proposals:create', 'drafts:write'], 'solo escriben la cola de propuestas y la bandeja de borradores (sin publicar)');
  for (const r of matriz.rutas) { assert.ok(r.metodos.length >= 1, r.ruta); assert.ok(r.metodos.every((x) => ['GET', 'POST'].includes(x)), `${r.ruta}: solo GET y POST`); }
  for (const r of rutasToken) assert.ok(A.AUTOMATION_SCOPES.includes(r.alcance), `${r.ruta}: alcance ${r.alcance}`);
  assert.equal(rutasAdmin.length, 2); assert.ok(matriz.rutas.length >= 10);
  assert.deepEqual(matriz.ejecutores.map((e) => e.writes), matriz.ejecutores.map(() => false)); assert.ok(matriz.ejecutores.every((e) => e.simulation === true));
  assert.match(M.aMarkdown(matriz), /## Rutas/);
});

test('INTERRUPTORES APAGADOS · con la API activa y cada interruptor propio apagado, las rutas que dependen de él responden 404 aunque el token sea válido', async () => {
  process.env.AUTOMATION_API_ENABLED = 'true';
  const tokens = Object.fromEntries(A.AUTOMATION_SCOPES.map((s) => [s, A.createClient({ name: `c-${s.replace(':', '-')}`, scopes: [s], ratePerMinute: 120 }).token]));
  for (const r of rutasToken.filter((x) => x.interruptor)) { A.resetAutomationLimits(); const res = await llamar(r, tokens[r.alcance]); assert.equal(res.status, 404, `${r.ruta} con ${r.interruptor} apagado`); }
  for (const r of rutasToken.filter((x) => !x.interruptor)) { A.resetAutomationLimits(); assert.notEqual((await llamar(r, tokens[r.alcance])).status, 404, `${r.ruta} (v1) sigue disponible`); }
  delete process.env.AUTOMATION_API_ENABLED; A.resetAutomationLimits();
  for (const r of rutasToken) assert.equal((await llamar(r, tokens[r.alcance])).status, 404, `${r.ruta} con la API global apagada`);
  globalThis.__tokens = tokens;
});

test('SONDEO ALCANCE × RUTA · con todo encendido, cada token solo pasa por SU ruta (403 en las demás) y sin token siempre 401', async () => {
  for (const f of ['AUTOMATION_API_ENABLED', ...Object.values(FLAGS)]) process.env[f] = 'true';
  const tokens = globalThis.__tokens;
  for (const [scope, token] of Object.entries(tokens)) for (const r of rutasToken) {
    A.resetAutomationLimits(); const res = await llamar(r, token);
    if (scope === r.alcance) { const cuerpo = await res.clone().json().catch(() => ({})); assert.ok(![401, 403].includes(res.status) && cuerpo.code !== 'no_encontrado', `${scope} debe poder usar ${r.ruta} (dio ${res.status} ${cuerpo.code ?? ''})`); /* 404 «no_encontrada» = la ruta respondió (propuesta inexistente); «no_encontrado» = ruta apagada */ }
    else assert.equal(res.status, 403, `${scope} en ${r.ruta}`);
  }
  for (const r of rutasToken) { A.resetAutomationLimits(); assert.equal((await llamar(r, undefined)).status, 401, `${r.ruta} sin token`); }
  A.resetAutomationLimits();
});

test('ADMINISTRACIÓN · sin sesión o con usuario común 401; con administrador 200; el token de automatización no sirve; los permisos por ejecutor se cumplen', async () => {
  const maestro = Users.toPublicUser(Auth.authenticateUser('tester', 'Test-pass-123'));
  Users.createUser({ username: 'segundo', name: 'Segundo', password: 'Otra-clave-123', role: 'admin' }, maestro); Users.createUser({ username: 'comun', name: 'Común', password: 'Comun-clave-123', role: 'user' }, maestro);
  const ck = (u, p) => Auth.createAdminSession(Auth.authenticateUser(u, p)).split(';')[0]; const CM = await adminCookie(); const CU = ck('comun', 'Comun-clave-123');
  for (const r of rutasAdmin) {
    const m = await modulo(r);
    assert.equal((await m.GET({ request: new Request(`${B}${r.ruta}`) })).status, 401, `${r.ruta} sin sesión`);
    assert.equal((await m.GET({ request: new Request(`${B}${r.ruta}`, { headers: { Cookie: CU } }) })).status, 401, `${r.ruta} usuario común`);
    assert.equal((await m.GET({ request: new Request(`${B}${r.ruta}`, { headers: { Authorization: `Bearer ${globalThis.__tokens['catalog:read']}` } }) })).status, 401, `${r.ruta}: un token de automatización no es una sesión`);
    assert.equal((await m.GET({ request: new Request(`${B}${r.ruta}`, { headers: { Cookie: CM } }) })).status, 200, `${r.ruta} administrador`);
  }
  const cats = await import('../../src/lib/automationApply.ts'); assert.deepEqual(Object.fromEntries(cats.EXECUTOR_TYPES.map((t) => [t, cats.executorInfo(t).permission])), { precio: 'master', categoria: 'admin', correccion_catalogo: 'master' });
  assert.equal(fs.existsSync(path.join(dir, 'automation-proposals.json')), false, 'el sondeo de permisos no creó ninguna propuesta');
  for (const f of Object.values(FLAGS)) delete process.env[f]; delete process.env.AUTOMATION_API_ENABLED;
});
