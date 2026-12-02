// Investigación con Tavily: contrato de la petición (solo básica, 1 crédito), respuesta con extracto y fecha, créditos por petición/día/mes que no superan la cuota, caché e idempotencia, bloqueo por falta de clave,
// plan agotado (432/433), ritmo (429), errores HTTP y consultas sensibles. TODO con respuestas SIMULADAS (`fetchImpl`): ninguna llamada a Tavily, ninguna clave real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const datos = setupIsolatedData('treidilor-tavily-'); delete process.env.RESEARCH_PROVIDER;
const { buildTavilyBody, parseTavilyResponse, normalizeDate, tavilyKeyFormat, classifyTavilyError, COUNTRY_NAMES } = await import('../../src/lib/tavilySearch.ts');
const { creditLimitsFromEnv, effectiveMonthCap, CreditBudget, ResearchCache } = await import('../../src/lib/researchCredits.ts');
const { runResearch, resetResearchCounters, validateResearchBody, sensitiveReason } = await import('../../src/lib/automationResearch.ts');

const KEY = 'tvly-' + 'k'.repeat(30); const IN = { query: 'programa de afiliados material deportivo', country: 'ES', language: 'es', max: 5 };
const T0 = Date.parse('2026-11-20T10:00:00.000Z');
const respuesta = (extra = {}) => ({ query: IN.query, results: [{ title: 'Programa <b>Awin</b> deporte', url: 'https://www.awin.com/es/deporte', content: 'Red de afiliación con anunciantes de <i>deporte</i>.', score: 0.9, published_date: '2026-10-28T08:00:00Z' }, { title: 'Sin fecha', url: 'https://blog.example/redes', content: 'Comparativa', score: 0.5, published_date: null }, { title: 'Insegura', url: 'http://inseguro.example/x', content: 'x' }, { title: 'Con clave', url: 'https://u:p@raro.example/y', content: 'y' }], response_time: 0.4, usage: { credits: 1 }, request_id: 'req_123', ...extra });
const simula = (estado, cuerpo, cabeceras = {}) => { const llamadas = []; const f = async (url, init) => { llamadas.push({ url, init }); if (estado === 'red') throw new Error('ECONNRESET'); return new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json', ...cabeceras } }); }; f.llamadas = llamadas; return f; };
const limpiar = () => { for (const f of fs.readdirSync(datos)) if (/^research-/.test(f)) fs.rmSync(path.join(datos, f), { force: true }); resetResearchCounters(); };
const lineas = (f) => (fs.existsSync(path.join(datos, f)) ? fs.readFileSync(path.join(datos, f), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
const conClave = (fn) => async () => { const prev = { k: process.env.TAVILY_API_KEY, e: { ...process.env } }; process.env.TAVILY_API_KEY = KEY; limpiar(); try { await fn(); } finally { for (const k of ['TAVILY_MAX_CREDITS_DAY', 'TAVILY_MAX_CREDITS_MONTH', 'TAVILY_FREE_CREDITS_MONTH', 'TAVILY_ALLOW_PAID', 'AUTOMATION_RESEARCH_MAX_PER_DAY']) { if (prev.e[k] === undefined) delete process.env[k]; else process.env[k] = prev.e[k]; } if (prev.k === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = prev.k; limpiar(); } };

test('PETICIÓN · siempre búsqueda básica de 1 crédito: sin avanzada, sin auto_parameters, sin respuesta de IA, sin contenido bruto ni imágenes; país en inglés solo si se conoce; solo se envía la consulta y parámetros de búsqueda', () => {
  const b = buildTavilyBody(IN); assert.deepEqual([b.search_depth, b.include_answer, b.include_raw_content, b.include_images, b.auto_parameters, b.include_usage, b.include_published_date, b.topic], ['basic', false, false, false, false, true, true, 'general']);
  assert.equal(b.country, 'spain'); assert.equal(b.language, 'es'); assert.equal(b.max_results, 5); assert.equal('max_age_hours' in b, false); assert.equal('exact_match' in b, false);
  assert.equal('country' in buildTavilyBody({ ...IN, country: 'ZZ' }), false); assert.equal(buildTavilyBody({ ...IN, max: 50 }).max_results, 10); assert.deepEqual(Object.keys(b).sort(), ['auto_parameters', 'country', 'include_answer', 'include_favicon', 'include_images', 'include_published_date', 'include_raw_content', 'include_usage', 'language', 'max_results', 'query', 'search_depth', 'topic']);
  assert.equal(COUNTRY_NAMES.DE, 'germany'); assert.equal(tavilyKeyFormat({}), 'ausente'); assert.equal(tavilyKeyFormat({ TAVILY_API_KEY: KEY }), 'tvly'); assert.equal(tavilyKeyFormat({ TAVILY_API_KEY: 'AIza' + 'y'.repeat(30) }), 'desconocido');
});

test('RESPUESTA · extracto y fecha normalizados, etiquetas fuera, fecha nula si no hay, créditos del campo usage (o 1 estimado si falta)', () => {
  const p = parseTavilyResponse(respuesta()); assert.equal(p.citations.length, 4); assert.deepEqual([p.citations[0].title, p.citations[0].snippet, p.citations[0].date], ['Programa Awin deporte', 'Red de afiliación con anunciantes de deporte .', '2026-10-28']); assert.equal(p.citations[1].date, null);
  assert.deepEqual([p.usage.credits, p.usage.estimated, p.requestId], [1, undefined, 'req_123']); assert.deepEqual([parseTavilyResponse({ results: [] }).usage.credits, parseTavilyResponse({ results: [] }).usage.estimated], [1, true]); assert.equal(parseTavilyResponse(null).citations.length, 0);
  for (const [v, e] of [['2026-10-28', '2026-10-28'], ['Mon, 10 Nov 2025 08:00:00 GMT', '2025-11-10'], ['basura', null], ['', null], [null, null], ['1980-01-01', null], ['2099-01-01', null], [12, null]]) assert.equal(normalizeDate(v), e, String(v));
  assert.equal(classifyTavilyError(432, null).code, 'creditos_agotados'); assert.equal(classifyTavilyError(433, null).code, 'creditos_agotados'); assert.deepEqual([classifyTavilyError(429, '12').retryAfterSec, classifyTavilyError(500, null).billable, classifyTavilyError(401, null).billable], [12, true, false]);
});

test('ÉXITO CON HTTP SIMULADO · cabecera Bearer, cuerpo básico, solo fuentes https sin credenciales, extracto y fecha, consumo de 1 crédito, registro de consumo y de fuentes sin la clave; la repetición sale de la caché sin gastar', conClave(async () => {
  const f = simula(200, respuesta()); const r = await runResearch('c1', IN, { fetchImpl: f, now: () => T0 });
  assert.equal(r.ok, true); assert.equal(f.llamadas.length, 1); assert.equal(f.llamadas[0].url, 'https://api.tavily.com/search'); assert.equal(f.llamadas[0].init.headers.authorization, `Bearer ${KEY}`); assert.equal(f.llamadas[0].init.redirect, 'error'); assert.equal(JSON.parse(f.llamadas[0].init.body).search_depth, 'basic');
  assert.deepEqual(r.results.map((x) => x.url), ['https://www.awin.com/es/deporte', 'https://blog.example/redes']); assert.deepEqual([r.results[0].snippet.length > 10, r.results[0].date, r.results[1].date], [true, '2026-10-28', null]);
  assert.deepEqual([r.usage.provider, r.usage.credits, r.usage.fromCache, r.usage.remaining.creditsMonth], ['tavily', 1, false, 599]);
  const uso = lineas('research-usage.jsonl'); const fu = lineas('research-sources.jsonl'); assert.equal(uso.length, 1); assert.deepEqual([uso[0].creditos, uso[0].proveedor, uso[0].ok, uso[0].usdDePago], [1, 'tavily', true, 0]); assert.equal(fu[0].fuentes[0].extracto.includes('Red de afiliación'), true); assert.deepEqual([fu[0].pais, fu[0].idioma, fu[0].fuentes[0].fecha], ['ES', 'es', '2026-10-28']);
  assert.doesNotMatch(JSON.stringify([uso, fu]) + JSON.stringify(r), /tvly-kkkk|Bearer/);
  const otra = await runResearch('c1', IN, { fetchImpl: f, now: () => T0 + 3_600_000 }); assert.equal(otra.ok, true); assert.equal(f.llamadas.length, 1, 'la consulta idéntica NO vuelve a gastar'); assert.deepEqual([otra.usage.fromCache, otra.usage.credits], [true, 0]); assert.equal(otra.results.length, 2);
  const mayus = await runResearch('c1', { ...IN, query: `  ${IN.query.toUpperCase()} ` }, { fetchImpl: f }); assert.equal(f.llamadas.length, 1, 'misma consulta con otras mayúsculas: caché'); assert.equal(mayus.usage.fromCache, true);
  assert.equal(lineas('research-usage.jsonl').at(-1).desdeCache, true); assert.equal(lineas('research-usage.jsonl').at(-1).creditos, 0);
  const otraConsulta = await runResearch('c1', { ...IN, country: 'DE', language: 'de' }, { fetchImpl: f }); assert.equal(f.llamadas.length, 2, 'otro país = otra consulta');
  const caducada = new ResearchCache({ dir: datos, hours: 1, now: () => Date.now() + 2 * 3_600_000 }); assert.equal(caducada.get(ResearchCache.key('tavily', IN)), null, 'la caché caduca');
}));

test('SIN CLAVE O CON CLAVE MALFORMADA · 503 sin llamar a nadie ni gastar; consultas con secretos, correos, teléfonos, URLs o rutas internas se rechazan antes de salir', async () => {
  limpiar(); const f = simula(200, respuesta()); const prev = process.env.TAVILY_API_KEY; delete process.env.TAVILY_API_KEY;
  try {
    assert.equal((await runResearch('c1', IN, { fetchImpl: f })).code, 'buscador_no_configurado'); process.env.TAVILY_API_KEY = 'AIza' + 'y'.repeat(30); assert.equal((await runResearch('c1', IN, { fetchImpl: f })).code, 'clave_invalida'); assert.equal(f.llamadas.length, 0); assert.equal(lineas('research-usage.jsonl').length, 0);
    process.env.TAVILY_API_KEY = KEY;
    for (const q of ['afiliados sk-ABCDEFGHIJKLMNOP1234', 'contacto ventas@treidilor.com afiliados', 'llama al +34 600 123 456 sobre afiliados', 'ver https://admin.treidilor.com/upayp1b4 afiliados', 'ruta C:\\Users\\usuario\\secretos', 'password=abc123 afiliados', 'clave tvly-abcdefgh12345678 afiliados', 'token tai_web-chat_aaaaaaaaaaaaaaaaaaaa']) { assert.ok(sensitiveReason(q), q); assert.equal(validateResearchBody({ query: q, country: 'ES', language: 'es' }).ok, false, q); assert.equal((await runResearch('c1', { ...IN, query: q }, { fetchImpl: f })).code, 'consulta_sensible', q); }
    assert.equal(f.llamadas.length, 0); assert.equal(sensitiveReason('mejores programas de afiliados deportivos en Europa'), null);
  } finally { if (prev === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = prev; limpiar(); }
});

test('ERRORES HTTP · 401, 400/422, 5xx, corte de red y JSON ilegible se traducen sin filtrar nada; solo lo que pudo costar cuenta como crédito estimado', conClave(async () => {
  const caso = async (estado, cuerpo, cab) => { limpiar(); const f = simula(estado, cuerpo, cab); const r = await runResearch('c1', IN, { fetchImpl: f }); return { r, f, uso: lineas('research-usage.jsonl') }; };
  let c = await caso(401, { detail: { error: 'Unauthorized: missing or invalid API key.' } }); assert.deepEqual([c.r.status, c.r.code, c.uso[0].creditos], [503, 'clave_rechazada', 0]); assert.doesNotMatch(JSON.stringify(c.r), /tvly|Unauthorized/);
  for (const e of [400, 422]) { c = await caso(e, { detail: [{ msg: 'x' }] }); assert.deepEqual([c.r.status, c.r.code, c.uso[0].creditos], [502, 'parametros_rechazados', 0]); }
  for (const e of [500, 502, 'red']) { c = await caso(e, 'Internal Server Error'); assert.deepEqual([c.r.status, c.r.code, c.uso[0].creditos, c.uso[0].estimado], [502, 'buscador_fallo', 1, true], String(e)); }
  c = await caso(200, '<html>no json</html>'); assert.deepEqual([c.r.code, c.uso[0].creditos], ['buscador_fallo', 1]);
  c = await caso(434, { detail: { error: 'Flex' } }); assert.equal(c.r.code, 'buscador_fallo');
}));

test('PLAN AGOTADO (432/433) · se bloquea el resto del mes SIN volver a llamar, también tras reiniciar; al cambiar de mes se libera', conClave(async () => {
  for (const estado of [432, 433]) {
    limpiar();
    // Reloj determinista: noviembre de 2026. Se inyecta en runResearch para que
    // markExhausted() marque el mes de prueba (2026-11) y no el mes real del sistema.
    const cb = new CreditBudget({ dir: datos, now: () => new Date(T0) });
    const run = (input, fetchImpl) => runResearch('c1', input, { fetchImpl, now: () => new Date(T0), creditBudget: cb });
    const f = simula(estado, { detail: { error: 'limit' } }); const r = await run(IN, f); assert.deepEqual([r.status, r.code], [429, 'creditos_agotados']); assert.equal(f.llamadas.length, 1);
    const siguiente = await run({ ...IN, query: 'otra consulta distinta de afiliados' }, simula(200, respuesta())); assert.equal(siguiente.code, 'creditos_agotados');
    const f2 = simula(200, respuesta()); await run({ ...IN, query: 'y otra consulta mas' }, f2); assert.equal(f2.llamadas.length, 0, 'ni una llamada más');
    resetResearchCounters(); const trasReinicio = await run({ ...IN, query: 'consulta tras reiniciar el proceso' }, f2); assert.equal(trasReinicio.code, 'creditos_agotados'); assert.equal(f2.llamadas.length, 0);
    // Cambio de mes (diciembre 2026): el plan agotado de noviembre debe liberarse.
    const cb2 = new CreditBudget({ dir: datos, now: () => new Date('2026-12-01T00:00:01Z') }); assert.equal(cb2.reserve().ok, true, 'otro mes: se libera');
  }
}));

test('RITMO (429) · respeta Retry-After y no vuelve a llamar hasta pasado ese tiempo', conClave(async () => {
  const f = simula(429, 'slow down', { 'retry-after': '90' }); const r = await runResearch('c1', IN, { fetchImpl: f }); assert.deepEqual([r.status, r.code], [429, 'ritmo_proveedor']); assert.match(r.message, /90 s/);
  const f2 = simula(200, respuesta()); const b = await runResearch('c1', { ...IN, query: 'consulta durante la espera' }, { fetchImpl: f2 }); assert.equal(b.code, 'presupuesto_agotado'); assert.equal(f2.llamadas.length, 0); assert.match(b.message, /esperar/);
  const cb = new CreditBudget({ dir: datos, now: () => new Date(Date.now() + 120_000) }); assert.equal(cb.reserve().ok, true, 'pasada la espera vuelve a admitir');
}));

test('CRÉDITOS · tope por día y por mes que NUNCA supera la cuota gratuita salvo permiso expreso; un reinicio no libera nada; la petición no puede costar más de 1 crédito', conClave(async () => {
  process.env.TAVILY_MAX_CREDITS_DAY = '3'; const f = simula(200, respuesta()); const qs = ['a uno programas', 'b dos programas', 'c tres programas', 'd cuatro programas'];
  const rs = []; for (const q of qs) rs.push(await runResearch('c1', { ...IN, query: q }, { fetchImpl: f })); assert.deepEqual(rs.map((x) => x.ok), [true, true, true, false]); assert.equal(rs[3].code, 'presupuesto_agotado'); assert.match(rs[3].message, /diario[\s\S]*3\/3[\s\S]*No se ha llamado a Tavily/); assert.equal(f.llamadas.length, 3);
  resetResearchCounters(); assert.equal((await runResearch('c1', { ...IN, query: 'e cinco programas' }, { fetchImpl: f })).ok, false, 'tras reiniciar sigue bloqueado'); assert.equal(f.llamadas.length, 3);
  const l = (env) => creditLimitsFromEnv(env); assert.equal(effectiveMonthCap(l({ TAVILY_MAX_CREDITS_MONTH: '5000' })), 600, 'techo del propietario: 600 al mes aunque el entorno pida más'); assert.equal(effectiveMonthCap(l({ TAVILY_MAX_CREDITS_MONTH: '5000', TAVILY_ALLOW_PAID: 'true' })), 600, 'TAVILY_ALLOW_PAID se ignora: nunca de pago'); assert.equal(l({ TAVILY_ALLOW_PAID: 'true' }).allowPaid, false); assert.equal(effectiveMonthCap(l({})), 600); assert.equal(l({ TAVILY_MAX_CREDITS_DAY: '100' }).maxDay, 20, 'techo diario: 20'); assert.equal(l({ TAVILY_MAX_CREDITS_DAY: '5' }).maxDay, 5, 'el entorno puede bajarlo'); assert.equal(l({ TAVILY_MAX_CREDITS_REQUEST: '2' }).perRequest, 1, 'solo búsqueda básica'); assert.equal(effectiveMonthCap(l({ TAVILY_MAX_CREDITS_MONTH: 'x', TAVILY_FREE_CREDITS_MONTH: '50' })), 50);
  limpiar(); process.env.TAVILY_MAX_CREDITS_DAY = '40'; process.env.TAVILY_MAX_CREDITS_MONTH = '2'; const g = simula(200, respuesta()); const a = []; for (const q of ['m uno programas', 'm dos programas', 'm tres programas']) a.push(await runResearch('c1', { ...IN, query: q }, { fetchImpl: g })); assert.deepEqual(a.map((x) => x.ok), [true, true, false]); assert.match(a[2].message, /mensual[\s\S]*2\/2/);
  const cb = new CreditBudget({ dir: datos }); assert.equal(cb.reserve(2).ok, false); assert.equal(cb.reserve(2).limit, 'creditos_peticion', 'la búsqueda avanzada (2 créditos) no se admite');
  limpiar(); process.env.TAVILY_MAX_CREDITS_MONTH = '900'; process.env.AUTOMATION_RESEARCH_MAX_PER_DAY = '2'; const h = simula(200, respuesta()); const z = []; for (const q of ['z uno programas', 'z dos programas', 'z tres programas']) z.push(await runResearch('cliente-x', { ...IN, query: q }, { fetchImpl: h })); assert.deepEqual(z.map((x) => x.ok), [true, true, false]); assert.equal(z[2].code, 'limite_diario'); assert.equal((await runResearch('cliente-y', { ...IN, query: 'z cuatro programas' }, { fetchImpl: h })).ok, true, 'otro cliente no queda bloqueado');
}));

test('SUSTITUIBLE · el proveedor se elige por RESEARCH_PROVIDER; con gemini no se toca Tavily y viceversa', conClave(async () => {
  const f = simula(200, respuesta()); process.env.RESEARCH_PROVIDER = 'gemini';
  try { const g = await runResearch('c1', IN, { fetchImpl: f }); assert.equal(g.ok, false); assert.equal(g.code, 'buscador_no_configurado'); assert.match(g.message, /clave exclusiva de investigación/); assert.equal(f.llamadas.length, 0); } finally { delete process.env.RESEARCH_PROVIDER; }
  assert.equal((await runResearch('c1', IN, { fetchImpl: f })).usage.provider, 'tavily');
}));
