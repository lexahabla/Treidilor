#!/usr/bin/env node
/**
 * Treidilor AI · Workflow de n8n «Entregar propuestas» (LOCAL, INACTIVO). Generador y comprobador propios, SEPARADOS de `build-workflows.mjs` y de `lint-workflows.mjs`
 * (protegidos y de solo lectura): este es el ÚNICO workflow que escribe en Treidilor, y solo una propuesta PENDIENTE en su cola (`POST /api/automation/v1/proposals`).
 *   node scripts/automation/build-workflow-propuestas.mjs           genera `automation/workflows-propuestas/propuestas-entregar.local.json`
 *   node scripts/automation/build-workflow-propuestas.mjs --check   comprueba que el archivo coincide con el generador (sin escribir)
 * Qué hace: recibe una lista de propuestas ya construidas por un agente (entrada del disparador manual, máx. 20), calcula una Idempotency-Key determinista por propuesta, las envía de una en una
 * (1 por segundo, 3 intentos con espera) con una credencial EXCLUSIVA (alcance `proposals:create`, distinta de la de lectura) y resume el resultado. NO aplica nada, NO lee el catálogo,
 * NO tiene programación ni webhook, y SOLO acepta destinos de la lista de hosts locales (el código rechaza cualquier otro, incluido producción). Se importa a mano en un n8n de PRUEBAS.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizarWorkflow, serializar } from './normalize-workflow.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SALIDA = path.join(RAIZ, 'automation', 'workflows-propuestas');
export const ARCHIVO = 'propuestas-entregar.local.json';
export const CREDENCIAL = 'Treidilor propuestas (alcance proposals:create)';
export const RUTA_API = '/api/automation/v1/proposals';
export const MAX_PROPUESTAS = 20;

const config = JSON.parse(fs.readFileSync(path.join(RAIZ, 'automation', 'config', 'local.json'), 'utf8'));
const CONFIG = { entorno: 'local', baseUrl: config.baseUrl, hostsPermitidos: config.hostsPermitidos, ruta: RUTA_API, maxPropuestas: MAX_PROPUESTAS, credencial: CREDENCIAL };

const CODIGO_PREPARAR = `// Entrada: items[0].json.proposals = [ { agent, type, title, payload, evidence, risk, ttlDays? } ] (máx. ${MAX_PROPUESTAS}). Sin entrada se usa UNA muestra sintética marcada como tal.
const CONFIG = ${JSON.stringify(CONFIG, null, 2)};
const host = CONFIG.baseUrl.replace(/^https?:\\/\\//, '').replace(/\\/.*$/, '');
if (!CONFIG.hostsPermitidos.includes(host) || /treidilor\\.com|tradylor/i.test(CONFIG.baseUrl)) throw new Error('AISLAMIENTO: el destino no está en la lista de hosts locales permitidos');
const entrada = $input.first() ? $input.first().json : {};
let lista = Array.isArray(entrada.proposals) ? entrada.proposals : null;
if (lista === null) lista = [{ agent: '05', type: 'precio', title: 'MUESTRA SINTÉTICA · no representa un producto real', payload: { muestra: true }, evidence: [{ kind: 'texto', value: 'propuesta de muestra para probar el flujo' }], risk: 'bajo' }];
if (lista.length < 1 || lista.length > CONFIG.maxPropuestas) throw new Error('Se esperan de 1 a ' + CONFIG.maxPropuestas + ' propuestas');
// Clave de idempotencia determinista (FNV-1a de 32 bits ×2 sobre el JSON ordenado): la misma propuesta reenviada no se duplica.
const ordenar = (v) => Array.isArray(v) ? v.map(ordenar) : (v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { o[k] = ordenar(v[k]); return o; }, {}) : v);
const fnv = (s, semilla) => { let h = semilla >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(16).padStart(8, '0'); };
return lista.map((p, i) => {
  const texto = JSON.stringify(ordenar(p));
  return { json: { index: i, agent: String(p && p.agent || ''), url: CONFIG.baseUrl + CONFIG.ruta, key: 'n8n-' + fnv(texto, 2166136261) + fnv(texto, 2654435761) + '-' + texto.length, body: p } };
});`;

const CODIGO_RESUMEN = `// Resume el resultado de cada envío. 401/403/429 → se detiene el análisis y se avisa (token, alcance o límite). No guarda nada.
const previos = $('Preparar propuestas').all();
const filas = $input.all().map((it, i) => {
  const r = it.json || {};
  const estado = Number(r.statusCode ?? r.status ?? 0);
  let cuerpo = {}; try { cuerpo = typeof r.body === 'string' ? JSON.parse(r.body) : (r.body || {}); } catch (e) { cuerpo = {}; }
  const resultado = estado === 201 ? 'creada' : estado === 200 ? 'repetida' : estado === 409 ? 'conflicto_idempotencia' : estado === 422 ? 'rechazada_contenido_sensible' : estado >= 400 && estado < 500 ? 'rechazada' : 'error';
  return { index: i, agent: previos[i] ? previos[i].json.agent : '', estado, resultado, id: cuerpo.proposal ? cuerpo.proposal.id : null, codigo: cuerpo.code || null };
});
const detener = filas.some((f) => [401, 403, 429].includes(f.estado));
return [{ json: { total: filas.length, creadas: filas.filter((f) => f.resultado === 'creada').length, repetidas: filas.filter((f) => f.resultado === 'repetida').length, rechazadas: filas.filter((f) => f.resultado.startsWith('rechazada') || f.resultado === 'conflicto_idempotencia').length, errores: filas.filter((f) => f.resultado === 'error').length, detener, aviso: detener ? 'Token, alcance o límite: revisar la credencial antes de repetir.' : null, filas } }];`;

export function construirPropuestas() {
  const nodos = [
    { parameters: {}, name: 'Ejecutar a mano', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0] },
    { parameters: { content: `TREIDILOR AI · ENTREGA DE PROPUESTAS (LOCAL, INACTIVO).\nEste es el ÚNICO workflow que escribe en Treidilor, y solo una propuesta PENDIENTE en su cola; nunca aplica nada ni toca catálogo, precios ni portada.\nCredencial EXCLUSIVA (Header Auth) «${CREDENCIAL}», distinta de la de lectura. No programar ni activar sin autorización. Solo hosts locales.`, height: 220, width: 420 }, name: 'Aviso', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [0, -300] },
    { parameters: { jsCode: CODIGO_PREPARAR }, name: 'Preparar propuestas', type: 'n8n-nodes-base.code', typeVersion: 2, position: [260, 0] },
    {
      parameters: {
        method: 'POST', url: '={{ $json.url }}', authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', sendHeaders: true,
        headerParameters: { parameters: [{ name: 'Idempotency-Key', value: '={{ $json.key }}' }, { name: 'X-Execution-Id', value: '={{ $execution.id }}' }, { name: 'X-Treidilor-Agente', value: '={{ $json.agent }}' }] },
        sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.body) }}',
        options: { timeout: 15000, redirect: { redirect: { followRedirects: false } }, batching: { batch: { batchSize: 1, batchInterval: 1000 } }, response: { response: { fullResponse: true, neverError: true, responseFormat: 'text' } } },
      },
      name: 'Enviar propuesta', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [520, 0], credentials: { httpHeaderAuth: { id: 'REEMPLAZAR_AL_IMPORTAR', name: CREDENCIAL } },
      onError: 'continueRegularOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 2000,
    },
    { parameters: { jsCode: CODIGO_RESUMEN }, name: 'Resumen', type: 'n8n-nodes-base.code', typeVersion: 2, position: [780, 0] },
  ];
  const cadena = {};
  ['Ejecutar a mano', 'Preparar propuestas', 'Enviar propuesta'].forEach((n, i, a) => { cadena[n] = { main: [[{ node: i === 2 ? 'Resumen' : a[i + 1], type: 'main', index: 0 }]] }; });
  const wf = { name: 'Treidilor AI · Entregar propuestas (local)', nodes: nodos, connections: cadena, active: false, settings: { executionOrder: 'v1', timezone: 'Europe/Madrid', executionTimeout: 300, saveManualExecutions: true, saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all' }, tags: [] };
  return serializar(normalizarWorkflow(wf));
}

export function main(argv = process.argv.slice(2)) {
  const destino = path.join(SALIDA, ARCHIVO); const esperado = construirPropuestas();
  if (argv.includes('--check')) { const actual = fs.existsSync(destino) ? fs.readFileSync(destino, 'utf8') : null; if (actual === esperado) { console.log(`✔ ${ARCHIVO}`); return 0; } console.error(`✘ ${ARCHIVO} no coincide con el generador`); return 1; }
  fs.mkdirSync(SALIDA, { recursive: true }); fs.writeFileSync(destino, esperado); console.log(`Escrito ${path.relative(RAIZ, destino)}`); return 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
