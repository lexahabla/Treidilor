// Extremo a extremo (en proceso, sin n8n ni red): nodos del workflow de entrega → POST /api/automation/v1/proposals → decisión humana en el panel → previsualización → aplicación SIMULADA,
// con la cadena de auditoría coherente, el estado visible para el agente y los datos comerciales intactos. Todo sintético y aislado.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { setupIsolatedData, adminCookie } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-e2e-prop-');
process.env.AUTOMATION_API_ENABLED = 'true'; process.env.AUTOMATION_PROPOSALS_ENABLED = 'true'; process.env.AUTOMATION_APPLY_ENABLED = 'true';
const productos = [{ id: 'p001', slug: 'p001', title: 'Producto uno', price: 40, category: 'Hogar', category_id: 'hogar', merchant: 'Tienda', currency: 'EUR', inStock: true, affiliateUrl: 'https://a.example/x', image: '/i.jpg', description: 'd' }];
const cats = [{ id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: [] }, { id: 'hogar', name: 'Hogar', slug: 'hogar', icon: '🏠', keywords: [] }];
fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(productos)); fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify(cats)); for (const n of ['sections', 'deleted-product-ids']) fs.writeFileSync(path.join(dir, `${n}.json`), '[]');
const G = await import('../automation/build-workflow-propuestas.mjs');
const A = await import('../../src/lib/automationApi.ts');
const R = { prop: await import('../../src/pages/api/automation/v1/proposals/index.ts'), propId: await import('../../src/pages/api/automation/v1/proposals/[id].ts'), admin: await import('../../src/pages/api/admin/automation-proposals.ts') };
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const DATOS = ['products.json', 'categories.json', 'sections.json', 'deleted-product-ids.json'];
const huella = () => DATOS.map((n) => sha(path.join(dir, n))).join('|'); const ANTES = huella();
const wf = JSON.parse(fs.readFileSync(G.SALIDA + '/' + G.ARCHIVO, 'utf8')); const nodo = (n) => wf.nodes.find((x) => x.name === n).parameters.jsCode;
const ejecutar = (js, contexto) => vm.runInNewContext(`(function(){ ${js} \n})()`, { Math, JSON, Object, Array, String, Number, Error, ...contexto }, { timeout: 2000 });
const B = 'http://localhost'; const H = { 'Content-Type': 'application/json', 'X-Automation-Admin': '1' };

test('CADENA COMPLETA · el agente entrega por el workflow, una persona aprueba, y la aplicación SIMULADA deja constancia sin tocar el catálogo', async () => {
  const tok = A.createClient({ name: 'n8n-propuestas', scopes: ['proposals:create'], ratePerMinute: 120 }).token; const cookie = await adminCookie();
  const propuestas = [{ agent: '06', type: 'categoria', title: 'Mover «Producto uno» a Sonido', payload: { productId: 'p001', categoryId: 'sonido' }, evidence: [{ kind: 'texto', value: 'el título y la marca encajan con audio' }], risk: 'bajo' }];
  // 1) Nodos del workflow (sandbox) → petición real a la ruta
  const items = ejecutar(nodo('Preparar propuestas'), { $input: { first: () => ({ json: { proposals: propuestas } }), all: () => [] } });
  const r = items[0].json;
  const creada = await R.prop.POST({ request: new Request(`${B}${G.RUTA_API}`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', 'Idempotency-Key': r.key, 'X-Execution-Id': 'ex-e2e-1' }, body: JSON.stringify(r.body) }) });
  const jc = await creada.json(); assert.equal(creada.status, 201); const id = jc.proposal.id; assert.equal(jc.proposal.state, 'pendiente');
  const resumen = ejecutar(nodo('Resumen'), { $input: { all: () => [{ json: { statusCode: creada.status, body: JSON.stringify(jc) } }] }, $: () => ({ all: () => items }) })[0].json; assert.equal(resumen.creadas, 1);
  // 2) Aplicar antes de aprobar: imposible
  const adm = (body) => R.admin.POST({ request: new Request(`${B}/api/admin/automation-proposals`, { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify(body) }) });
  assert.equal((await adm({ action: 'preview', id })).status, 409);
  // 3) Decisión humana
  const dec = await adm({ action: 'decide', id, decision: 'aprobada', note: 'Revisada' }); assert.equal(dec.status, 200); assert.equal((await dec.json()).applied, false);
  assert.equal(P_application(id), null, 'aprobar no aplica');
  // 4) Previsualización y segunda acción explícita
  const pv = await (await adm({ action: 'preview', id })).json(); assert.equal(pv.success, true); assert.deepEqual(pv.changes, [{ campo: 'category_id', antes: 'hogar', despues: 'sonido' }]);
  assert.equal((await adm({ action: 'apply', id, previewToken: pv.previewToken })).status, 400, 'sin confirmación explícita');
  const ap = await (await adm({ action: 'apply', id, previewToken: pv.previewToken, confirm: true })).json(); assert.equal(ap.applied, true); assert.equal(ap.simulated, true); assert.equal(ap.wroteData, false);
  // 5) El agente ve su estado; el catálogo no cambió; la auditoría cuenta la misma historia
  const vista = await (await R.propId.GET({ request: new Request(`${B}/x`, { headers: { Authorization: `Bearer ${tok}` } }), params: { id } })).json(); assert.equal(vista.proposal.state, 'aprobada'); assert.ok(vista.proposal.decidedAt); assert.ok(!JSON.stringify(vista).includes('Revisada'));
  assert.equal(huella(), ANTES, 'ni catálogo, ni categorías, ni secciones, ni eliminados cambiaron');
  const eventos = fs.readFileSync(path.join(dir, 'automation-audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.detail && l.detail.includes(id)).map((l) => l.event);
  assert.deepEqual(eventos, ['peticion', 'previsualizacion_propuesta', 'decision_propuesta', 'previsualizacion_propuesta', 'aplicacion_propuesta', 'aplicacion_propuesta'], 'cadena de auditoría completa y ordenada: alta, previsualización rechazada (aún sin aprobar), decisión, previsualización, aplicación rechazada (sin confirmación) y aplicación simulada');
  const guardada = JSON.parse(fs.readFileSync(path.join(dir, 'automation-proposals.json'), 'utf8')).proposals[0]; assert.deepEqual(guardada.history.map((h) => h.event), ['creada', 'aprobada', 'aplicacion_simulada']); assert.equal(guardada.applied, false);
});

function P_application(id) { return JSON.parse(fs.readFileSync(path.join(dir, 'automation-proposals.json'), 'utf8')).proposals.find((p) => p.id === id).application; }
