// Cola de propuestas de los agentes (biblioteca, sin ruta HTTP): validación cerrada, idempotencia, límites, aislamiento por cliente, rechazo de credenciales, archivo ilegible y
// AUSENCIA de efectos sobre el catálogo. Todo sintético y en un directorio temporal aislado.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-proposals-');
const P = await import('../../src/lib/automationProposals.ts');
const f = (n) => path.join(dir, n);
const sha = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null);
for (const n of ['products.json', 'categories.json', 'sections.json', 'deleted-product-ids.json']) fs.writeFileSync(f(n), n === 'categories.json' ? '[]' : '[]');
const DATOS = ['products.json', 'categories.json', 'sections.json', 'deleted-product-ids.json'];
const huella = () => DATOS.map((n) => sha(f(n))).join('|');
const ANTES = huella();
const NOW = new Date('2026-11-19T12:00:00Z');
const ok = (over = {}) => ({ agent: '05', type: 'precio', title: 'Bajada verificada de precio en p001', payload: { productId: 'p001', antes: 40, despues: 29.9 }, evidence: [{ kind: 'url', value: 'https://treidilor.com/producto/p001', at: '2026-11-19T10:00:00Z' }, { kind: 'observacion', value: 'dos lecturas verificadas' }], risk: 'medio', ...over });
const meta = (k = 'clave-0001-abcd', e = 'ex-21') => ({ idempotencyKey: k, executionId: e });
const limpiar = () => { for (const n of ['automation-proposals.json', 'automation-proposals.json.bak']) fs.rmSync(f(n), { force: true }); };

test('CREACIÓN · se guarda como pendiente, nunca aplicada, sin la clave de idempotencia ni la huella en la vista pública', () => {
  limpiar();
  const r = P.createProposal('c1', ok(), meta(), NOW);
  assert.equal(r.ok, true); assert.equal(r.created, true); assert.match(r.proposal.id, /^pr_[0-9a-f]{16}$/);
  assert.equal(r.proposal.state, 'pendiente'); assert.equal(r.proposal.applied, false); assert.equal(r.proposal.expiresAt, new Date(NOW.getTime() + 14 * 86_400_000).toISOString());
  assert.ok(!('idempotencyKey' in r.proposal) && !('payloadSha256' in r.proposal));
  assert.equal(P.getProposal('c1', r.proposal.id, NOW).proposal.title, ok().title);
  assert.equal(huella(), ANTES, 'ni productos, ni categorías, ni secciones, ni eliminados cambian');
});

test('IDEMPOTENCIA · misma clave y misma carga devuelve la existente; con otra carga es conflicto; otra clave crea una nueva', () => {
  limpiar();
  const a = P.createProposal('c1', ok(), meta('clave-aaaa-1111'), NOW); const b = P.createProposal('c1', ok(), meta('clave-aaaa-1111'), NOW);
  assert.equal(b.created, false); assert.equal(b.proposal.id, a.proposal.id);
  assert.equal(P.createProposal('c1', ok({ title: 'Otro título distinto' }), meta('clave-aaaa-1111'), NOW).code, 'idempotencia_conflicto');
  assert.equal(P.createProposal('c1', ok(), meta('clave-bbbb-2222'), NOW).created, true);
  assert.equal(P.listProposals({}, NOW).proposals.length, 2);
  assert.equal(P.createProposal('c2', ok(), meta('clave-aaaa-1111'), NOW).created, true, 'la clave es por cliente');
  assert.equal(P.createProposal('c1', { ...ok(), payload: { antes: 40, despues: 29.9, productId: 'p001' } }, meta('clave-aaaa-1111'), NOW).created, false, 'el orden de las claves no cambia la huella');
});

test('VALIDACIÓN CERRADA · agente, tipo, título, carga, riesgo, evidencias, caducidad, campos desconocidos y Idempotency-Key', () => {
  limpiar();
  const casos = [[ok({ agent: '14' }), 'agente_no_valido'], [ok({ type: 'borrar_catalogo' }), 'tipo_no_valido'], [ok({ title: 'ab' }), 'titulo_no_valido'], [ok({ title: 'x'.repeat(201) }), 'titulo_no_valido'], [ok({ payload: [1] }), 'carga_no_valida'],
    [ok({ risk: 'critico' }), 'riesgo_no_valido'], [ok({ evidence: [{ kind: 'url', value: 'javascript:alert(1)' }] }), 'evidencia_url_no_valida'], [ok({ evidence: [{ kind: 'url', value: 'https://u:p@x.example/' }] }), 'evidencia_url_no_valida'],
    [ok({ evidence: [{ kind: 'otro', value: 'x' }] }), 'evidencia_no_valida'], [ok({ evidence: new Array(21).fill({ kind: 'texto', value: 'x' }) }), 'evidencias_no_validas'], [ok({ ttlDays: 0 }), 'caducidad_no_valida'], [ok({ ttlDays: 61 }), 'caducidad_no_valida'],
    [{ ...ok(), aplicar: true }, 'campos_no_permitidos'], [null, 'propuesta_no_valida'], [ok({ payload: { x: 'a'.repeat(40_000) } }), 'carga_demasiado_grande']];
  for (const [entrada, codigo] of casos) assert.equal(P.createProposal('c1', entrada, meta(), NOW).code, codigo, codigo);
  for (const k of [undefined, '', 'corta', 'con espacios 12345', 'x'.repeat(81)]) assert.equal(P.createProposal('c1', ok(), { idempotencyKey: k }, NOW).code, 'idempotency_key_obligatoria');
  assert.equal(P.createProposal('c1', ok(), { idempotencyKey: 'clave-0001-abcd', executionId: 'ex 1;' }, NOW).code, 'ejecucion_no_valida');
  assert.equal(fs.existsSync(f('automation-proposals.json')), false, 'una propuesta rechazada no crea archivo');
});

test('CREDENCIALES · se rechaza cualquier forma de token, clave o secreto en título, carga o evidencias', () => {
  limpiar();
  const tokens = ['tai_0123456789abcdef_ABCDEFGHIJKLMNOPQRSTUVWX', 'Bearer abcdefghijklmnop1234567890', '-----BEGIN PRIVATE KEY-----', 'sk-ABCDEFGHIJKLMNOP1234', 'ghp_ABCDEFGHIJKLMNOPQRSTUV', 'AKIAABCDEFGHIJKLMNOP'];
  for (const t of tokens) {
    for (const e of [ok({ title: `Propuesta con ${t}` }), ok({ payload: { nota: t } }), ok({ evidence: [{ kind: 'texto', value: t }] })]) assert.equal(P.createProposal('c1', e, meta(), NOW).code, 'contenido_sensible', t.slice(0, 12));
  }
  assert.equal(fs.existsSync(f('automation-proposals.json')), false);
});

test('AISLAMIENTO · un cliente no ve ni distingue las propuestas de otro; el id inventado tampoco', () => {
  limpiar();
  const a = P.createProposal('c1', ok(), meta(), NOW).proposal;
  assert.equal(P.getProposal('c2', a.id, NOW).code, 'no_encontrada'); assert.equal(P.getProposal('c1', 'pr_ffffffffffffffff', NOW).code, 'no_encontrada'); assert.equal(P.getProposal('c1', '../../x', NOW).code, 'no_encontrada');
  assert.equal(P.getProposal('c1', a.id, NOW).ok, true);
});

test('CADUCIDAD Y LÍMITES · una propuesta vencida se ve «caducada»; el tope por cliente y el global frenan la cola', () => {
  limpiar();
  const a = P.createProposal('c1', ok({ ttlDays: 1 }), meta('clave-ttl-0001'), NOW).proposal;
  const despues = new Date(NOW.getTime() + 2 * 86_400_000);
  assert.equal(P.getProposal('c1', a.id, despues).proposal.state, 'caducada'); assert.equal(P.listProposals({ state: 'pendiente' }, despues).proposals.length, 0);
  limpiar();
  for (let i = 0; i < P.LIMITS.maxPendingPerClient; i += 1) assert.equal(P.createProposal('c1', ok({ title: `Propuesta ${i}` }), meta(`clave-lim-${String(i).padStart(4, '0')}`), NOW).created, true);
  assert.equal(P.createProposal('c1', ok({ title: 'Una más de la cuenta' }), meta('clave-lim-extra'), NOW).code, 'limite_pendientes');
  assert.equal(P.createProposal('c2', ok(), meta('clave-otro-cliente'), NOW).created, true, 'el tope es por cliente');
  limpiar();
});

test('ARCHIVO ILEGIBLE · falla cerrado, no se sobrescribe y no hay temporales', () => {
  limpiar(); fs.writeFileSync(f('automation-proposals.json'), '{ no es json');
  const r = P.createProposal('c1', ok(), meta(), NOW); assert.equal(r.code, 'almacen_ilegible'); assert.equal(r.status, 423);
  assert.equal(fs.readFileSync(f('automation-proposals.json'), 'utf8'), '{ no es json'); assert.equal(P.getProposal('c1', 'pr_0123456789abcdef', NOW).status, 423);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
  limpiar();
});

test('SIN EFECTOS · no existe función que aplique, la biblioteca no importa almacenes del catálogo y solo las rutas de propuestas la usan', () => {
  assert.equal(huella(), ANTES);
  assert.deepEqual(Object.keys(P).filter((k) => /apply|aplicar|approve|aprobar|delete|remove/i.test(k)), []);
  const fuente = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../src/lib/automationProposals.ts'), 'utf8');
  assert.doesNotMatch(fuente.replace(/\/\*[\s\S]*?\*\//g, ''), /productStore|catalogStore|homeLayout|categories['"]|offerRefresh|writeProducts/);
  const rutas = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../src/pages');
  const usos = []; const rec = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) rec(p); else if (/\.(ts|astro)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('automationProposals')) usos.push(e.name); } }; rec(rutas);
  assert.deepEqual(usos.sort(), ['[id].ts', 'automation-proposals.ts', 'index.ts'], 'solo las rutas /proposals (agentes) y /api/admin/automation-proposals (panel) usan la cola');
});
