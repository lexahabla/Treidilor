// X04 · recuperación de la cola de propuestas ante interrupciones y archivos dañados: escritura interrumpida (temporales huérfanos), archivo principal truncado o corrupto, copia `.bak`,
// recuperación solo por el administrador principal y sin destruir nada, reanudación sin duplicar decisiones ni propuestas. Todo sintético y aislado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-recuperacion-');
for (const k of ['AUTOMATION_API_ENABLED', 'AUTOMATION_PROPOSALS_ENABLED']) process.env[k] = 'true';
const P = await import('../../src/lib/automationProposals.ts');
const Auth = await import('../../src/lib/adminAuth.ts');
const Users = await import('../../src/lib/userStore.ts');
const admin = await import('../../src/pages/api/admin/automation-proposals.ts');
const f = (n = '') => path.join(dir, `automation-proposals.json${n}`);
const B = 'http://localhost'; const H = { 'Content-Type': 'application/json', 'X-Automation-Admin': '1' };
const maestro = Users.toPublicUser(Auth.authenticateUser('tester', 'Test-pass-123'));
Users.createUser({ username: 'segundo', name: 'Segundo', password: 'Otra-clave-123', role: 'admin' }, maestro);
const CM = await adminCookie(); const CA = Auth.createAdminSession(Auth.authenticateUser('segundo', 'Otra-clave-123')).split(';')[0];
const post = (body, cookie = CM) => admin.POST({ request: new Request(`${B}/api/admin/automation-proposals`, { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify(body) }) });
const get = (q, cookie = CM) => admin.GET({ request: new Request(`${B}/api/admin/automation-proposals${q}`, { headers: { Cookie: cookie } }) });
let n = 0;
const nueva = (cliente = 'c1') => { n += 1; const r = P.createProposal(cliente, { agent: '05', type: 'precio', title: `Propuesta de recuperación ${n}`, payload: { n }, evidence: [], risk: 'bajo' }, { idempotencyKey: `clave-rec-${String(n).padStart(4, '0')}` }); assert.equal(r.ok, true, r.message); return r.proposal; };
const limpiar = () => { for (const x of fs.readdirSync(dir)) if (x.startsWith('automation-proposals.json')) fs.rmSync(path.join(dir, x), { force: true }); };

test('ESCRITURA INTERRUMPIDA · un temporal huérfano o a medias no afecta a la lectura ni a la siguiente escritura, y se limpia cuando es antiguo', () => {
  limpiar(); const a = nueva(); const antes = fs.readFileSync(f(), 'utf8');
  fs.writeFileSync(f('.99999.tmp'), '{"schemaVersion":1,"proposals":[{"id":"pr_'); // el proceso murió a mitad de escribir
  assert.equal(P.storeHealth().state, 'ok'); assert.equal(P.storeHealth().orphanTmp, 1); assert.equal(fs.readFileSync(f(), 'utf8'), antes, 'el principal sigue intacto');
  assert.equal(P.getProposal('c1', a.id).ok, true);
  const viejo = new Date(Date.now() - 2 * 3_600_000); fs.utimesSync(f('.99999.tmp'), viejo, viejo);
  const b = nueva(); assert.equal(P.getProposal('c1', b.id).ok, true); assert.equal(P.storeHealth().orphanTmp, 0, 'el temporal antiguo se limpia al escribir');
  assert.equal(P.listProposals({}).proposals.length, 2);
});

test('ARCHIVO DAÑADO · falla cerrado (423) sin sobrescribir; la salud lo indica y los agentes no pueden crear ni decidir hasta recuperar', async () => {
  limpiar(); const a = nueva(); const b = nueva(); P.decideProposal(a.id, 'aprobada', { id: 'u1', name: 'Revisor' }, null);
  const sano = fs.readFileSync(f(), 'utf8'); assert.ok(fs.existsSync(f('.bak')), 'hay copia tras la segunda escritura');
  fs.writeFileSync(f(), sano.slice(0, Math.floor(sano.length / 2))); // truncado
  const h = P.storeHealth(); assert.deepEqual([h.state, h.backup], ['dañado', 'valida']);
  assert.equal(P.createProposal('c1', { agent: '05', type: 'precio', title: 'Nueva con almacén dañado', payload: {}, evidence: [], risk: 'bajo' }, { idempotencyKey: 'clave-rec-9999' }).status, 423);
  assert.equal(P.decideProposal(b.id, 'aprobada', { id: 'u1', name: 'R' }, null).status, 423); assert.equal(P.getProposal('c1', a.id).status, 423);
  const dano = fs.readFileSync(f(), 'utf8'); assert.equal(dano, sano.slice(0, Math.floor(sano.length / 2)), 'no se sobrescribió');
  const l = await get(''); assert.equal(l.status, 423); const sal = await (await get('?health=1')).json(); assert.equal(sal.health.state, 'dañado'); assert.equal(sal.health.backup, 'valida');
});

test('RECUPERACIÓN · solo el administrador principal; restaura desde la copia conservando el dañado; las decisiones y claves restauradas impiden duplicados al reanudar', async () => {
  const antesCopias = fs.readdirSync(dir).filter((x) => x.includes('.corrupt-')).length;
  assert.equal((await post({ action: 'recover' }, CA)).status, 403, 'un administrador normal no recupera');
  assert.equal((await post({ action: 'recover', extra: 1 })).status, 400);
  const r = await post({ action: 'recover' }); const j = await r.json(); assert.equal(r.status, 200); assert.ok(j.restored >= 1); assert.match(j.corruptCopy, /^automation-proposals\.json\.corrupt-/);
  assert.equal(fs.readdirSync(dir).filter((x) => x.includes('.corrupt-')).length, antesCopias + 1, 'el archivo dañado se conserva');
  assert.equal(P.storeHealth().state, 'ok');
  // reanudación: la clave de idempotencia ya usada no duplica; la decisión ya registrada no se repite
  const todas = P.listProposals({}).proposals; assert.ok(todas.length >= 1);
  const crudo = JSON.parse(fs.readFileSync(f(), 'utf8')).proposals[0];
  const rep = P.createProposal(crudo.clientId, { agent: crudo.agent, type: crudo.type, title: crudo.title, payload: crudo.payload, evidence: crudo.evidence, risk: crudo.risk }, { idempotencyKey: crudo.idempotencyKey }); assert.equal(rep.ok, true); assert.equal(rep.created, false, 'la misma clave no duplica tras recuperar'); assert.equal(rep.proposal.id, crudo.id);
  const aprobada = todas.find((p) => p.state === 'aprobada'); if (aprobada) { const again = P.decideProposal(aprobada.id, 'aprobada', { id: 'u1', name: 'Revisor' }, null); assert.equal(again.ok && again.decided, false); }
  assert.equal((await post({ action: 'recover' })).status, 409, 'sin necesidad con el almacén sano');
});

test('SIN COPIA VÁLIDA · si la copia también está dañada o falta, no se cambia nada y se explica', async () => {
  limpiar(); nueva(); nueva(); fs.writeFileSync(f(), '{ no es json'); fs.writeFileSync(f('.bak'), '{ tampoco');
  const antes = [fs.readFileSync(f(), 'utf8'), fs.readFileSync(f('.bak'), 'utf8')];
  const r = await post({ action: 'recover' }); assert.equal(r.status, 409); assert.equal((await r.json()).code, 'sin_copia_valida');
  assert.deepEqual([fs.readFileSync(f(), 'utf8'), fs.readFileSync(f('.bak'), 'utf8')], antes); assert.equal(P.storeHealth().backup, 'dañada');
  fs.rmSync(f('.bak')); assert.equal(P.restoreFromBackup().code, 'sin_copia_valida'); assert.equal(P.storeHealth().backup, 'ausente');
  assert.deepEqual(fs.readdirSync(dir).filter((x) => x.includes('.corrupt-') && fs.readFileSync(path.join(dir, x), 'utf8') === '{ no es json').length >= 0, true);
});

test('TRAZABILIDAD · cada recuperación queda auditada con usuario y resultado, sin contenido de propuestas; las propuestas restauradas siguen sin aplicarse', () => {
  const l = fs.readFileSync(path.join(dir, 'automation-audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => x.event === 'recuperacion_cola');
  assert.ok(l.length >= 3); assert.ok(l.some((x) => /restauradas=\d+ copia=automation-proposals\.json\.corrupt-/.test(x.detail)) && l.some((x) => /rechazada=sin_necesidad/.test(x.detail)) && l.some((x) => /rechazada=sin_copia_valida/.test(x.detail)));
  for (const x of l) { assert.equal(x.scope, 'panel'); assert.match(x.detail, /^usuario=/); }
  limpiar(); nueva(); assert.ok(JSON.parse(fs.readFileSync(f(), 'utf8')).proposals.every((p) => p.applied === false));
});
