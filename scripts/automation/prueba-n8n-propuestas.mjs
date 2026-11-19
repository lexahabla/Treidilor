#!/usr/bin/env node
/**
 * PRUEBA AUTOMATIZADA (X03) del workflow «Entregar propuestas» en el n8n LOCAL AISLADO. Sustituye al procedimiento manual: comprueba el aislamiento, levanta un servidor web de PRUEBAS con datos
 * sintéticos y propios, importa el workflow local con credenciales de ENSAYO, lo ejecuta y comprueba: alta (201), reenvío idempotente (200), alcance insuficiente (403), token inválido (401),
 * límite por minuto (429, que NO se reintenta) y reintentos ante conexión caída (3 intentos separados ≈2 s). Al terminar neutraliza las credenciales y detiene todo lo que arrancó.
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/automation/prueba-n8n-propuestas.mjs --servidor <dist/server/entry.mjs> --trabajo <carpeta FUERA del repositorio>
 * Requisitos (los pone el operador): Docker Desktop en marcha y el entorno local de pruebas arrancado (`docker compose … up -d`, ver `automation/dev/docker-compose.n8n.yml`) y un `astro build` previo.
 * Nunca toca producción: solo `*.local.json`, solo el contenedor `treidilor-n8n-pruebas`, puerto 4350 del equipo, sin tokens en disco, sin activar nada, sin credenciales reales.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const N8N = 'treidilor-n8n-pruebas';
const CRED_ID = 'PROPUESTAS-LOCAL-1';
const PUERTO = 4350;
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
const salir = (m, c = 2) => { console.error(m); process.exit(c); };
if (!args.servidor || !args.trabajo) salir('Uso: prueba-n8n-propuestas.mjs --servidor <dist/server/entry.mjs> --trabajo <carpeta fuera del repositorio>');
const servidor = path.resolve(args.servidor); const trabajo = path.resolve(args.trabajo);
if (!fs.existsSync(servidor)) salir(`No existe ${servidor}: ejecuta antes «astro build».`);
if (trabajo.toLowerCase().startsWith(RAIZ.toLowerCase() + path.sep)) salir('La carpeta de trabajo debe estar FUERA del repositorio.');
const datos = path.join(trabajo, 'datos');
fs.rmSync(datos, { recursive: true, force: true }); // cada ejecución parte de datos sintéticos limpios
fs.mkdirSync(datos, { recursive: true });
for (const n of ['products', 'categories', 'sections', 'deleted-product-ids']) fs.writeFileSync(path.join(datos, `${n}.json`), '[]');
process.env.TRADYLOR_DATA_DIR = datos; process.env.ADMIN_USERNAME = 'tester'; process.env.ADMIN_PASSWORD = 'Test-pass-123'; process.env.AUTOMATION_API_ENABLED = 'true';

const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const limpiar = (t) => t.split('\n').filter((l) => l.trim() && !/license SDK/i.test(l));
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// 1) Aislamiento y entorno
try { docker('version', '--format', '{{.Server.Version}}'); } catch { salir('Docker no responde: arranca Docker Desktop y el entorno local de pruebas.'); }
const vivos = docker('ps', '--format', '{{.Names}}').split('\n');
for (const c of [N8N, 'treidilor-puente-salida', 'treidilor-puente-entrada']) if (!vivos.includes(c)) salir(`Falta el contenedor «${c}»: arranca el entorno (docker compose --env-file automation/dev/.env.n8n -f automation/dev/docker-compose.n8n.yml up -d).`);
try { execFileSync(process.execPath, [path.join(RAIZ, 'scripts/automation/comprobar-aislamiento.mjs'), '--sin-servidor'], { stdio: 'inherit' }); } catch { salir('✖ El aislamiento no está garantizado: no se ejecuta nada.', 1); }

// 2) Workflow local (nunca producción)
const wf = JSON.parse(fs.readFileSync(path.join(RAIZ, 'automation', 'workflows-propuestas', 'propuestas-entregar.local.json'), 'utf8'));
if (!/\(local\)/.test(wf.name) || /producci[oó]n/i.test(wf.name)) salir('✖ No es un workflow local.', 1);
const credName = wf.nodes.find((n) => n.credentials).credentials.httpHeaderAuth.name;
for (const n of wf.nodes) if (n.credentials) n.credentials.httpHeaderAuth.id = CRED_ID; // id propio: no pisa la credencial de lectura
const existentes = new Map(limpiar(docker('exec', N8N, 'n8n', 'list:workflow')).map((l) => l.split('|')).filter((p) => p.length === 2).map(([id, n]) => [n.trim(), id.trim()]));
if (existentes.has(wf.name)) wf.id = existentes.get(wf.name);

// 3) Clientes de ensayo (los tokens solo viven en memoria)
const A = await import('../../src/lib/automationApi.ts');
const mk = (name, scopes, rate = 120) => { const r = A.createClient({ name, scopes, ratePerMinute: rate, ttlDays: 1 }); if (!r.ok) salir(`No se pudo crear el cliente ${name}: ${r.message}`, 1); return r.token; };
const T = { propuestas: mk('n8n-propuestas-ensayo', ['proposals:create']), lectura: mk('n8n-lectura-ensayo', ['catalog:read']), limite: mk('n8n-limite-ensayo', ['proposals:create'], 1), invalido: `tai_${'0'.repeat(16)}_${'A'.repeat(43)}` };

// 4) Servidor web de PRUEBAS (propio, datos sintéticos, interruptor de propuestas solo en este proceso)
let web = null;
const arrancar = async () => {
  web = spawn(process.execPath, [servidor], { env: { ...process.env, HOST: '0.0.0.0', PORT: String(PUERTO), TRADYLOR_DATA_DIR: datos, TRADYLOR_IMAGES_DIR: path.join(datos, 'images'), AUTOMATION_API_ENABLED: 'true', AUTOMATION_PROPOSALS_ENABLED: 'true' }, stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 40; i += 1) { try { const r = await fetch(`http://127.0.0.1:${PUERTO}/api/health`); if (r.ok) return; } catch { /* aún no */ } await dormir(500); }
  throw new Error('El servidor de pruebas no respondió.');
};
const parar = async () => { if (web && web.exitCode === null) { web.kill(); await dormir(500); } web = null; };

const credencial = (token, valor = null) => {
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'tai-cred-')); const f = path.join(c, 'c.json');
  fs.writeFileSync(f, JSON.stringify([{ id: CRED_ID, name: credName, type: 'httpHeaderAuth', data: { name: 'Authorization', value: `Bearer ${valor ?? token}` } }]), { mode: 0o600 });
  const e = `/tmp/cred-${Date.now()}.json`; docker('cp', f, `${N8N}:${e}`); fs.rmSync(c, { recursive: true, force: true });
  limpiar(docker('exec', N8N, 'n8n', 'import:credentials', `--input=${e}`)); docker('exec', '-u', 'root', N8N, 'rm', '-f', e);
};
let wfId = null;
const ejecutar = () => {
  const bruto = docker('exec', '-e', 'N8N_RUNNERS_BROKER_PORT=5690', N8N, 'n8n', 'execute', `--id=${wfId}`);
  const rd = JSON.parse(bruto.slice(bruto.indexOf('{', bruto.indexOf('===='))));
  const r = rd.data.resultData.runData.Resumen?.[0]?.data?.main?.[0]?.[0]?.json;
  return r ? { creadas: r.creadas, repetidas: r.repetidas, rechazadas: r.rechazadas, errores: r.errores, detener: r.detener, estados: r.filas.map((f) => f.estado) } : null;
};

const resultados = []; let fallos = 0;
const esperar = (nombre, ok, detalle) => { resultados.push({ nombre, ok }); if (!ok) fallos += 1; console.log(`${ok ? '✔' : '✖'} ${nombre} — ${detalle}`); };
try {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tai-imp-')); fs.writeFileSync(path.join(tmp, 'wf.json'), JSON.stringify(wf));
  const dst = `/tmp/imp-${Date.now()}`; docker('cp', tmp, `${N8N}:${dst}`); fs.rmSync(tmp, { recursive: true, force: true });
  limpiar(docker('exec', N8N, 'n8n', 'import:workflow', '--separate', `--input=${dst}`));
  wfId = limpiar(docker('exec', N8N, 'n8n', 'list:workflow')).map((l) => l.split('|')).find((p) => p[1]?.trim() === wf.name)[0].trim();
  await arrancar();
  credencial(T.propuestas); let r = ejecutar();
  esperar('alta: la propuesta se crea (201)', r && r.creadas === 1 && r.estados[0] === 201, JSON.stringify(r));
  r = ejecutar(); esperar('reenvío idempotente (200, sin duplicar)', r && r.repetidas === 1 && r.estados[0] === 200, JSON.stringify(r));
  credencial(T.lectura); r = ejecutar(); esperar('token de solo lectura: alcance insuficiente (403) y el flujo se detiene', r && r.estados[0] === 403 && r.detener === true, JSON.stringify(r));
  credencial(T.invalido); r = ejecutar(); esperar('token inválido (401) y el flujo se detiene', r && r.estados[0] === 401 && r.detener === true, JSON.stringify(r));
  credencial(T.limite); r = ejecutar(); const r2 = ejecutar();
  esperar('límite por minuto: la primera pasa (201) y la segunda recibe 429 sin reintentos automáticos y detiene', r && r.estados[0] === 201 && r2 && r2.estados[0] === 429 && r2.detener === true, `${JSON.stringify(r)} → ${JSON.stringify(r2)}`);
  await parar();
  // Reintentos: un servidor que cierra cada conexión; n8n debe intentarlo 3 veces (≈2 s entre intentos) y terminar con un error sin duplicar nada
  // El contador corre en OTRO proceso: la ejecución de n8n es síncrona y bloquearía el bucle de eventos de este.
  const archivoContador = path.join(trabajo, 'conexiones.txt');
  fs.rmSync(archivoContador, { force: true });
  const contador = spawn(process.execPath, ['-e', "const net=require('node:net'),fs=require('node:fs');net.createServer((s)=>{fs.appendFileSync(process.argv[1],Date.now()+'\\n');s.destroy();}).listen(" + PUERTO + ",'0.0.0.0');", archivoContador], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let errContador = ''; contador.stderr.on('data', (d) => { errContador += String(d); });
  await dormir(1500);
  credencial(T.propuestas); r = ejecutar(); contador.kill(); await dormir(300);
  if (errContador) console.error(`contador: ${errContador.slice(0, 200)}`);
  const tiempos = fs.existsSync(archivoContador) ? fs.readFileSync(archivoContador, 'utf8').split(/\r?\n/).filter(Boolean).map(Number) : [];
  const huecos = tiempos.slice(1).map((t, i) => t - tiempos[i]);
  esperar('conexión caída: 3 intentos separados ≈2 s y resultado final con error', tiempos.length === 3 && huecos.every((h) => h >= 1500 && h <= 4500) && r && r.errores === 1, `${tiempos.length} conexiones, separación ${huecos.join(',')} ms, ${JSON.stringify(r)}`);
  const cola = JSON.parse(fs.readFileSync(path.join(datos, 'automation-proposals.json'), 'utf8')).proposals;
  esperar('cola: 2 propuestas pendientes (una por cliente), ninguna aplicada', cola.length === 2 && cola.every((p) => p.state === 'pendiente' && p.applied === false), `${cola.length} propuestas`);
  esperar('catálogo intacto (sin escrituras comerciales)', ['products', 'categories', 'sections', 'deleted-product-ids'].every((n) => fs.readFileSync(path.join(datos, `${n}.json`), 'utf8') === '[]'), 'archivos vacíos como al empezar');
} catch (e) {
  fallos += 1; console.error(`✖ Error durante la prueba: ${String(e.message ?? e).slice(0, 300)}`);
} finally {
  await parar();
  try { credencial(null, 'REVOCADO'); console.log('credencial de ensayo neutralizada'); } catch { console.error('⚠ No se pudo neutralizar la credencial de ensayo: hazlo a mano.'); fallos += 1; }
  console.log(`\n${fallos === 0 ? '✔' : '✖'} X03: ${resultados.filter((x) => x.ok).length}/${resultados.length} comprobaciones superadas${fallos ? `, ${fallos} problema(s)` : ''}`);
}
process.exit(fallos === 0 ? 0 : 1);
