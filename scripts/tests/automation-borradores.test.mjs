// D05 · `drafts:write`: borradores de texto de los agentes (crear y consultar, nunca publicar). Interruptor propio, alcance exclusivo, aislamiento entre clientes, idempotencia,
// límites, rechazo de secretos y HTML, trazabilidad y ausencia de escritura comercial. Todo sintético y aislado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-borradores-');
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const A = await import('../../src/lib/automationApi.ts');
const D = await import('../../src/lib/automationDrafts.ts');
const R = await import('../../src/pages/api/automation/v1/drafts/index.ts');
const RI = await import('../../src/pages/api/automation/v1/drafts/[id].ts');
const B = 'http://localhost/api/automation/v1/drafts';
const on = () => { process.env.AUTOMATION_API_ENABLED = 'true'; process.env.AUTOMATION_DRAFTS_ENABLED = 'true'; };
const off = () => { delete process.env.AUTOMATION_DRAFTS_ENABLED; };
const borrador = (extra = {}) => ({ agent: '08', kind: 'ficha', title: 'Ficha de la cafetera X', body: 'Texto plano de la ficha.\nSegunda línea.', tags: ['cocina'], sources: ['https://fuente.example/a'], ...extra });
const post = (tok, body, key = 'clave-borrador-1', extra = {}) => R.POST({ request: new Request(B, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) }) });
const cliente = (nombre, scopes = ['drafts:write'], extra = {}) => A.createClient({ name: nombre, scopes, ...extra });
const get = (tok, id) => RI.GET({ request: new Request(`${B}/${id}`, { headers: { Authorization: `Bearer ${tok}` } }), params: { id } });
const lista = (tok) => R.GET({ request: new Request(B, { headers: { Authorization: `Bearer ${tok}` } }), url: new URL(B) });

test('INTERRUPTOR · apagado por defecto: 404 indistinguible aunque la API esté encendida y la credencial sea válida', async () => {
  process.env.AUTOMATION_API_ENABLED = 'true'; off(); const c = cliente('agente-08'); assert.equal(c.ok, true);
  assert.equal(A.featureEnabled('drafts'), false); assert.equal((await post(c.token, borrador())).status, 404); assert.equal((await get(c.token, 'dr_0000000000000000')).status, 404);
  process.env.AUTOMATION_API_ENABLED = 'false'; process.env.AUTOMATION_DRAFTS_ENABLED = 'true'; assert.equal(A.featureEnabled('drafts'), false, 'subordinado al interruptor general'); assert.equal((await post(c.token, borrador())).status, 404);
  assert.equal(fs.existsSync(path.join(dir, 'automation-drafts.json')), false, 'apagado = nada escrito');
});

test('ALCANCE EXCLUSIVO · no se combina con otros alcances ni lo sustituye otro; un token de lectura o de propuestas no puede crear borradores', async () => {
  on(); assert.ok(A.AUTOMATION_SCOPES.includes('drafts:write')); assert.ok(A.EXCLUSIVE_SCOPES.includes('drafts:write'));
  for (const otro of ['catalog:read', 'proposals:create', 'import:simulate']) assert.equal(cliente(`mezcla-${otro}`, ['drafts:write', otro]).code, 'alcance_exclusivo');
  for (const s of ['catalog:read', 'proposals:create']) { const c = cliente(`solo-${s}`, [s]); assert.equal((await post(c.token, borrador(), `clave-${s}-xx`)).status, 403); }
  assert.equal((await lista(cliente('otro-lector', ['catalog:read']).token)).status, 403);
  assert.equal((await post('tai_0000000000000000_' + 'x'.repeat(43), borrador())).status, 401); assert.equal((await post('', borrador())).status, 401);
  assert.equal((await post(cliente('escritor').token, borrador(), 'clave-valida-w1')).status, 201);
});

test('CREAR Y CONSULTAR · 201, vista sin datos internos, published=false y estado «borrador»; consulta por id y listado sin cuerpo', async () => {
  on(); const c = cliente('crea'); const r = await post(c.token, borrador(), 'clave-crear-001', { 'X-Execution-Id': 'ex-d05' }); assert.equal(r.status, 201);
  const j = await r.json(); assert.equal(j.schema, 'automation-draft/1'); assert.equal(j.repeated, false); const d = j.draft;
  assert.equal(d.state, 'borrador'); assert.equal(d.published, false); assert.match(d.id, /^dr_[0-9a-f]{16}$/); assert.equal(d.agent, '08'); assert.equal(d.history[0].event, 'creado');
  for (const k of ['idempotencyKey', 'contentSha256', 'clientId']) assert.equal(k in d, false, `no expone ${k}`);
  const g = await get(c.token, d.id); assert.equal(g.status, 200); assert.equal((await g.json()).draft.body, borrador().body);
  const l = await lista(c.token); const lj = await l.json(); assert.equal(l.status, 200); assert.equal(lj.drafts.length, 1); assert.equal('body' in lj.drafts[0], false);
  const guardado = JSON.parse(fs.readFileSync(path.join(dir, 'automation-drafts.json'), 'utf8')); const mio = guardado.drafts.find((x) => x.id === d.id); assert.equal(mio.published, false); assert.equal(mio.clientId, c.client.id); assert.ok(guardado.drafts.every((x) => x.published === false && x.state === 'borrador'));
});

test('SIN PUBLICAR NI EDITAR · solo POST y GET existen; PUT/PATCH/DELETE → 405; no hay campo para publicar y el cuerpo no puede traerlo', async () => {
  on(); const c = cliente('sinpub'); for (const m of ['PUT', 'PATCH', 'DELETE']) { const r = await R.ALL({ request: new Request(B, { method: m, headers: { Authorization: `Bearer ${c.token}` } }) }); assert.equal(r.status, 405, m); }
  for (const extra of [{ published: true }, { state: 'publicado' }, { publish: true }, { status: 'publicado' }]) { const r = await post(c.token, borrador(extra), `clave-pub-${Object.keys(extra)[0]}`); assert.equal(r.status, 400); assert.equal((await r.json()).code, 'campos_no_permitidos'); }
  const src = ['src/lib/automationDrafts.ts', 'src/pages/api/automation/v1/drafts/index.ts', 'src/pages/api/automation/v1/drafts/[id].ts'].map((f) => fs.readFileSync(path.join(RAIZ, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')).join('\n');
  assert.doesNotMatch(src, /published:\s*true|fetch\s*\(|node:https?|node:net|child_process|export function (publish|update|delete|remove|edit)/i, 'sin publicación, edición, borrado ni red');
  assert.match(src, /dataFile\('automation-drafts\.json'\)/); for (const prohibido of ['products.json', 'categories.json', 'home-layout', 'automation-proposals.json']) assert.ok(!src.includes(prohibido), `no toca ${prohibido}`);
});

test('AISLAMIENTO · un cliente no ve, lista ni adivina los borradores de otro (404) y las claves de idempotencia no se cruzan', async () => {
  on(); const a = cliente('cliente-a'); const b = cliente('cliente-b'); const ra = await (await post(a.token, borrador({ title: 'Borrador de A' }), 'clave-compartida')).json();
  const rb = await post(b.token, borrador({ title: 'Borrador de B' }), 'clave-compartida'); assert.equal(rb.status, 201, 'la misma clave en otro cliente es otro borrador'); assert.notEqual((await rb.json()).draft.id, ra.draft.id);
  assert.equal((await get(b.token, ra.draft.id)).status, 404);
  const lb = await (await lista(b.token)).json(); assert.ok(lb.drafts.length >= 1 && lb.drafts.every((d) => d.title === 'Borrador de B')); assert.equal((await get(a.token, 'zz')).status, 404);
});

test('IDEMPOTENCIA · mismo contenido y clave = 200 sin duplicar; otro contenido con la misma clave = 409; sin clave = 400', async () => {
  on(); const c = cliente('idem'); const k = 'clave-idempotente'; const a = await post(c.token, borrador(), k); assert.equal(a.status, 201); const id = (await a.json()).draft.id;
  const b = await post(c.token, borrador(), k); assert.equal(b.status, 200); const bj = await b.json(); assert.equal(bj.repeated, true); assert.equal(bj.draft.id, id);
  const x = await post(c.token, borrador({ body: 'Otro texto distinto.' }), k); assert.equal(x.status, 409); assert.equal((await x.json()).code, 'idempotencia_conflicto');
  assert.equal((await post(c.token, borrador(), null)).status, 400); assert.equal((await post(c.token, borrador(), 'corta')).status, 400); assert.equal((await post(c.token, borrador(), 'clave-valida-ok', { 'X-Execution-Id': 'mal id!' })).status, 400);
  const n = JSON.parse(fs.readFileSync(path.join(dir, 'automation-drafts.json'), 'utf8')).drafts.filter((d) => d.clientId === c.client.id).length; assert.equal(n, 1);
});

test('VALIDACIÓN Y SECRETOS · tipos, tamaños, HTML, enlaces con credenciales, caracteres de control y claves; nada de eso llega al disco', async () => {
  on(); const c = cliente('valida'); const disco = () => (fs.existsSync(path.join(dir, 'automation-drafts.json')) ? fs.readFileSync(path.join(dir, 'automation-drafts.json'), 'utf8') : '');
  const casos = [
    [borrador({ agent: '99' }), 400, 'agente_no_valido'], [borrador({ kind: 'publicacion' }), 400, 'tipo_no_valido'], [borrador({ title: 'ab' }), 400, 'titulo_no_valido'], [borrador({ body: '   ' }), 400, 'cuerpo_no_valido'],
    [borrador({ body: 'x'.repeat(21 * 1024) }), 413, 'cuerpo_demasiado_grande'], [borrador({ body: 'hola <script>alert(1)</script>' }), 422, 'html_no_permitido'], [borrador({ body: 'ok\u0001mal' }), 400, 'cuerpo_no_valido'],
    [borrador({ sources: ['https://user:pass@fuente.example/'] }), 400, 'fuentes_no_validas'], [borrador({ sources: ['javascript:alert(1)'] }), 400, 'fuentes_no_validas'], [borrador({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }), 400, 'etiquetas_no_validas'],
    [borrador({ body: 'La clave es Bearer abcdefghijklmnop1234567890 no la compartas' }), 422, 'contenido_sensible'], [borrador({ notes: `tai_0123456789abcdef_${'A'.repeat(43)}` }), 422, 'contenido_sensible'], [borrador({ body: '-----BEGIN PRIVATE KEY-----\nabc' }), 422, 'contenido_sensible'],
  ];
  for (const [b, status, code] of casos) { const r = await post(c.token, b, `clave-val-${code}-${status}`); assert.equal(r.status, status, code); assert.equal((await r.json()).code, code); }
  assert.equal((await post(c.token, '{no es json')).status, 400); assert.equal((await R.POST({ request: new Request(B, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'text/plain', 'Idempotency-Key': 'clave-texto-1' }, body: 'x' }) })).status, 415);
  assert.equal((await post(c.token, 'x'.repeat(41 * 1024), 'clave-grande-001')).status, 413); assert.ok(!/Bearer abcdefghijklmnop|BEGIN PRIVATE|<script>/.test(disco()), 'ningún contenido rechazado llega al disco');
});

test('LÍMITES · por cliente y por minuto (429); la auditoría registra el borrador sin su contenido', async () => {
  on(); const c = cliente('limites'); const rpm = cliente('rpm', ['drafts:write'], { ratePerMinute: 2 });
  for (let i = 0; i < D.DRAFT_LIMITS.perClient; i += 1) { const r = D.createDraft(c.client.id, borrador({ title: `Borrador ${i}` }), { idempotencyKey: `clave-limite-${i}` }); assert.equal(r.ok, true, `${i}`); }
  const extra = D.createDraft(c.client.id, borrador({ title: 'Uno más' }), { idempotencyKey: 'clave-limite-extra' }); assert.deepEqual([extra.ok, extra.status, extra.code], [false, 429, 'limite_borradores']);
  const estados = []; for (let i = 0; i < 4; i += 1) estados.push((await post(rpm.token, borrador({ title: `Ritmo ${i}` }), `clave-rpm-${i}-xx`)).status); assert.ok(estados.includes(429), `esperaba un 429: ${estados}`);
  const auditoria = fs.readFileSync(path.join(dir, 'automation-audit.jsonl'), 'utf8'); assert.match(auditoria, /borrador=dr_/); assert.doesNotMatch(auditoria, /Texto plano de la ficha|Borrador \d+/, 'la auditoría no guarda el contenido');
});

test('ARCHIVO ILEGIBLE Y AUSENCIA DE ESCRITURA COMERCIAL · un almacén dañado no se sobrescribe (423) y crear borradores no toca catálogo, categorías, secciones, portada ni propuestas', async () => {
  on(); const nombres = ['products.json', 'categories.json', 'sections.json', 'deleted-product-ids.json', 'home-layout.json', 'automation-proposals.json'];
  const leer = (n) => (fs.existsSync(path.join(dir, n)) ? fs.readFileSync(path.join(dir, n), 'utf8') : null); const antes = nombres.map((n) => [n, leer(n)]);
  const c = cliente('integridad'); assert.equal((await post(c.token, borrador({ title: 'Borrador válido' }), 'clave-integridad-1')).status, 201);
  for (const [n, v] of antes) assert.equal(leer(n), v, `${n} intacto`);
  const f = path.join(dir, 'automation-drafts.json'); fs.writeFileSync(f, '{roto'); const r = await post(c.token, borrador({ title: 'Otro borrador' }), 'clave-integridad-2'); assert.equal(r.status, 423); assert.equal(fs.readFileSync(f, 'utf8'), '{roto', 'no se sobrescribe un archivo dañado');
});
