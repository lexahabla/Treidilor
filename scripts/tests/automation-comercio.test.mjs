// Alcance `comercio:read` (API de automatización): resultado del motor comercial en SOLO LECTURA. Interruptor apagado por defecto, alcance exclusivo,
// minimización de datos y pruebas NEGATIVAS: con ese token no se puede importar, publicar, modificar productos/puntuaciones/reglas/ciclos ni usar nada administrativo.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-automation-comercio-');
delete process.env.AUTOMATION_API_ENABLED; delete process.env.AUTOMATION_COMERCIO_ENABLED;
const A = await import('../../src/lib/automationApi.ts');
const Lib = await import('../../src/lib/automationComercio.ts');
const comercio = await import('../../src/pages/api/automation/v2/comercio.ts');
const catalogV1 = await import('../../src/pages/api/automation/v1/catalog.ts');
const catalogV2 = await import('../../src/pages/api/automation/v2/catalog.ts');
const analytics = await import('../../src/pages/api/automation/v1/analytics.ts');
const assign = await import('../../src/pages/api/automation/v1/categories/assign.ts');
const search = await import('../../src/pages/api/automation/v1/research/search.ts');
const adminComercio = await import('../../src/pages/api/admin/abastecimiento/comercio.ts');
const adminImport = await import('../../src/pages/api/admin/json-import/index.ts').catch(() => null);
const B = 'http://localhost';
const f = (n) => path.join(dir, n);
const sha = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null);
const snapshot = () => Object.fromEntries(fs.readdirSync(dir).filter((n) => !/^automation-audit/.test(n) && fs.statSync(f(n)).isFile()).map((n) => [n, sha(f(n))]));
const req = (url, token, method = 'GET', body) => new Request(B + url, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
const get = (mod, url, token) => mod.GET({ request: req(url, token) });

const hace = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const ejecucion = (n) => ({ clave: `com-2026120${n}`, empezada: hace(30 - n), terminada: hace(29 - n), modo: 'auto', actor: 'programador', metricas: { consultas: 3, filas: 40, descubiertos: 10, enriquecidos: 8, seleccionados: 1, observacion: 0, descartados: 2, borradores: 4, listos: 1, publicados: 1, publicables: 1, revalidados: 0, actualizados: 0, retirados: 0, repuestos: 0, borradoresImportados: 0, asinDetectados: 0, fuentesNuevas: 0, preciosDeCompetencia: 0 }, publicacion: { mensaje: 'Publicado 1', seleccion: ['k1'], excluidos: { confianza_insuficiente: 4, 'precio_sin_verificar https://secreto.example/x?tag=SECRETO': 1 }, productos: ['p-1'] }, errores: n === 2 ? ['feed:presupuesto_api_agotado https://secreto.example/?token=ABC'] : [] });
fs.writeFileSync(f('comercio-estado.json'), JSON.stringify({ ejecuciones: [1, 2, 3, 4].map(ejecucion), ajustes: [] }));
fs.writeFileSync(f('comercio-productos.json'), JSON.stringify({ items: { a: { clave: 'a', estado: 'PUBLISHED' }, b: { clave: 'b', estado: 'RESEARCHED' }, c: { clave: 'c', estado: 'REJECTED' } } }));
fs.writeFileSync(f('abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto', portada: false } }));
fs.writeFileSync(f('products.json'), JSON.stringify([{ id: 'p-1', slug: 'p-1', title: 'Producto de prueba', price: 20, category: 'Sonido', network: 'amazon', merchant: 'Tienda', currency: 'EUR', inStock: true, affiliateUrl: 'https://afiliado.example/?tag=SECRETO' }]));

let comercioTok; let catalogTok;
test('desactivada por defecto: sin interruptores la ruta es 404 aunque exista el token', async () => {
  assert.equal((await get(comercio, '/api/automation/v2/comercio', 'tai_0000000000000000_' + 'a'.repeat(43))).status, 404);
  process.env.AUTOMATION_API_ENABLED = 'true';
  const c = A.createClient({ name: 'Director · comercio', scopes: ['comercio:read'] }); assert.equal(c.ok, true, JSON.stringify(c)); comercioTok = c.token;
  assert.equal((await get(comercio, '/api/automation/v2/comercio', comercioTok)).status, 404, 'con la API activa pero sin AUTOMATION_COMERCIO_ENABLED sigue apagada');
  process.env.AUTOMATION_COMERCIO_ENABLED = 'true';
});

test('el alcance es exclusivo: no se combina con otros y un token de lectura de catálogo no lo satisface', async () => {
  for (const s of ['catalog:read', 'analytics:read', 'catalog:write', 'research:search']) { const r = A.createClient({ name: 'mezcla', scopes: ['comercio:read', s] }); assert.equal(r.ok, false, s); assert.equal(r.code, 'alcance_exclusivo'); }
  const c = A.createClient({ name: 'Lector catálogo', scopes: ['catalog:read', 'analytics:read'] }); catalogTok = c.token;
  assert.equal((await get(comercio, '/api/automation/v2/comercio', catalogTok)).status, 403, 'catalog:read no abre comercio');
  assert.equal((await get(comercio, '/api/automation/v2/comercio')).status, 401, 'sin token');
});

test('lectura autorizada: ciclos, estados, motivos, publicados, fuentes y mantenimiento, con datos minimizados', async () => {
  const antes = snapshot();
  const r = await get(comercio, '/api/automation/v2/comercio?cycles=3', comercioTok); assert.equal(r.status, 200);
  const j = await r.json(); assert.equal(j.schema, 'automation-comercio/1'); assert.equal(j.modoDelMotor, 'auto');
  assert.equal(j.ciclos.length, 3); assert.equal(j.ciclos[0].id, 'com-20261204', 'más reciente primero');
  assert.equal(j.ciclos[2].estado, 'terminado_con_errores'); assert.equal(j.ciclos[0].metricas.publicados, 1); assert.deepEqual(j.registroPorEstado, { PUBLISHED: 1, RESEARCHED: 1, REJECTED: 1 });
  assert.equal(j.ciclos[0].publicacion.motivosDeExclusion.confianza_insuficiente, 4); assert.deepEqual(j.ciclos[0].publicacion.publicados, ['p-1']);
  const texto = JSON.stringify(j);
  assert.doesNotMatch(texto, /SECRETO|ABC|afiliado\.example|secreto\.example|token=|tag=/i, 'sin enlaces, credenciales ni afiliación');
  assert.ok(Array.isArray(j.fuentes) && j.fuentes.length > 0);
  assert.deepEqual(snapshot(), antes, 'la lectura no escribe ningún dato');
  for (const bad of ['?cycles=0', '?cycles=11', '?cycles=x', '?otro=1', '?cycles=1&cycles=2']) assert.equal((await get(comercio, '/api/automation/v2/comercio' + bad, comercioTok)).status, 400, bad);
});

test('NEGATIVAS: con comercio:read no se lee catálogo ni analítica, no se escribe, no se investiga y no se llega a nada administrativo', async () => {
  process.env.AUTOMATION_READ_V2_ENABLED = 'true'; process.env.AUTOMATION_WRITE_ENABLED = 'true'; process.env.AUTOMATION_RESEARCH_ENABLED = 'true'; // todos los interruptores abiertos: solo el alcance protege
  const antes = snapshot();
  assert.equal((await get(catalogV1, '/api/automation/v1/catalog', comercioTok)).status, 403);
  assert.equal((await get(catalogV2, '/api/automation/v2/catalog', comercioTok)).status, 403);
  assert.equal((await get(analytics, '/api/automation/v1/analytics', comercioTok)).status, 403);
  // escritura de catálogo (asignar categoría, importación de categorías) y búsqueda web: rechazadas por alcance
  assert.ok([401, 403, 404, 405].includes((await assign.POST({ request: req('/api/automation/v1/categories/assign', comercioTok, 'POST', { id: 'p-1', category_id: 'x' }) })).status));
  assert.ok([401, 403, 404, 405].includes((await search.POST({ request: req('/api/automation/v1/research/search', comercioTok, 'POST', { query: 'prueba de consulta' }) })).status));
  // métodos de escritura sobre la propia ruta: 405 (solo GET)
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) { const r = await comercio.ALL({ request: req('/api/automation/v2/comercio', comercioTok, m, m === 'DELETE' ? undefined : { x: 1 }) }); assert.equal(r.status, 405, m); }
  // rutas administrativas (sesión) y del motor: el token de automatización no vale
  const cuerpo = { accion: 'ejecutar' };
  const rutasAdmin = [adminComercio, adminImport].filter(Boolean);
  for (const mod of rutasAdmin) for (const metodo of ['GET', 'POST', 'PUT', 'DELETE']) if (mod[metodo]) { const r = await mod[metodo]({ request: req('/api/admin/x', comercioTok, metodo, metodo === 'GET' ? undefined : cuerpo), url: new URL(B + '/api/admin/x'), params: {} }); assert.ok([401, 403].includes(r.status), `${metodo}: ${r.status}`); }
  assert.deepEqual(snapshot(), antes, 'ni una sola escritura en los datos del motor, del catálogo ni de la política');
});

test('revocar el token lo desactiva; el módulo de lectura no importa ninguna función del motor que escriba', async () => {
  const lista = A.listClients().clients.find((c) => c.name === 'Director · comercio');
  assert.ok(lista.scopes.length === 1 && lista.scopes[0] === 'comercio:read'); assert.ok(Date.parse(lista.expiresAt) - Date.now() <= 90 * 86_400_000);
  const sinComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const src = sinComentarios(fs.readFileSync(path.resolve('src/lib/automationComercio.ts'), 'utf8') + fs.readFileSync(path.resolve('src/pages/api/automation/v2/comercio.ts'), 'utf8'));
  assert.doesNotMatch(src, /ejecutarCiclo|ejecutarMantenimiento|guardarProductos|writeFile|escribirJson|publicar|importar|fetch\(/, 'solo lecturas');
  A.revokeClient(lista.id); assert.equal((await get(comercio, '/api/automation/v2/comercio', comercioTok)).status, 401);
});

test('laboratorio: el script que crea el cliente de pruebas solo funciona en un directorio de laboratorio, con alcance comercio:read, caducidad de 1 día y sin imprimir el token', () => {
  const lab = fs.readFileSync(path.resolve('scripts/lab/crear-cliente-comercio.mjs'), 'utf8');
  assert.match(lab, /primer-ciclo\|lab/); assert.ok(lab.includes("scopes: ['comercio:read'], ttlDays: 1")); assert.doesNotMatch(lab, /console\.log\([^)]*token/i);
});
