// Cobertura comercial (Equipo C · ronda 2): análisis por categoría, investigación, matriz y plan dirigido.
// Datos SINTÉTICOS escritos aquí (nunca datos de producción). Sin red, sin IA, sin credenciales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const lib = await import('../cobertura-lib.mjs');
const { nodoPorId, RAICES_APROBADAS } = await import('../../src/lib/taxonomia/arbol.ts');

const AHORA = new Date('2026-11-30T23:00:00Z');
const RECIENTE = '2026-11-30T21:30:00Z';
const ANTIGUO = '2026-10-28T10:00:00Z';
const prod = (o) => ({ network: 'aliexpress', externalId: String(Math.random()).slice(2, 14), title: '', mercado: 'ES', envioAMercado: true, syncedAt: RECIENTE, affiliateUrl: 'https://s.click.aliexpress.com/e/_x', ...o });

test('los huecos foco y las subcategorías del plan existen en la taxonomía real', () => {
  for (const id of lib.HUECOS_FOCO) assert.ok(nodoPorId(id), `${id} no existe`);
  for (const e of lib.PLAN_DESCUBRIMIENTO) assert.ok(nodoPorId(e.sub), `${e.sub} no existe`);
});

test('plan dirigido: cada palabra clave se clasifica en SU subcategoría (nunca rellena con productos ajenos)', () => {
  assert.deepEqual(lib.validarPlan(), []);
  // Un término ambiguo se detecta: «mochila» es moda (fuera de la taxonomía), no Trekking.
  const malo = [{ sub: 'deportes-outdoor--trekking', prioridad: 1, aliexpress: ['mochila'], ebay: [] }];
  const fallos = lib.validarPlan(malo);
  assert.equal(fallos.length, 1);
  assert.equal(fallos[0].termino, 'mochila');
  assert.deepEqual(lib.validarPlan([{ sub: 'motor-movilidad--no-existe', prioridad: 1 }])[0].motivo, 'subcategoria_inexistente');
});

test('estimación de llamadas: AliExpress 1/consulta, eBay 2/consulta (token + Browse), coste 0 €', () => {
  const plan = [
    { sub: 'motor-movilidad--patinetes-electricos', prioridad: 1, aliexpress: ['a', 'b'], ebay: ['c'] },
    { sub: 'deportes-outdoor--camping', prioridad: 2, aliexpress: ['d'], ebay: ['e', 'f'] },
  ];
  const e = lib.estimarLlamadas(plan);
  assert.deepEqual(e.consultas, { aliexpress: 3, ebay: 3 });
  assert.deepEqual(e.llamadas, { aliexpress: 3, ebay: 6, total: 9 });
  assert.equal(e.productosBrutosMax, 6 * lib.RESULTADOS_POR_CONSULTA);
  assert.equal(e.costeEuros, 0);
  assert.equal(lib.estimarLlamadas(plan, { prioridadMaxima: 1 }).llamadas.total, 4);
  assert.equal(lib.estimarLlamadas(plan, { paginas: 2 }).llamadas.total, 18);
  assert.deepEqual(lib.planParaHuecos(['deportes-outdoor--camping'], plan).map((x) => x.sub), ['deportes-outdoor--camping']);
});

test('descubiertos: «listo para ES» exige frescura ≤ 14 días, mercado ES con envío verificado y clasificación segura/probable', () => {
  const d = lib.analizarDescubiertos([
    prod({ title: 'Casco moto integral con visera' }),
    prod({ title: 'Casco moto integral doble visera', syncedAt: ANTIGUO }),
    prod({ title: 'Guantes moto verano', mercado: null }),
    prod({ title: 'Guantes moto invierno', envioAMercado: null, network: 'ebay' }),
    prod({ title: 'Licencia Windows 11 Pro', network: 'awin' }),
    prod({ title: 'Cosa sin señal alguna' }),
  ], { ahora: AHORA });
  const s = d.porSub['motor-movilidad--cascos-y-equipamiento-motorista'];
  assert.equal(s.total, 4);
  assert.equal(s.listos, 1);
  assert.deepEqual(s.porRed, { aliexpress: 3, ebay: 1 });
  assert.equal(d.porRaiz['motor-movilidad'].total, 4);
  assert.equal(d.fuera['software-licencias'], 1);
  assert.equal(d.sinCategoria.sin_clasificar, 1);
});

test('catálogo: cuenta la categoría ASIGNADA (lo que ve el comprador) y separa las categorías antiguas', () => {
  const c = lib.analizarCatalogo([
    { title: 'Auriculares TWS Lenovo', network: 'aliexpress', category_id: 'electronica-tecnologia', subcategory_id: 'electronica-tecnologia--audio-y-sonido' },
    { title: 'Ventilador para estufa', network: 'amazon', category_id: 'hogar', subcategory_id: 'hogar--calefaccion' },
    { title: 'Sin categoría', network: 'ebay' },
  ]);
  assert.equal(c.total, 3);
  assert.equal(c.asignadas['electronica-tecnologia--audio-y-sonido'], 1);
  assert.equal(c.asignadas['raiz:electronica-tecnologia'], 1);
  assert.equal(c.legado.hogar, 1);
  assert.equal(c.legado['(sin categoría)'], 1);
});

test('matriz: estados cubierta / escasa / vacía con oferta / hueco y las 7 raíces siempre presentes', () => {
  assert.equal(lib.estadoSubcategoria(5, 0), 'cubierta');
  assert.equal(lib.estadoSubcategoria(1, 0), 'escasa');
  assert.equal(lib.estadoSubcategoria(0, 5), 'vacia_con_oferta');
  assert.equal(lib.estadoSubcategoria(0, 4), 'hueco');
  const productos = Array.from({ length: 6 }, (_, i) => ({ title: `Auriculares ${i}`, category_id: 'electronica-tecnologia', subcategory_id: 'electronica-tecnologia--audio-y-sonido' }));
  const desc = lib.analizarDescubiertos(Array.from({ length: 5 }, (_, i) => prod({ title: `Patinete eléctrico modelo ${i}` })), { ahora: AHORA });
  const m = lib.matrizCobertura({ catalogo: lib.analizarCatalogo(productos), descubiertos: desc });
  assert.deepEqual(Object.keys(m.matriz), [...RAICES_APROBADAS]);
  const fila = (id) => m.filas.find((f) => f.id === id);
  assert.equal(fila('electronica-tecnologia--audio-y-sonido').estado, 'cubierta');
  assert.equal(fila('motor-movilidad--patinetes-electricos').estado, 'vacia_con_oferta');
  assert.equal(fila('motor-movilidad--cascos-y-equipamiento-motorista').estado, 'hueco');
  assert.ok(m.huecosFoco.includes('motor-movilidad--cascos-y-equipamiento-motorista'));
  assert.ok(!m.huecos.includes('motor-movilidad--patinetes-electricos'));
});

test('investigación: categoría de la consulta y ruido de servicios (seguros, Seguridad Social, inmobiliaria)', () => {
  const { registros, corruptas } = lib.leerJsonl([
    JSON.stringify({ consulta: 'hogar opiniones y comparativa', pais: 'ES', via: 'web-treidilor', fuentes: [
      { titulo: 'Los Mejores Seguros de Hogar: Comparativa', url: 'https://www.kelisto.es/seguros-hogar' },
      { titulo: 'Mejores páginas para comprar casa en España', url: 'https://ejemplo.es/a' },
      { titulo: 'Westwing | Tu tienda online de muebles y decoración', url: 'https://www.westwing.es' },
      { titulo: 'Las 10 mejores freidoras de aire', url: 'https://ejemplo.es/b' },
    ] }),
    '{ línea rota',
    JSON.stringify({ consulta: 'physical products affiliate program', pais: 'US', fuentes: [{ titulo: 'Affiliate guide 2026', url: 'https://ejemplo.com' }] }),
    JSON.stringify({ consulta: 'afiliación hogar comisión red', pais: 'ES', fuentes: [{ titulo: 'Web de la Seguridad Social', url: 'https://sede.seg-social.gob.es/x' }] }),
  ].join('\n'));
  assert.equal(corruptas, 1);
  const inv = lib.analizarInvestigacion(registros);
  assert.equal(inv.porRaiz['hogar-cocina'], 2);
  assert.equal(inv.porRaiz.generica, 1);
  assert.equal(inv.porTipo.servicio_no_producto, 3);
  assert.equal(inv.porTipo.producto_categoria, 1);
  assert.equal(inv.porTipo.otra_categoria, 1);
  assert.equal(inv.porTipo.sin_senal, 1);
  assert.ok(inv.raicesSinInvestigar.includes('motor-movilidad'));
  assert.equal(inv.ruidoServicios[0].dominio, 'kelisto.es');
});

test('CLI: trabaja sobre una COPIA, no toca el origen y se niega a escribir dentro del repositorio', () => {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const origen = fs.mkdtempSync(path.join(os.tmpdir(), 'cobertura-origen-'));
  const salida = fs.mkdtempSync(path.join(os.tmpdir(), 'cobertura-salida-'));
  fs.writeFileSync(path.join(origen, 'products.json'), JSON.stringify([{ id: 'p1', title: 'Auriculares TWS', network: 'aliexpress', category_id: 'electronica-tecnologia', subcategory_id: 'electronica-tecnologia--audio-y-sonido' }]));
  fs.writeFileSync(path.join(origen, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: RECIENTE, products: [prod({ title: 'Casco moto integral', externalId: '1005001234567890' })] }));
  fs.writeFileSync(path.join(origen, 'research-sources.director.jsonl'), JSON.stringify({ consulta: 'hogar preguntas frecuentes', fuentes: [{ titulo: 'Preguntas frecuentes del seguro de hogar', url: 'https://x.es' }] }) + '\n');
  const antes = Object.fromEntries(fs.readdirSync(origen).map((f) => [f, fs.readFileSync(path.join(origen, f), 'utf8')]));
  const node = [process.execPath, '--experimental-transform-types', '--import', './scripts/register-ts.mjs', 'scripts/cobertura-analizar.mjs'];
  const ok = spawnSync(node[0], [...node.slice(1), '--datos', origen, '--salida', salida, '--ahora', AHORA.toISOString(), '--sin-candidatos'], { cwd: repo, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const res = JSON.parse(fs.readFileSync(path.join(salida, 'cobertura-analisis.json'), 'utf8'));
  assert.equal(res.catalogo.total, 1);
  assert.equal(res.descubiertos.porSub['motor-movilidad--cascos-y-equipamiento-motorista'].listos, 1);
  assert.equal(res.investigacion.porTipo.servicio_no_producto, 1);
  assert.deepEqual(res.plan.fallosValidacion, []);
  assert.ok(fs.existsSync(path.join(salida, 'cobertura-resumen.txt')));
  for (const [f, txt] of Object.entries(antes)) assert.equal(fs.readFileSync(path.join(origen, f), 'utf8'), txt, `${f} modificado`);
  const dentro = spawnSync(node[0], [...node.slice(1), '--datos', origen, '--salida', path.join(repo, 'tmp-cobertura'), '--sin-candidatos'], { cwd: repo, encoding: 'utf8' });
  assert.equal(dentro.status, 2);
  assert.ok(!fs.existsSync(path.join(repo, 'tmp-cobertura')));
  assert.equal(fs.existsSync(res.datos.carpetaCopia), false, 'la copia de trabajo se retira al terminar');
  fs.rmSync(origen, { recursive: true, force: true });
  fs.rmSync(salida, { recursive: true, force: true });
});
