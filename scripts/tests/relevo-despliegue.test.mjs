// Relevo del contenedor: bloqueo mutuo despliegue ↔ ciclos, abandono y comportamiento del servidor compilado y del hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-relevo-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
const lib = (r) => import(`../../src/lib/${r}`);
const A = await lib('abastecimiento/actividad.ts');
const R = await lib('abastecimiento/relevo.ts');
const C = await lib('abastecimiento/circuito.ts');
const M = await lib('comercio/motor.ts');
const D = await lib('abastecimiento/descubrimiento.ts');
const limpiar = () => { for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true }); };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const callado = { registrar: () => {} };
const politica = () => fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto' }, descubrimiento: { activo: true } }));

test('un ciclo activo impide el relevo; cuando termina, se permite', async () => {
  limpiar();
  const ciclo = A.iniciarTrabajo('motor', 'com-1');
  const r = R.crearRelevo({ latidoMs: 20, ...callado });
  assert.equal(r.listo(), false); assert.deepEqual(r.esperando(), ['motor']);
  await dormir(70); assert.equal(r.listo(), false);
  ciclo.terminar(); await dormir(70);
  assert.equal(r.listo(), true);
  r.detener();
});

test('un despliegue en curso impide iniciar ciclos nuevos (descubrimiento, circuito y motor)', async () => {
  limpiar(); politica();
  const r = R.crearRelevo({ colaMs: 60_000, ...callado });
  assert.equal(r.listo(), true, 'sin ciclos, el relevo es inmediato');
  assert.equal(A.iniciarTrabajo('motor', 'x'), null);
  assert.ok(M.condicionesMotor().motivos.includes('despliegue_en_curso'));
  assert.ok(C.condicionesCircuito().motivos.includes('despliegue_en_curso'));
  assert.ok(D.condicionesDescubrimiento().motivos.includes('despliegue_en_curso'));
  const m = await M.ejecutarCiclo({ filas: async () => [] });
  assert.equal(m.ejecutado, false);
  assert.equal(A.trabajos().vivos.length, 0, 'no queda rastro de un ciclo que no empezó');
  r.detener();
  const t = A.iniciarTrabajo('motor', 'y'); assert.ok(t); t.terminar();
});

test('bloqueos abandonados: un relevo muerto y un ciclo muerto dejan de valer solos', async () => {
  limpiar();
  const dir = path.join(DATOS, 'abastecimiento-relevo'); fs.mkdirSync(dir, { recursive: true });
  const viejo = new Date(Date.now() - R.ABANDONO_MS - 1000).toISOString();
  fs.writeFileSync(path.join(dir, 'muerto.json'), JSON.stringify({ id: 'muerto', desde: viejo, latidoEn: viejo, hasta: null }));
  assert.equal(R.hayRelevo(), false);
  assert.ok(!fs.existsSync(path.join(dir, 'muerto.json')), 'se retira');
  const act = path.join(DATOS, 'abastecimiento-actividad'); fs.mkdirSync(act, { recursive: true });
  fs.writeFileSync(path.join(act, 'z.json'), JSON.stringify({ id: 'z', tipo: 'motor', latidoEn: viejo, empezadoEn: viejo, clave: 'c', pid: 1 }));
  const r = R.crearRelevo(callado); assert.equal(r.listo(), true, 'un ciclo sin latido no bloquea el despliegue'); r.detener();
  fs.writeFileSync(path.join(dir, 'cola.json'), JSON.stringify({ id: 'cola', desde: viejo, latidoEn: viejo, hasta: new Date(Date.now() - 1).toISOString() }));
  assert.equal(R.hayRelevo(), false, 'la cola caduca sola');
});

test('carrera: ciclo y relevo arrancando a la vez nunca quedan los dos en marcha', () => {
  for (let i = 0; i < 100; i += 1) {
    limpiar();
    const primero = i % 2 === 0;
    const t = primero ? A.iniciarTrabajo('motor', 'c') : null;
    const r = R.crearRelevo(callado);
    const despues = primero ? t : A.iniciarTrabajo('motor', 'c');
    assert.ok(!(despues && r.listo()), `iteración ${i}`);
    despues?.terminar(); r.detener();
  }
});
