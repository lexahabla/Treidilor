// Panel de propuestas (API de administración + página): sesión de administrador y CSRF, responsable = usuario de la sesión, decisión ÚNICA e irreversible, idempotencia,
// conflictos, caducidad, historial, aislamiento de los agentes, trazabilidad y AUSENCIA TOTAL de aplicación (aprobar no cambia catálogo, precios, categorías, portada ni importaciones).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-propuestas-panel-');
for (const k of ['AUTOMATION_API_ENABLED', 'AUTOMATION_PROPOSALS_ENABLED']) delete process.env[k];
for (const n of ['categories.json', 'sections.json', 'deleted-product-ids.json']) fs.writeFileSync(path.join(dir, n), '[]');
fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify([{ id: 'p001', title: 'Producto', price: 10, category: 'x', merchant: 'T', affiliateUrl: 'https://a.example/', image: '/i.jpg', description: 'd' }]));
const A = await import('../../src/lib/automationApi.ts');
const P = await import('../../src/lib/automationProposals.ts');
const Auth = await import('../../src/lib/adminAuth.ts');
const Users = await import('../../src/lib/userStore.ts');
const admin = await import('../../src/pages/api/admin/automation-proposals.ts');
const agentGet = await import('../../src/pages/api/automation/v1/proposals/[id].ts');
const B = 'http://localhost';
const sha = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null);
const DATOS = ['products.json', 'categories.json', 'sections.json', 'deleted-product-ids.json'];
const huella = () => DATOS.map((n) => sha(path.join(dir, n))).join('|');
const ANTES = huella();

const maestro = Users.toPublicUser(Auth.authenticateUser('tester', 'Test-pass-123'));
Users.createUser({ username: 'segundo', name: 'Segundo Admin', password: 'Otra-clave-123', role: 'admin' }, maestro);
Users.createUser({ username: 'comun', name: 'Usuario Común', password: 'Comun-clave-123', role: 'user' }, maestro);
const cookieDe = (u, p) => Auth.createAdminSession(Auth.authenticateUser(u, p)).split(';')[0];
const C1 = await adminCookie(); const C2 = cookieDe('segundo', 'Otra-clave-123'); const CU = cookieDe('comun', 'Comun-clave-123');
const H = { 'Content-Type': 'application/json', 'X-Automation-Admin': '1' };
const get = (q, cookie = C1) => admin.GET({ request: new Request(`${B}/api/admin/automation-proposals${q}`, { headers: cookie ? { Cookie: cookie } : {} }) });
const post = (body, { cookie = C1, headers = H, raw } = {}) => admin.POST({ request: new Request(`${B}/api/admin/automation-proposals`, { method: 'POST', headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: raw ?? JSON.stringify(body) }) });
const ok = (over = {}) => ({ agent: '05', type: 'precio', title: 'Bajada verificada de precio en p001', payload: { productId: 'p001', antes: 35, despues: 29.9 }, evidence: [{ kind: 'url', value: 'https://treidilor.com/producto/p001' }, { kind: 'observacion', value: 'dos lecturas' }], risk: 'medio', ...over });
let n = 0; const nueva = (cliente, over = {}, now) => { n += 1; const r = P.createProposal(cliente, ok({ title: `Propuesta número ${n}`, ...over }), { idempotencyKey: `clave-panel-${String(n).padStart(4, '0')}` }, now); assert.equal(r.ok, true, r.message); return r.proposal; };

test('APAGADO Y ACCESO · sin interruptor 404; con él, sin sesión o con un usuario común 401; solo administradores', async () => {
  process.env.AUTOMATION_API_ENABLED = 'true';
  assert.equal((await get('', C1)).status, 404); assert.equal((await post({ action: 'decide' })).status, 404);
  process.env.AUTOMATION_PROPOSALS_ENABLED = 'true';
  assert.equal((await get('', null)).status, 401); assert.equal((await get('', CU)).status, 401, 'un usuario común no entra'); assert.equal((await post({}, { cookie: null })).status, 401); assert.equal((await post({}, { cookie: CU })).status, 401);
  assert.equal((await get('', C1)).status, 200);
});

test('CSRF Y ENTRADA · exige misma origen, cabecera y JSON; rechaza campos extra (el responsable lo fija la sesión), acciones y decisiones inválidas y cuerpos grandes', async () => {
  const p = nueva('c1');
  const base = { action: 'decide', id: p.id, decision: 'aprobada' };
  assert.equal((await post(base, { headers: { 'Content-Type': 'application/json' } })).status, 403, 'sin X-Automation-Admin');
  assert.equal((await post(base, { headers: { 'Content-Type': 'text/plain', 'X-Automation-Admin': '1' } })).status, 403);
  assert.equal((await post(base, { headers: { ...H, Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } })).status, 403, 'otro origen');
  assert.equal((await post({ ...base, by: 'otro-usuario' })).status, 400, 'no se acepta responsable por el cuerpo');
  assert.equal((await post({ ...base, action: 'delete' })).status, 400); assert.equal((await post({ ...base, decision: 'aplicada' })).status, 400); assert.equal((await post({ action: 'decide', decision: 'aprobada' })).status, 400);
  assert.equal((await post(null, { raw: '{no json' })).status, 400); assert.equal((await post(null, { raw: JSON.stringify({ ...base, note: 'x'.repeat(5000) }) })).status, 413);
  assert.equal((await post({ ...base, note: 'x'.repeat(301) })).status, 400); assert.equal((await post({ ...base, note: 'Bearer abcdefghijklmnop1234567890' })).status, 422); assert.equal((await post({ ...base, id: 'pr_ffffffffffffffff' })).status, 404);
  assert.equal(P.getProposalAdmin(p.id).proposal.state, 'pendiente', 'ninguna petición inválida decidió nada');
  for (const m of ['PUT', 'DELETE', 'PATCH']) { const r = await admin.ALL({ request: new Request(`${B}/x`, { method: m, headers: { Cookie: C1 } }) }); assert.equal(r.status, 405); assert.equal(r.headers.get('allow'), 'GET, POST'); }
});

test('LISTADO Y DETALLE · recuentos por estado, filtros validados, detalle completo con evidencias e historial y nombres de cliente', async () => {
  const cli = A.createClient({ name: 'n8n-propuestas', scopes: ['proposals:create'] }); assert.equal(cli.ok, true);
  const mia = nueva(cli.client.id, { agent: '09', risk: 'alto' });
  const lista = await (await get('')).json(); assert.equal(lista.success, true); assert.ok(lista.counts.pendiente >= 2);
  assert.equal(lista.clients[cli.client.id], 'n8n-propuestas'); assert.ok(!JSON.stringify(lista).includes('idempotencyKey'));
  assert.ok((await (await get('?state=pendiente&agent=09')).json()).proposals.every((x) => x.agent === '09'));
  for (const q of ['?state=otro', '?agent=99', '?limit=abc', '?x=1', '?limit=1000']) assert.equal((await get(q)).status, 400, q);
  const d = await (await get(`?id=${mia.id}`)).json(); assert.equal(d.proposal.id, mia.id); assert.equal(d.proposal.evidence.length, 2); assert.equal(d.proposal.history[0].event, 'creada'); assert.equal(d.proposal.applied, false);
  assert.equal((await get('?id=pr_ffffffffffffffff')).status, 404); assert.equal((await get('?id=../../x')).status, 404);
});

test('DECISIÓN · el responsable es la persona de la sesión; única e irreversible; idempotente para ella; conflicto para otra persona o decisión contraria; queda historial', async () => {
  const p = nueva('c1');
  const a = await post({ action: 'decide', id: p.id, decision: 'aprobada', note: 'Revisada con las evidencias' }); const ja = await a.json();
  assert.equal(a.status, 200); assert.equal(ja.decided, true); assert.equal(ja.applied, false); assert.match(ja.notice, /No se ha aplicado/);
  assert.equal(ja.proposal.state, 'aprobada'); assert.equal(ja.proposal.decision.by.id, maestro.id); assert.equal(ja.proposal.decision.by.name, maestro.name); assert.equal(ja.proposal.decision.note, 'Revisada con las evidencias');
  assert.deepEqual(ja.proposal.history.map((h) => h.event), ['creada', 'aprobada']);
  const rep = await (await post({ action: 'decide', id: p.id, decision: 'aprobada' })).json(); assert.equal(rep.decided, false); assert.equal(rep.proposal.history.length, 2, 'repetir la misma decisión no añade historial');
  const contraria = await post({ action: 'decide', id: p.id, decision: 'rechazada' }); assert.equal(contraria.status, 409); assert.equal((await contraria.json()).code, 'ya_decidida');
  const otra = await post({ action: 'decide', id: p.id, decision: 'aprobada' }, { cookie: C2 }); assert.equal(otra.status, 409, 'otra persona no puede repetir ni cambiar la decisión');
  const q = nueva('c1'); const r = await post({ action: 'decide', id: q.id, decision: 'rechazada' }, { cookie: C2 }); const jr = await r.json(); assert.equal(jr.proposal.decision.by.id !== maestro.id, true); assert.equal(jr.proposal.state, 'rechazada');
  assert.equal((await post({ action: 'decide', id: q.id, decision: 'aprobada' })).status, 409, 'una rechazada no se puede aprobar después');
  const lista = await (await get('?state=aprobada')).json(); assert.ok(lista.proposals.some((x) => x.id === p.id)); assert.ok(lista.counts.aprobada >= 1 && lista.counts.rechazada >= 1);
});

test('CADUCIDAD · una propuesta vencida se ve «caducada» y ya no se puede decidir', async () => {
  const antes = new Date(Date.now() - 3 * 86_400_000); const p = nueva('c1', { ttlDays: 1 }, antes);
  const d = await (await get(`?id=${p.id}`)).json(); assert.equal(d.proposal.state, 'caducada');
  const r = await post({ action: 'decide', id: p.id, decision: 'aprobada' }); assert.equal(r.status, 409); assert.equal((await r.json()).code, 'caducada');
  assert.ok((await (await get('?state=caducada')).json()).proposals.some((x) => x.id === p.id));
});

test('AISLAMIENTO DE AGENTES · el cliente que propuso ve el estado y la fecha, pero no quién decidió ni la nota; otro cliente no la ve', async () => {
  const cli = A.createClient({ name: 'agente-a', scopes: ['proposals:create'], ratePerMinute: 120 }); const otro = A.createClient({ name: 'agente-b', scopes: ['proposals:create'], ratePerMinute: 120 });
  const p = nueva(cli.client.id); await post({ action: 'decide', id: p.id, decision: 'aprobada', note: 'NOTA-INTERNA-DEL-PROPIETARIO' });
  const ver = (token) => agentGet.GET({ request: new Request(`${B}/x`, { headers: { Authorization: `Bearer ${token}` } }), params: { id: p.id } });
  process.env.AUTOMATION_PROPOSALS_ENABLED = 'true'; A.resetAutomationLimits();
  const mio = await ver(cli.token); const j = await mio.json(); assert.equal(mio.status, 200); assert.equal(j.proposal.state, 'aprobada'); assert.ok(j.proposal.decidedAt);
  const crudo = JSON.stringify(j); for (const s of ['NOTA-INTERNA-DEL-PROPIETARIO', maestro.name, maestro.id, 'decision', 'history']) assert.ok(!crudo.includes(s), `el agente ve «${s}»`);
  assert.equal((await ver(otro.token)).status, 404);
});

test('SIN APLICACIÓN · aprobar no cambia catálogo, precios, categorías, secciones ni eliminados; la propuesta sigue `applied:false`; no existe función que aplique', () => {
  assert.equal(huella(), ANTES);
  const guardado = JSON.parse(fs.readFileSync(path.join(dir, 'automation-proposals.json'), 'utf8'));
  assert.ok(guardado.proposals.some((p) => p.state === 'aprobada')); assert.ok(guardado.proposals.every((p) => p.applied === false));
  assert.deepEqual(Object.keys(P).filter((k) => /apply|aplicar|publish|activate/i.test(k)), []);
  const nuevos = fs.readdirSync(dir).filter((x) => !DATOS.includes(x) && x !== 'images').sort(); for (const f of nuevos) assert.match(f, /^(automation-(proposals|clients|audit)|users)/, `archivo inesperado: ${f}`);
});

test('TRAZABILIDAD · cada decisión queda en la auditoría con la propuesta, la decisión y el usuario, sin notas ni cargas', () => {
  const lineas = fs.readFileSync(path.join(dir, 'automation-audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.event === 'decision_propuesta');
  assert.ok(lineas.length >= 3); for (const l of lineas) { assert.match(l.detail, /^propuesta=pr_[0-9a-f]{16} decision=(aprobada|rechazada) usuario=/); assert.equal(l.scope, 'panel'); }
  const crudo = fs.readFileSync(path.join(dir, 'automation-audit.jsonl'), 'utf8'); for (const s of ['NOTA-INTERNA-DEL-PROPIETARIO', 'Revisada con las evidencias', 'antes']) assert.ok(!crudo.includes(s), `la auditoría contiene «${s}»`);
});

test('ESTÁTICO · la página es solo para administradores, no se cachea, no usa innerHTML ni set:html y la ruta solo importa la cola, la sesión y la API de automatización', () => {
  const raiz = new URL('../../', import.meta.url);
  const pag = fs.readFileSync(new URL('src/pages/upayp1b4/propuestas.astro', raiz), 'utf8');
  assert.match(pag, /role !== 'admin'/); assert.match(pag, /no-store/); assert.doesNotMatch(pag, /innerHTML|insertAdjacentHTML|set:html|outerHTML|document\.write|eval\(/);
  assert.match(pag, /noopener noreferrer nofollow/); assert.match(pag, /protocol === 'http:'/);
  const nav = fs.readFileSync(new URL('src/components/AdminNav.astro', raiz), 'utf8'); assert.match(nav, /user\.role === 'admin' \? \[\{ id: 'propuestas'/);
  const ruta = fs.readFileSync(new URL('src/pages/api/admin/automation-proposals.ts', raiz), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(ruta, /productStore|writeProducts|upsert|catalogStore|offerRefresh|homeLayout|categories['"]|writeFileSync|appendFileSync/i);
  assert.deepEqual([...ruta.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort(), ['../../../lib/adminAuth', '../../../lib/alertsHttp', '../../../lib/automationApi', '../../../lib/automationApply', '../../../lib/automationProposals', 'astro'].sort());
});
