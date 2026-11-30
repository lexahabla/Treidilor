// Investigación web: clave exclusiva, modelo documentado, formato real de la API de Interacciones, coste de búsquedas y de tokens por separado, presupuesto que BLOQUEA antes de llamar, registro de consumo y de fuentes.
// Todo con una función `create` falsa: ninguna llamada a Google, ninguna clave real, ninguna factura.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-invbud-'); process.env.RESEARCH_PROVIDER = 'gemini';
const { ResearchBudget, DEFAULT_LIMITS, limitsFromEnv, maxCostSummary, priceOf, MODEL_PRICES, SEARCH_USD_PER_1000 } = await import('../../src/lib/researchBudget.ts');
const { extractFromInteraction, researchKeyFormat, researchModel, searchWithInteractions } = await import('../../src/lib/geminiResearch.ts');
const { runResearch, resetResearchCounters } = await import('../../src/lib/automationResearch.ts');

const T = new Date('2026-11-20T10:00:00.000Z'); const ok = { query: 'cargadores solares portátiles', country: 'ES', language: 'es', max: 5 };
const nuevo = (limits = {}, model = 'gemini-3.5-flash-lite', ahora = { t: T }) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tai-bud-')); return { dir, ahora, b: new ResearchBudget({ dir, model, limits: { ...DEFAULT_LIMITS, ...limits }, now: () => ahora.t }) }; };
const interaccion = (busquedas = 2, extra = {}) => ({ id: 'int_1', status: 'completed', steps: [{ type: 'thought', summary: [] }, { type: 'google_search_call', id: 'c1', arguments: { queries: ['cargadores solares', 'mejores cargadores solares 2026'] } }, { type: 'google_search_result', call_id: 'c1', result: [{ search_suggestions: '<div>x</div>' }] }, { type: 'model_output', content: [{ type: 'text', text: 'ok', annotations: [{ type: 'url_citation', url: 'https://guia.example.com/a', title: 'guia.example.com', start_index: 0, end_index: 2 }, { type: 'url_citation', url: 'http://insegura.example/b', title: 'x' }] }] }], usage: { total_input_tokens: 1200, total_output_tokens: 40, total_thought_tokens: 10, tool_use_tokens_by_modality: [{ modality: 'text', tokens: 8000 }], grounding_tool_count: [{ type: 'google_search', count: busquedas }] }, ...extra });

test('API Y MODELO · formato real documentado (pasos, citas url_citation, consumo con grounding_tool_count); clave exclusiva con formato de AI Studio; modelo documentado: gemini-3.5-flash se rechaza, gemini-3.5-flash-lite se acepta', async () => {
  const x = extractFromInteraction(interaccion(2)); assert.deepEqual(x.queries, ['cargadores solares', 'mejores cargadores solares 2026']); assert.equal(x.citations.length, 2); assert.equal(x.citations[0].url, 'https://guia.example.com/a');
  assert.deepEqual(x.usage, { searches: 2, inputTokens: 9200, outputTokens: 50 }, 'entrada = prompt + tokens de herramienta; salida = salida + pensamiento');
  const sinConteo = extractFromInteraction({ ...interaccion(0), usage: { total_input_tokens: 10 } }); assert.deepEqual([sinConteo.usage.searches, sinConteo.usage.estimated], [2, true], 'sin conteo oficial se estima por las búsquedas vistas');
  assert.equal(extractFromInteraction({}).usage.searches, 0);
  let llamado = null; const r = await searchWithInteractions({ query: 'x y z', country: 'ES', language: 'es' }, { model: 'gemini-3.5-flash-lite', create: async (p) => { llamado = p; return interaccion(1); } });
  assert.equal(r.usage.searches, 1); assert.deepEqual(llamado.tools, [{ type: 'google_search' }]); assert.equal(llamado.store, false); assert.equal(llamado.model, 'gemini-3.5-flash-lite'); assert.doesNotMatch(JSON.stringify(llamado), /TRADYLOR|arquitectura|pipeline/i, 'sin contexto interno'); assert.match(llamado.input, /"""x y z"""/); assert.equal(llamado.generation_config.thinking_level, 'minimal');
  await assert.rejects(() => searchWithInteractions({ query: 'x y z', country: 'ES', language: 'es' }, { model: 'm', create: () => new Promise(() => {}), timeoutMs: 20 }), /tiempo_agotado/);
  assert.equal(researchKeyFormat({}), 'ausente'); assert.equal(researchKeyFormat({ GEMINI_RESEARCH_API_KEY: 'AQ.' + 'x'.repeat(30) }), 'oauth_AQ'); assert.equal(researchKeyFormat({ GEMINI_RESEARCH_API_KEY: 'AIza' + 'y'.repeat(35) }), 'ai_studio'); assert.equal(researchKeyFormat({ GEMINI_RESEARCH_API_KEY: 'otra' }), 'desconocido');
  assert.equal(researchKeyFormat({ GEMINI_API_KEY: 'AIza' + 'y'.repeat(35) }), 'ausente', 'la clave general NO sirve: la de investigación es exclusiva');
  assert.deepEqual([researchModel({}).model, researchModel({ GEMINI_RESEARCH_MODEL: 'gemini-3.8-flash' }).model], ['gemini-3.5-flash-lite', 'gemini-3.8-flash']); const mal = researchModel({ GEMINI_RESEARCH_MODEL: 'gemini-3.5-flash' }); assert.equal(mal.ok, false); assert.match(mal.message, /no está en la documentación oficial/);
});

test('DOS COSTES POR SEPARADO · búsquedas a 14 $ por 1 000 (con la cuota gratuita opcional) y tokens según la tarifa del modelo (la tarifa de 3.6/3.8 se duplica en 2027); el mes se reinicia', () => {
  const { b, ahora } = nuevo(); const c = b.settle({ searches: 3, inputTokens: 10_000, outputTokens: 1_000 }, { clientId: 'c', query: 'q', country: 'ES', language: 'es', queries: [], citations: [], ok: true });
  assert.deepEqual([c.usdSearches, c.usdTokens, c.usdTotal], [0.042, 0.0055, 0.0475]); assert.equal(priceOf('gemini-3.8-flash', new Date('2026-12-31T00:00:00Z')).inUsd, 0.75); assert.equal(priceOf('gemini-3.8-flash', new Date('2027-01-01T00:00:00Z')).inUsd, 1.5); assert.equal(priceOf('gemini-3.5-flash', T), null);
  const gratis = nuevo({ freeSearchesMonth: 5 }); assert.equal(gratis.b.settle({ searches: 3, inputTokens: 0, outputTokens: 0 }, { clientId: 'c', query: 'q', country: 'ES', language: 'es', queries: [], citations: [], ok: true }).usdSearches, 0); assert.equal(gratis.b.settle({ searches: 4, inputTokens: 0, outputTokens: 0 }, { clientId: 'c', query: 'q', country: 'ES', language: 'es', queries: [], citations: [], ok: true }).usdSearches, 0.028, 'solo se cobran las que pasan de la cuota');
  assert.equal(b.status().mes.busquedas, 3); ahora.t = new Date('2026-12-01T00:00:01.000Z'); assert.deepEqual([b.status().mes.busquedas, b.status().hoy.busquedas], [0, 0], 'otro mes, contadores a cero');
});

test('BLOQUEO · antes de cada llamada se reserva el peor caso: peticiones/día, búsquedas/día, búsquedas/mes y dólares/mes detienen la petición SIN llamar a Google; el estado sobrevive a un reinicio', () => {
  const casos = [[{ maxRequestsDay: 2 }, 'peticiones_dia'], [{ maxSearchesDay: 9 }, 'busquedas_dia'], [{ maxSearchesMonth: 9 }, 'busquedas_mes'], [{ maxUsdMonth: 0.2 }, 'dolares_mes']];
  for (const [limites, limite] of casos) {
    const { b, dir, ahora } = nuevo(limites); let hechas = 0;
    for (let i = 0; i < 20; i += 1) { const r = b.reserve(); if (!r.ok) { assert.equal(r.limit, limite, JSON.stringify(limites)); break; } b.settle({ searches: 5, inputTokens: 30_000, outputTokens: 3_000 }, { clientId: 'c', query: 'q', country: 'ES', language: 'es', queries: [], citations: [], ok: true }); hechas += 1; }
    assert.ok(hechas >= 1 && hechas < 20, `se detuvo tras ${hechas} (${limite})`); const reiniciado = new ResearchBudget({ dir, model: 'gemini-3.5-flash-lite', limits: { ...DEFAULT_LIMITS, ...limites }, now: () => ahora.t }); assert.equal(reiniciado.reserve().ok, false, 'tras reiniciar sigue bloqueado');
  }
  const dia = nuevo({ maxRequestsDay: 1 }); dia.b.settle({ searches: 1, inputTokens: 1, outputTokens: 1 }, { clientId: 'c', query: 'q', country: 'ES', language: 'es', queries: [], citations: [], ok: true }); assert.equal(dia.b.reserve().ok, false); dia.ahora.t = new Date('2026-11-21T00:00:01.000Z'); assert.equal(dia.b.reserve().ok, true, 'al día siguiente se libera lo diario');
  assert.equal(nuevo({}, 'gemini-3.5-flash').b.reserve().limit, 'modelo_sin_tarifa', 'sin tarifa documentada no se puede acotar el coste: no se llama');
  const exceso = nuevo({ reserveSearches: 2 }); const s = exceso.b.settle({ searches: 9, inputTokens: 1, outputTokens: 1 }, { clientId: 'c', query: 'q', country: 'ES', language: 'es', queries: [], citations: [], ok: true }); assert.equal(s.exceededReserve, true);
});

test('CADENA COMPLETA runResearch · clave inválida o ausente y modelo no documentado → 503 sin llamar; presupuesto agotado → 429 sin llamar; éxito → citas https, consumo separado y restante; fallo → cuenta como búsqueda estimada', async () => {
  resetResearchCounters(); const env0 = { ...process.env }; let llamadas = 0; const searcher = async () => { llamadas += 1; return extractFromInteraction(interaccion(2)); };
  try {
    delete process.env.GEMINI_RESEARCH_API_KEY; delete process.env.GEMINI_RESEARCH_MODEL;
    assert.equal((await runResearch('c1', ok, { searcher })).code, 'buscador_no_configurado'); process.env.GEMINI_RESEARCH_API_KEY = 'AQ.' + 'x'.repeat(30); assert.equal((await runResearch('c1', ok, { searcher })).code, 'clave_invalida');
    process.env.GEMINI_RESEARCH_API_KEY = 'AIza' + 'y'.repeat(35); process.env.GEMINI_RESEARCH_MODEL = 'gemini-3.5-flash'; assert.equal((await runResearch('c1', ok, { searcher })).code, 'modelo_no_documentado'); assert.equal(llamadas, 0);
    delete process.env.GEMINI_RESEARCH_MODEL; const r = await runResearch('c1', ok, { searcher }); assert.equal(r.ok, true); assert.deepEqual(r.results.map((x) => x.url), ['https://guia.example.com/a']); assert.equal(r.usage.searches, 2); assert.ok(r.usage.costUsd.searches > 0 && r.usage.costUsd.tokens > 0); assert.equal(r.usage.costUsd.total, Math.round((r.usage.costUsd.searches + r.usage.costUsd.tokens) * 1e6) / 1e6); assert.ok(r.usage.remaining.usdMonth < 10);
    const dir = path.dirname(process.env.TRADYLOR_DATA_DIR + path.sep + 'x'); const uso = fs.readFileSync(path.join(dir, 'research-usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); const fuentes = fs.readFileSync(path.join(dir, 'research-sources.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(uso.length, 1); assert.deepEqual([uso[0].busquedas, uso[0].modelo], [2, 'gemini-3.5-flash-lite']); assert.ok(uso[0].costeBusquedasUsd > 0 && uso[0].costeTokensUsd > 0); assert.equal(fuentes[0].fuentes[0].url, 'https://guia.example.com/a'); assert.deepEqual(fuentes[0].busquedasDelModelo, ['cargadores solares', 'mejores cargadores solares 2026']);
    assert.doesNotMatch(JSON.stringify([uso, fuentes]), /AIza|AQ\.|Bearer|tai_/, 'el registro no contiene secretos');
    const fallo = await runResearch('c1', ok, { searcher: async () => { throw new Error('clave AIzaSECRETA rota'); } }); assert.equal(fallo.code, 'buscador_fallo'); assert.doesNotMatch(JSON.stringify(fallo), /AIza|SECRETA/);
    const lin = fs.readFileSync(path.join(dir, 'research-usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); assert.deepEqual([lin.at(-1).ok, lin.at(-1).estimado], [false, true]);
    process.env.RESEARCH_MAX_USD_MONTH = '0.05'; resetResearchCounters(); llamadas = 0; const bloqueado = await runResearch('c2', ok, { searcher }); assert.equal(bloqueado.status, 429); assert.equal(bloqueado.code, 'presupuesto_agotado'); assert.match(bloqueado.message, /No se ha llamado a Google/); assert.equal(llamadas, 0, 'el buscador NO se invocó');
  } finally { for (const k of ['GEMINI_RESEARCH_API_KEY', 'GEMINI_RESEARCH_MODEL', 'RESEARCH_MAX_USD_MONTH']) { if (env0[k] === undefined) delete process.env[k]; else process.env[k] = env0[k]; } resetResearchCounters(); }
});

test('COSTE MÁXIMO · con los límites por defecto la primera investigación (24 peticiones) cuesta como mucho unos 2 $ y el mes nunca pasa de 10 $; los límites se leen del entorno con topes razonables', () => {
  const s = maxCostSummary(DEFAULT_LIMITS, 'gemini-3.5-flash-lite', 24, T); assert.ok(s.porPeticionPeorCaso > 0.07 && s.porPeticionPeorCaso < 0.1); assert.ok(s.primeraInvestigacionPeorCaso < 2.5); assert.equal(s.techoMensualDuro, 10); assert.equal(maxCostSummary(DEFAULT_LIMITS, 'gemini-3.5-flash', 24, T), null);
  const l = limitsFromEnv({ RESEARCH_MAX_USD_MONTH: '3', RESEARCH_MAX_SEARCHES_MONTH: '200', RESEARCH_MAX_REQUESTS_DAY: 'x', RESEARCH_FREE_SEARCHES_MONTH: '99999' }); assert.deepEqual([l.maxUsdMonth, l.maxSearchesMonth, l.maxRequestsDay, l.freeSearchesMonth], [3, 200, 30, 5000]);
  assert.equal(SEARCH_USD_PER_1000, 14); assert.deepEqual(Object.keys(MODEL_PRICES).sort(), ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash']);
});
