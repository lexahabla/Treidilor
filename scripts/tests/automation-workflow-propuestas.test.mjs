// Workflow de n8n «Entregar propuestas» (local, inactivo): validación estructural propia (el lint de solo lectura no admite POST) y ejecución de sus nodos Code contra la ruta real
// `/api/automation/v1/proposals` (sin n8n ni red: los nodos se ejecutan en un sandbox y la petición HTTP se emula llamando a la ruta). Todo sintético.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-wf-prop-');
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const G = await import('../automation/build-workflow-propuestas.mjs');
const ARCH = path.join(G.SALIDA, G.ARCHIVO);
const wf = JSON.parse(fs.readFileSync(ARCH, 'utf8'));
const nodo = (n) => wf.nodes.find((x) => x.name === n);

test('GENERADOR · el archivo coincide con el generador (comprobación sin escribir) y no depende de la instalación', () => {
  assert.equal(G.main(['--check']), 0);
  assert.equal(fs.readFileSync(ARCH, 'utf8'), G.construirPropuestas());
  assert.ok(!/"instanceId"|"versionId"/.test(fs.readFileSync(ARCH, 'utf8')));
});

test('ESTRUCTURA · inactivo, solo disparador manual, un único HTTP (POST a /proposals), credencial EXCLUSIVA con marcador, sin token y sin programación ni webhook', () => {
  assert.equal(wf.active, false);
  const tipos = wf.nodes.map((n) => n.type);
  assert.deepEqual(tipos.filter((t) => /trigger|webhook|cron|schedule|interval/i.test(t)), ['n8n-nodes-base.manualTrigger']);
  const http = wf.nodes.filter((n) => n.type === 'n8n-nodes-base.httpRequest'); assert.equal(http.length, 1);
  const h = http[0]; assert.equal(h.parameters.method, 'POST'); assert.equal(h.parameters.authentication, 'genericCredentialType'); assert.equal(h.parameters.genericAuthType, 'httpHeaderAuth');
  assert.equal(h.credentials.httpHeaderAuth.name, G.CREDENCIAL); const idLectura = JSON.parse(fs.readFileSync(path.join(RAIZ, 'automation/workflows/investigador-comercial.local.json'), 'utf8')).nodes.find((n) => n.credentials).credentials.httpHeaderAuth.id; assert.equal(h.credentials.httpHeaderAuth.id, idLectura, 'mismo marcador de importación que el resto de workflows (sin id real)');
  assert.match(G.CREDENCIAL, /proposals:create/); assert.notEqual(G.CREDENCIAL, JSON.parse(fs.readFileSync(path.join(RAIZ, 'automation/config/local.json'), 'utf8')).credencialCatalogo, 'credencial distinta de la de lectura');
  const hdr = Object.fromEntries(h.parameters.headerParameters.parameters.map((p) => [p.name, p.value])); assert.match(hdr['Idempotency-Key'], /\$json\.key/); assert.match(hdr['X-Execution-Id'], /\$execution\.id/);
  assert.equal(h.retryOnFail, true); assert.ok(h.maxTries <= 3 && h.waitBetweenTries >= 1000); assert.equal(h.parameters.options.batching.batch.batchSize, 1); assert.ok(h.parameters.options.batching.batch.batchInterval >= 1000); assert.equal(h.parameters.options.redirect.redirect.followRedirects, false);
  const crudo = fs.readFileSync(ARCH, 'utf8'); assert.doesNotMatch(crudo, /tai_[0-9a-f]{16}_|Bearer\s+[A-Za-z0-9]{10,}|PRIVATE KEY/); assert.doesNotMatch(crudo, /treidilor\.com|https:\/\/(www\.)?tradylor/i);
  const nombres = wf.nodes.map((n) => n.name); assert.equal(new Set(nombres).size, nombres.length);
  const destinos = new Set(Object.values(wf.connections).flatMap((c) => c.main.flat().map((x) => x.node)));
  for (const n of wf.nodes.filter((x) => x.type !== 'n8n-nodes-base.stickyNote' && x.type !== 'n8n-nodes-base.manualTrigger')) assert.ok(destinos.has(n.name), `${n.name} sin entrada`);
  for (const [origen, c] of Object.entries(wf.connections)) { assert.ok(nombres.includes(origen)); for (const x of c.main.flat()) assert.ok(nombres.includes(x.node)); }
});

const ejecutar = (js, contexto) => vm.runInNewContext(`(function(){ ${js} \n})()`, { Math, JSON, Object, Array, String, Number, Error, ...contexto }, { timeout: 2000 });
const entrada = (json) => ({ first: () => ({ json }), all: () => [{ json }] });

test('NODO «Preparar propuestas» · hasta 20, clave determinista por contenido, solo hosts locales; sin entrada usa una muestra sintética marcada', () => {
  const js = nodo('Preparar propuestas').parameters.jsCode;
  const p = (n) => ({ agent: '05', type: 'precio', title: `Propuesta ${n}`, payload: { n }, evidence: [{ kind: 'texto', value: 'x' }], risk: 'bajo' });
  const a = ejecutar(js, { $input: entrada({ proposals: [p(1), p(2)] }) }); const b = ejecutar(js, { $input: entrada({ proposals: [p(1), p(2)] }) });
  assert.equal(a.length, 2); assert.deepEqual(a.map((x) => x.json.key), b.map((x) => x.json.key), 'determinista'); assert.notEqual(a[0].json.key, a[1].json.key);
  assert.match(a[0].json.key, /^n8n-[0-9a-f]{16}-\d+$/); assert.ok(/^[A-Za-z0-9._-]{8,80}$/.test(a[0].json.key)); assert.equal(a[0].json.url, `${JSON.parse(fs.readFileSync(path.join(RAIZ, 'automation/config/local.json'), 'utf8')).baseUrl}${G.RUTA_API}`);
  assert.equal(JSON.stringify(ejecutar(js, { $input: entrada({ proposals: [{ ...p(1), payload: { b: 1, a: 2 } }] }) })[0].json.key), JSON.stringify(ejecutar(js, { $input: entrada({ proposals: [{ ...p(1), payload: { a: 2, b: 1 } }] }) })[0].json.key), 'el orden de las claves no cambia la clave');
  const muestra = ejecutar(js, { $input: entrada({}) }); assert.equal(muestra.length, 1); assert.match(muestra[0].json.body.title, /MUESTRA SINTÉTICA/);
  assert.throws(() => ejecutar(js, { $input: entrada({ proposals: [] }) }), /1 a 20/); assert.throws(() => ejecutar(js, { $input: entrada({ proposals: Array.from({ length: 21 }, (_, i) => p(i)) }) }), /1 a 20/);
  for (const malo of ['https://treidilor.com', 'http://otro-host:4350', 'https://tradylor.example']) assert.throws(() => ejecutar(js.replace(/"baseUrl": "[^"]+"/, `"baseUrl": "${malo}"`), { $input: entrada({}) }), /AISLAMIENTO/, malo);
});

test('EJECUCIÓN CONTRA LA RUTA REAL · Preparar → POST /proposals → Resumen: creadas, repetidas al reenviar, rechazadas por contenido sensible y parada ante 401/403/429', async () => {
  process.env.AUTOMATION_API_ENABLED = 'true'; process.env.AUTOMATION_PROPOSALS_ENABLED = 'true';
  const A = await import('../../src/lib/automationApi.ts'); const R = await import('../../src/pages/api/automation/v1/proposals/index.ts');
  const tok = A.createClient({ name: 'n8n-propuestas', scopes: ['proposals:create'], ratePerMinute: 120 }).token; const lectura = A.createClient({ name: 'n8n-lectura', scopes: ['catalog:read'] }).token;
  const prep = nodo('Preparar propuestas').parameters.jsCode; const resumen = nodo('Resumen').parameters.jsCode;
  const lanzar = async (proposals, token) => {
    const items = ejecutar(prep, { $input: entrada({ proposals }) });
    const respuestas = [];
    for (const it of items) { const r = await R.POST({ request: new Request(`http://localhost${G.RUTA_API}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': it.json.key, 'X-Execution-Id': 'ex-77' }, body: JSON.stringify(it.json.body) }) }); respuestas.push({ json: { statusCode: r.status, body: await r.text() } }); }
    return ejecutar(resumen, { $input: { all: () => respuestas }, $: () => ({ all: () => items }) })[0].json;
  };
  const buena = (n) => ({ agent: '05', type: 'precio', title: `Bajada verificada ${n}`, payload: { n }, evidence: [{ kind: 'observacion', value: 'lectura verificada' }], risk: 'medio' });
  const r1 = await lanzar([buena(1), buena(2), { ...buena(3), payload: { nota: 'Bearer abcdefghijklmnop1234567890' } }], tok);
  assert.deepEqual([r1.total, r1.creadas, r1.repetidas, r1.rechazadas, r1.errores, r1.detener], [3, 2, 0, 1, 0, false]); assert.equal(r1.filas[2].resultado, 'rechazada_contenido_sensible');
  const r2 = await lanzar([buena(1), buena(2)], tok); assert.deepEqual([r2.creadas, r2.repetidas], [0, 2], 'reenviar no duplica');
  const r3 = await lanzar([buena(9)], lectura); assert.equal(r3.detener, true); assert.equal(r3.filas[0].estado, 403); assert.match(r3.aviso, /credencial/);
  const guardado = JSON.parse(fs.readFileSync(path.join(process.env.TRADYLOR_DATA_DIR, 'automation-proposals.json'), 'utf8')); assert.equal(guardado.proposals.length, 2); assert.ok(guardado.proposals.every((x) => x.state === 'pendiente' && x.applied === false));
  delete process.env.AUTOMATION_PROPOSALS_ENABLED;
});
