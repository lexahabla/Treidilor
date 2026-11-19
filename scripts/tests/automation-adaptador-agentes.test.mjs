// X02 · adaptador de SALIDA de los agentes hacia la cola de propuestas: informes reales del Agente 05 (fixtures sintéticos del propio agente) → propuestas válidas → nodos del workflow de
// entrega → POST /proposals real → decisión humana. Solo `confirmado`, nada de lo no verificable, informes incompletos rechazados y límites respetados. Todo sintético y aislado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-adaptador-');
for (const k of ['AUTOMATION_API_ENABLED', 'AUTOMATION_PROPOSALS_ENABLED']) process.env[k] = 'true';
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const AD = await import('../../automation/lib/propuestasDesdeInforme.mjs');
const P = await import('../../src/lib/automationProposals.ts');
const A = await import('../../src/lib/automationApi.ts');
const G = await import('../automation/build-workflow-propuestas.mjs');
const R = await import('../../src/pages/api/automation/v1/proposals/index.ts');
// Los módulos de los agentes viven en la rama del Director: se buscan en esta carpeta o en el árbol del Director (../..). Tras fusionar las ramas estarán en esta.
const raizDirector = [RAIZ, path.resolve(RAIZ, '..', '..')].find((r) => fs.existsSync(path.join(r, 'automation', 'director', 'agentes', 'precios', 'precios.mjs')));
const hayAgentes = Boolean(raizDirector);
const informe05 = async () => {
  const m = await import(pathToFileURL(path.join(raizDirector, 'automation/director/agentes/precios/precios.mjs')).href); const fx = await import(pathToFileURL(path.join(raizDirector, 'automation/director/agentes/precios/fixtures.mjs')).href);
  const motor = await m.cargarMotorPrecios(); return m.analizarPrecios({ motor, catalogo: fx.construirCatalogoPrecios(motor), ahora: Date.parse('2026-11-14T12:00:00Z') }).informe;
};
const wf = JSON.parse(fs.readFileSync(`${G.SALIDA}/${G.ARCHIVO}`, 'utf8')); const nodo = (n) => wf.nodes.find((x) => x.name === n).parameters.jsCode;
const ejecutar = (js, ctx) => vm.runInNewContext(`(function(){ ${js} \n})()`, { Math, JSON, Object, Array, String, Number, Error, ...ctx }, { timeout: 2000 });
const B = 'http://localhost';

test('INFORME REAL DEL AGENTE 05 · solo los hallazgos confirmados pasan a propuesta; lo no verificable se omite con su motivo; todas son válidas para la API', { skip: !hayAgentes && 'los módulos de los agentes no están en esta rama ni en el árbol del Director' }, async () => {
  const inf = await informe05(); assert.equal(inf.esquema, 'informe-agente/1');
  const r = AD.propuestasDesdeInforme(inf, { agente: '05' });
  const confirmados = inf.hallazgos.filter((h) => h.certeza === 'confirmado').length;
  assert.equal(r.error, undefined); assert.equal(r.propuestas.length, Math.min(confirmados, 20)); assert.ok(inf.hallazgos.length > confirmados, 'el escenario incluye hallazgos no verificables');
  assert.ok(r.omitidas.some((o) => /certeza_no_verificable/.test(o.motivo)), 'los no verificables se omiten explícitamente');
  for (const p of r.propuestas) { const v = P.validateProposalInput(p); assert.equal(v.ok, true, `${p.title}: ${v.message}`); assert.equal(p.type, 'precio'); assert.equal(p.risk, 'alto'); assert.equal(p.agent, '05'); assert.equal(p.payload.certeza, 'confirmado'); assert.ok(p.evidence.length >= 1); }
  const con = AD.propuestasDesdeInforme(inf, { agente: '05', incluirAdvertencias: true, max: 100 }); assert.ok(con.propuestas.length >= r.propuestas.length);
  assert.ok(con.propuestas.every((p) => ['confirmado', 'advertencia'].includes(p.payload.certeza)), 'ni con advertencias entra lo no verificable');
});

test('CADENA REAL · informe del agente → adaptador → nodos del workflow → POST /proposals → resumen; reenviar no duplica', { skip: !hayAgentes && 'sin módulos de agentes' }, async () => {
  const inf = await informe05(); const { propuestas } = AD.propuestasDesdeInforme(inf, { agente: '05', max: 5 });
  assert.ok(propuestas.length >= 1);
  const tok = A.createClient({ name: 'n8n-propuestas', scopes: ['proposals:create'], ratePerMinute: 120 }).token;
  const entregar = async () => {
    const items = ejecutar(nodo('Preparar propuestas'), { $input: { first: () => ({ json: { proposals: propuestas } }), all: () => [] } }); const resp = [];
    for (const it of items) { const r = await R.POST({ request: new Request(`${B}${G.RUTA_API}`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', 'Idempotency-Key': it.json.key, 'X-Execution-Id': 'ex-x02' }, body: JSON.stringify(it.json.body) }) }); resp.push({ json: { statusCode: r.status, body: await r.text() } }); }
    return ejecutar(nodo('Resumen'), { $input: { all: () => resp }, $: () => ({ all: () => items }) })[0].json;
  };
  const a = await entregar(); assert.deepEqual([a.total, a.creadas, a.repetidas, a.rechazadas, a.errores], [propuestas.length, propuestas.length, 0, 0, 0]);
  const b = await entregar(); assert.deepEqual([b.creadas, b.repetidas], [0, propuestas.length], 'reenviar el mismo informe no duplica');
  const guardadas = JSON.parse(fs.readFileSync(path.join(dir, 'automation-proposals.json'), 'utf8')).proposals; assert.equal(guardadas.length, propuestas.length); assert.ok(guardadas.every((p) => p.state === 'pendiente' && p.applied === false && p.agent === '05'));
});

test('GARANTÍAS · informe incompleto (solo lo confirmado y declarado), esquema desconocido, agente inválido o sin lista de hallazgos no generan propuestas; límite, duplicados y calidad (04/12)', () => {
  const base = { esquema: 'informe-agente/1', agente: 'x', idEjecucion: 'ex-1', generadoEn: '2026-11-19T10:00:00Z', completo: true, hallazgos: [] };
  const h = (clave, certeza = 'confirmado', extra = {}) => ({ clave, regla: 'regla_x', certeza, elemento: `p-${clave}`, evidencia: { dato: clave }, accionSugerida: `Revisar ${clave}`, ...extra });
  const inc = AD.propuestasDesdeInforme({ ...base, completo: false, hallazgos: [h('a')] }, { agente: '05' }); assert.equal(inc.propuestas.length, 1, 'un informe incompleto sigue dando lo confirmado'); assert.equal(inc.propuestas[0].payload.origen.informeCompleto, false); assert.ok(inc.propuestas[0].evidence.some((e) => /INFORME INCOMPLETO/.test(e.value))); assert.match(inc.avisos[0], /informe_incompleto/); assert.equal(AD.propuestasDesdeInforme({ ...base, hallazgos: [h('a')] }, { agente: '05' }).avisos, undefined); assert.match(AD.propuestasDesdeInforme({ ...base, esquema: 'otro/1' }, { agente: '05' }).error, /esquema_no_soportado/);
  for (const a of ['99', '5', '', undefined]) assert.match(AD.propuestasDesdeInforme(base, { agente: a }).error, /agente_no_valido/);
  assert.match(AD.propuestasDesdeInforme({ ...base, hallazgos: undefined }, { agente: '05' }).error, /sin_hallazgos/); assert.equal(AD.propuestasDesdeInforme(null, { agente: '05' }).error.startsWith('esquema_no_soportado'), true);
  const muchos = { ...base, hallazgos: [...Array.from({ length: 25 }, (_, i) => h(`k${i}`)), h('k0'), h('nv', 'no_verificable'), h('ad', 'advertencia')] };
  const r = AD.propuestasDesdeInforme(muchos, { agente: '07' }); assert.equal(r.propuestas.length, 20); assert.ok(r.omitidas.some((o) => /limite_20/.test(o.motivo))); assert.ok(r.omitidas.some((o) => o.clave === 'k0' && o.motivo === 'duplicado_en_el_informe'), 'el duplicado se detecta aunque llegue tras el límite');
  const dup = AD.propuestasDesdeInforme({ ...base, hallazgos: [h('a'), h('a')] }, { agente: '07' }); assert.equal(dup.propuestas.length, 1); assert.equal(dup.omitidas[0].motivo, 'duplicado_en_el_informe');
  assert.equal(AD.propuestasDesdeInforme({ ...base, hallazgos: [h('a')] }, { agente: '07' }).propuestas[0].type, 'campana'); assert.equal(AD.propuestasDesdeInforme({ ...base, hallazgos: [h('a')] }, { agente: '07', tipo: 'borrador_historia' }).propuestas[0].risk, 'bajo');
  const cal = { esquema: 'informe-calidad/1', agente: 'calidad-catalogo', idEjecucion: 'ex-18', generadoEn: '2026-11-14T10:00:00Z', completo: true, incidencias: [{ id: 'sin_categoria:p9', codigo: 'sin_categoria', certeza: 'confirmado', producto: { id: 'p9' }, accion: 'Asignar categoría.', detalle: 'La ficha no tiene categoría.' }, { id: 'captura_antigua:p3', codigo: 'captura_antigua', certeza: 'advertencia', producto: { id: 'p3' }, accion: 'Actualizar', detalle: 'x' }] };
  const c = AD.propuestasDesdeInforme(cal, { agente: '04' }); assert.equal(c.propuestas.length, 1); assert.equal(c.propuestas[0].type, 'correccion_catalogo'); assert.equal(c.propuestas[0].payload.regla, 'sin_categoria'); assert.equal(P.validateProposalInput(c.propuestas[0]).ok, true);
  assert.equal(AD.propuestasDesdeInforme(cal, { agente: '04', incluirAdvertencias: true }).propuestas.length, 2);
});

test('PUREZA · el adaptador no importa nada, no usa red ni disco y no incluye credenciales; cuerpos con forma de secreto los rechaza la API', async () => {
  const src = fs.readFileSync(path.join(RAIZ, 'automation', 'lib', 'propuestasDesdeInforme.mjs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(src, /^\s*import\s/m); assert.doesNotMatch(src, /node:|fetch\s*\(|process\.env|writeFile/);
  const sec = AD.propuestasDesdeInforme({ esquema: 'informe-agente/1', agente: 'x', completo: true, hallazgos: [{ clave: 'k', regla: 'r', certeza: 'confirmado', elemento: 'e', accionSugerida: 'a', evidencia: { nota: 'Bearer abcdefghijklmnop1234567890' } }] }, { agente: '05' });
  assert.equal(P.validateProposalInput(sec.propuestas[0]).code, 'contenido_sensible');
});
