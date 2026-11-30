// RUTA HTTP DE INVESTIGACIÓN (`POST /api/automation/v1/research/search`) de extremo a extremo con autenticación REAL de la API de automatización: no es un proxy abierto.
// Sin token → 401; token de otro alcance → 403; interruptor apagado (por defecto) → no disponible; con su credencial exclusiva y el interruptor → citas https y consumo
// contabilizado (créditos reales de la respuesta) en research-usage.jsonl y research-sources.jsonl, sin la clave. Tavily SIMULADO: ninguna llamada sale a la red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-invruta-');
const KEY = 'tvly-' + 'r'.repeat(30);
const A = await import('../../src/lib/automationApi.ts');
const { resetResearchCounters } = await import('../../src/lib/automationResearch.ts');
const ruta = await import('../../src/pages/api/automation/v1/research/search.ts');
const pedir = (token, cuerpo = { query: 'tendencia cargadores portátiles demanda', country: 'ES', language: 'es', max: 3 }, method = 'POST') =>
  ruta[method === 'POST' ? 'POST' : 'ALL']({ request: new Request('http://localhost/api/automation/v1/research/search', { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: method === 'POST' ? JSON.stringify(cuerpo) : undefined }) });
const lineas = (n) => (fs.existsSync(path.join(dir, n)) ? fs.readFileSync(path.join(dir, n), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('ruta de investigación: autenticación propia, alcance exclusivo, apagada por defecto y consumo real contabilizado sin exponer la clave', async () => {
  process.env.AUTOMATION_API_ENABLED = 'true'; delete process.env.AUTOMATION_RESEARCH_ENABLED; process.env.TAVILY_API_KEY = KEY; delete process.env.RESEARCH_PROVIDER;
  const inv = A.createClient({ name: 'Director · investigación', scopes: ['research:search'], ttlDays: 30 }); assert.equal(inv.ok, true);
  const lector = A.createClient({ name: 'Director · lectura', scopes: ['catalog:read'], ttlDays: 30 }); assert.equal(lector.ok, true);
  let llamadas = 0; const restaurar = mockFetch(async (url) => { llamadas += 1; assert.equal(String(url), 'https://api.tavily.com/search');
    return new Response(JSON.stringify({ results: [{ title: 'Cargadores GaN 2026', url: 'https://n.example/gan', content: 'Demanda creciente', published_date: '2026-11-20T00:00:00Z' }, { title: 'Insegura', url: 'http://x.example/b', content: 'x' }], usage: { credits: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } }); });
  try {
    // interruptor apagado (por defecto): aunque el token sea válido, la ruta no está disponible y no se llama a Tavily
    const apagada = await pedir(inv.token); assert.notEqual(apagada.status, 200); assert.equal(llamadas, 0);
    process.env.AUTOMATION_RESEARCH_ENABLED = 'true'; resetResearchCounters();
    assert.equal((await pedir(null)).status, 401, 'sin token'); assert.equal((await pedir('tai_falso_' + 'x'.repeat(40))).status, 401, 'token inventado');
    assert.equal((await pedir(lector.token)).status, 403, 'un token de lectura del catálogo no puede buscar'); assert.equal(llamadas, 0);
    assert.equal((await pedir(inv.token, { query: 'x', country: 'ES', language: 'es' })).status, 422, 'validación estricta antes de gastar'); assert.equal(llamadas, 0);
    assert.equal((await pedir(inv.token, undefined, 'GET')).status, 405);
    const r = await pedir(inv.token); assert.equal(r.status, 200); const j = await r.json();
    assert.equal(j.schema, 'automation-research/1'); assert.deepEqual(j.results.map((x) => x.url), ['https://n.example/gan'], 'solo citas https'); assert.equal(j.results[0].date, '2026-11-20');
    assert.equal(j.usage.credits, 1); assert.equal(j.usage.remaining.creditsMonth, 599, 'techo mensual de 600'); assert.equal(llamadas, 1);
    const uso = lineas('research-usage.jsonl'); const fu = lineas('research-sources.jsonl');
    assert.deepEqual([uso.at(-1).creditos, uso.at(-1).usdDePago, uso.at(-1).ok], [1, 0, true]); assert.equal(fu.at(-1).fuentes[0].url, 'https://n.example/gan'); assert.equal(fu.at(-1).cliente, inv.client.id);
    assert.doesNotMatch(JSON.stringify([uso, fu, j]), new RegExp(KEY), 'la clave del buscador nunca sale');
    // la misma consulta sale de la caché: sin nueva llamada ni crédito
    const r2 = await (await pedir(inv.token)).json(); assert.equal(r2.usage.fromCache, true); assert.equal(llamadas, 1);
  } finally { restaurar(); delete process.env.AUTOMATION_RESEARCH_ENABLED; delete process.env.TAVILY_API_KEY; }
});
