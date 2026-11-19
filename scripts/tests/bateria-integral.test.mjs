// Integridad del plan de la batería integral conjunta (`automation/bateria-integral.json`): cobertura de los 14 agentes, grupos y áreas válidos, pruebas nuevas disponibles y sin ejecución de lo aplazado.
import test from 'node:test';
import assert from 'node:assert/strict';
const B = await import('../automation/bateria-integral.mjs');
const m = B.leerManifiesto();

test('COBERTURA · los 14 agentes (00–13) y las 10 áreas están representados; ids únicos; grupos válidos', () => {
  assert.deepEqual(B.cobertura(m).sinCobertura, []);
  assert.equal(new Set(m.pruebas.map((p) => p.id)).size, m.pruebas.length);
  for (const p of m.pruebas) { assert.ok(m.grupos.includes(p.grupo), p.id); assert.ok(m.areas.includes(p.area), `${p.id}: área ${p.area}`); assert.ok(['web', 'director', 'agente-04'].includes(p.rama), p.id); assert.ok(p.que && p.que.length > 20, p.id); }
  for (const a of m.areas) assert.ok(m.pruebas.some((p) => p.area === a), `sin pruebas del área ${a}`);
  const agentesConPrueba = new Set(m.pruebas.filter((p) => p.grupo === 'verificada').flatMap((p) => p.agente.split(',')));
  for (const a of B.AGENTES) assert.ok(agentesConPrueba.has(a) || agentesConPrueba.has('*'), `agente ${a} sin prueba verificada`);
});

test('DISPONIBILIDAD · todo archivo de la rama «web» existe; las pruebas nuevas de esta rama existen; lo aplazado y lo de despliegue no tiene comando', () => {
  for (const p of m.pruebas) {
    if (p.rama === 'web') for (const f of p.archivos ?? []) assert.ok(B.existe(f), `${p.id}: falta ${f}`);
    if (p.grupo === 'nueva' && p.rama === 'web' && (p.archivos ?? []).length) for (const f of p.archivos) assert.ok(B.existe(f), `${p.id}: falta ${f}`);
    if (p.grupo === 'aplazada' || p.grupo === 'despliegue') assert.equal((p.archivos ?? []).length, 0, `${p.id}: lo aplazado o de despliegue no se ejecuta desde la batería`);
  }
});

test('EJECUCIÓN · el plan y la verificación no ejecutan nada y devuelven 0; las `nueva` sin archivo se listan como pendientes (X02–X06)', () => {
  const silencio = console.log; console.log = () => {};
  try { assert.equal(B.main([]), 0); assert.equal(B.main(['--verificar']), 0); } finally { console.log = silencio; }
  const pendientes = m.pruebas.filter((p) => p.grupo === 'nueva' && !(p.archivos ?? []).length).map((p) => p.id);
  assert.deepEqual(pendientes, ['X02', 'X03', 'X04', 'X05', 'X06']);
});
