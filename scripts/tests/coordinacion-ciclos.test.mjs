// Coordinación entre despliegues y ciclos: latido, procesos matados, recuperación sin duplicar y espera previa al despliegue.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-coordinacion-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
const RAIZ = path.join(import.meta.dirname, '..', '..');
const lib = (r) => import(`../../src/lib/${r}`);
const A = await lib('abastecimiento/actividad.ts');
const C = await lib('abastecimiento/circuito.ts');
const M = await lib('comercio/motor.ts');
const R = await lib('comercio/reverificacion.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');
const cerrojo = () => path.join(DATOS, C.ARCHIVO_CERROJO);
const limpiar = () => { for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true }); };

test('un trabajo vivo se ve; terminado desaparece', () => {
  limpiar();
  const t = A.iniciarTrabajo('motor', 'com-x');
  assert.equal(A.hayTrabajoVivo('motor'), true);
  assert.equal(A.hayTrabajoVivo('circuito'), false);
  t.terminar();
  assert.equal(A.trabajos().vivos.length, 0);
});

test('proceso MATADO a mitad: primero se ve vivo, sin latido pasa a cortado y el cerrojo se libera', async () => {
  limpiar();
  const hijo = spawn(process.execPath, ['--experimental-transform-types', '--no-warnings', '--import', './scripts/register-ts.mjs', '--input-type=module', '-e',
    "const A=await import('./src/lib/abastecimiento/actividad.ts');const C=await import('./src/lib/abastecimiento/circuito.ts');C.tomarCerrojo();A.iniciarTrabajo('motor','com-hijo');console.log('listo');setInterval(()=>{},1000);"], { cwd: RAIZ, env: process.env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, mal) => { hijo.stdout.on('data', (d) => { if (String(d).includes('listo')) ok(); }); hijo.on('exit', () => mal(new Error('el hijo terminó antes'))); });
  assert.equal(A.hayTrabajoVivo('motor'), true, 'visible desde otro proceso');
  assert.equal(C.tomarCerrojo(), false, 'su cerrojo impide otro ciclo');
  const salida = new Promise((ok) => hijo.on('exit', ok)); hijo.kill('SIGKILL'); await salida;
  const despues = new Date(Date.now() + A.LATIDO_CADUCA_MS + 1000);
  assert.equal(A.trabajos(despues).cortados.length, 1);
  const hace = new Date(Date.now() - A.LATIDO_CADUCA_MS - 1000); fs.utimesSync(cerrojo(), hace, hace);
  assert.equal(C.tomarCerrojo(), true, 'libre a los 3 minutos, no a las 2 horas');
  C.soltarCerrojo();
  assert.equal(A.recogerCortados(despues).length, 1);
  assert.equal(A.trabajos(despues).cortados.length, 0);
});

test('nadie borra el cerrojo de otro', () => {
  limpiar();
  assert.equal(C.tomarCerrojo(), true);
  fs.writeFileSync(cerrojo(), JSON.stringify({ id: 'otro' }));
  C.soltarCerrojo();
  assert.ok(fs.existsSync(cerrojo()));
});

test('con un ciclo del motor vivo en otro proceso no arranca un segundo', () => {
  limpiar();
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto' } }));
  const t = A.iniciarTrabajo('motor', 'com-otro');
  assert.ok(M.condicionesMotor().motivos.includes('ciclo_en_curso'));
  t.terminar();
  assert.ok(!M.condicionesMotor().motivos.includes('ciclo_en_curso'));
});

test('corte justo después de publicar: se reconoce, queda vigilada, no se duplica y cuenta para el día', async () => {
  limpiar();
  const AHORA = new Date();
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto' } }));
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify([{ id: 'ficha-a-medias', title: 'Pila Plus', price: 24.9, gtin: '5000394141001', sourceId: '46000000001', affiliateUrl: 'https://www.awin1.com/pclick.php?p=1&a=2&m=63006', category_id: 'jardin-bricolaje-herramientas', image: 'https://x/a.jpg', description: 'd' }]));
  fs.writeFileSync(path.join(DATOS, 'comercio-productos.json'), JSON.stringify({ items: { 'awin:46000000001:ES': { clave: 'awin:46000000001:ES', estado: 'READY', titulo: 'Pila Plus', gtin: '5000394141001', anuncianteId: '63006', urlComercio: 'https://ladrogueria.com/x', precio: 24.9, razones: [], descubiertoEn: AHORA.toISOString(), actualizadoEn: AHORA.toISOString() } } }));
  fs.writeFileSync(path.join(DATOS, 'comercio-estado.json'), JSON.stringify({ ejecuciones: [{ clave: M.claveCiclo(AHORA), empezada: AHORA.toISOString(), terminada: null, modo: 'auto', actor: 'programador', metricas: {}, publicacion: null, errores: [] }], ajustes: [] }));
  assert.deepEqual(M.recuperarInterrupciones(AHORA), { ciclos: 1, publicaciones: 1 });
  assert.equal(M.leerProductosComerciales()['awin:46000000001:ES'].estado, 'PUBLISHED');
  assert.equal(M.leerProductosComerciales()['awin:46000000001:ES'].publicadoEn.slice(0, 10), AHORA.toISOString().slice(0, 10));
  assert.ok(R.leerVigilados()['ficha-a-medias']);
  assert.ok(M.leerEstadoMotor().ejecuciones[0].errores.includes('ciclo:interrumpido'), 'no cuenta como hecho');
  assert.deepEqual(M.recuperarInterrupciones(AHORA), { ciclos: 0, publicaciones: 0 }, 'idempotente');
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8')).length, 1);
});

test('esperar-ciclo: pasa al instante sin ciclo, espera mientras lo hay y no despliega a ciegas', async () => {
  let activos = 0, pedidas = 0;
  const srv = http.createServer((_q, r) => { pedidas += 1; const activa = activos > 0; activos -= 1; r.end(JSON.stringify({ automatizacion: { activa, trabajos: activa ? ['motor'] : [], desde: null } })); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}/api/health`;
  const correr = (...extra) => new Promise((ok) => { const p = spawn(process.execPath, ['scripts/esperar-ciclo.mjs', '--url', url, '--pausa', '0.05', ...extra], { cwd: RAIZ }); let t = ''; p.stdout.on('data', (d) => { t += d; }); p.stderr.on('data', (d) => { t += d; }); p.on('exit', (codigo) => ok({ codigo, t })); });
  let r = await correr(); assert.equal(r.codigo, 0); assert.equal(pedidas, 1);
  activos = 3; pedidas = 0; r = await correr(); assert.equal(r.codigo, 0, r.t); assert.equal(pedidas, 4); assert.match(r.t, /esperando/);
  activos = 1e9; r = await correr('--maximo', '0.003'); assert.equal(r.codigo, 1);
  await new Promise((ok) => srv.close(ok));
  r = await correr(); assert.equal(r.codigo, 1); assert.match(r.t, /a ciegas/);
});
