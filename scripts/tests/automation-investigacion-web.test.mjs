// Servicio web de investigación para los agentes: alcance exclusivo, validación estricta, tope diario, solo citas https sin texto del modelo, sin clave → 503. Buscador inyectado: sin red ni gasto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-invweb-'); process.env.RESEARCH_PROVIDER = 'gemini'; // estas pruebas cubren el proveedor de Gemini (alternativo); Tavily tiene las suyas
const { AUTOMATION_SCOPES, EXCLUSIVE_SCOPES, featureEnabled } = await import('../../src/lib/automationApi.ts');
const { RESEARCH_LIMITS, resetResearchCounters, runResearch, validateResearchBody } = await import('../../src/lib/automationResearch.ts');

const ok = { query: 'cargadores solares portátiles', country: 'ES', language: 'es' };
const buscador = async () => [{ title: 'Guía', url: 'https://guia.example.com/a' }, { title: 'Misma', url: 'https://guia.example.com/a' }, { title: 'Insegura', url: 'http://x.example.com/b' }, { title: 'Con clave', url: 'https://u:p@raro.example.com/c' }, { title: 'Otra\u0000', url: 'https://otra.example.org/d' }];

test('el alcance research:search existe, es exclusivo y su interruptor está apagado por defecto', () => {
  assert.ok(AUTOMATION_SCOPES.includes('research:search')); assert.ok(EXCLUSIVE_SCOPES.includes('research:search'));
  delete process.env.AUTOMATION_RESEARCH_ENABLED; process.env.AUTOMATION_API_ENABLED = 'true'; assert.equal(featureEnabled('research'), false);
  process.env.AUTOMATION_RESEARCH_ENABLED = 'true'; assert.equal(featureEnabled('research'), true); delete process.env.AUTOMATION_RESEARCH_ENABLED;
});

test('validación estricta: campos extra, consulta corta o con símbolos, país/idioma, max fuera de rango', () => {
  assert.equal(validateResearchBody(ok).ok, true); assert.equal(validateResearchBody({ ...ok, max: 3 }).input.max, 3);
  for (const mal of [null, [], { ...ok, extra: 1 }, { ...ok, query: 'ab' }, { ...ok, query: 'x'.repeat(201) }, { ...ok, query: 'a <script> b' }, { ...ok, country: 'es' }, { ...ok, language: 'ES' }, { ...ok, max: 0 }, { ...ok, max: RESEARCH_LIMITS.maxResults + 1 }, { ...ok, max: '3' }]) assert.equal(validateResearchBody(mal).ok, false, JSON.stringify(mal));
});

test('devuelve solo citas https únicas sin credenciales ni texto del modelo; sin clave del buscador no inventa nada (503); tope diario por cliente (429)', async () => {
  resetResearchCounters();
  assert.equal((await runResearch('c1', validateResearchBody(ok).input, { searcher: buscador, available: () => false })).status, 503);
  const r = await runResearch('c1', validateResearchBody(ok).input, { searcher: buscador, available: () => true });
  assert.equal(r.ok, true); assert.deepEqual(r.results.map((x) => x.url), ['https://guia.example.com/a', 'https://otra.example.org/d']); assert.ok(r.results.every((x) => x.snippet === '' && x.date === null && !/\u0000/.test(x.title)));
  process.env.AUTOMATION_RESEARCH_MAX_PER_DAY = '2'; resetResearchCounters();
  for (let i = 0; i < 2; i += 1) assert.equal((await runResearch('c2', validateResearchBody(ok).input, { searcher: buscador, available: () => true })).ok, true);
  const tercera = await runResearch('c2', validateResearchBody(ok).input, { searcher: buscador, available: () => true }); assert.equal(tercera.status, 429);
  assert.equal((await runResearch('c3', validateResearchBody(ok).input, { searcher: buscador, available: () => true })).ok, true, 'otro cliente no queda bloqueado');
  const fallo = await runResearch('c4', validateResearchBody(ok).input, { searcher: async () => { throw new Error('clave sk-ABC secreta'); }, available: () => true });
  assert.equal(fallo.status, 502); assert.doesNotMatch(JSON.stringify(fallo), /sk-|secreta/); delete process.env.AUTOMATION_RESEARCH_MAX_PER_DAY;
});
