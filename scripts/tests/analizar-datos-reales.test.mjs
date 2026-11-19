// Analizador único de los datos reales (D01/D03/D04/D06): consume extraccion-min.json y datos-d03-d04.json (y ex-16/ex-18 si existen), informa EXACTAMENTE de lo que falta sin rellenar
// nada y no imprime contenido. Todo con archivos sintéticos en una carpeta temporal fuera del repositorio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'), 'tai-analizar-'));
const escribir = (n, v) => { const f = path.join(tmp, n); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const correr = (...argv) => spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', 'scripts/analizar-datos-reales.mjs', ...argv], { cwd: RAIZ, encoding: 'utf8', timeout: 120000, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')) });
const ficha = (id, extra = {}) => ({ id, title: `Producto ${id}`, category: 'Hogar', price: 10, currency: 'EUR', merchant: 'Comercio', network: 'awin', lastPriceSync: '2026-11-10T00:00:00Z', inStock: true, ...extra });
const hist = [{ date: '2026-11-01', price: 12 }, { date: '2026-11-10', price: 10 }];
const obs = (n) => Array.from({ length: n }, (_, i) => ({ capturedAt: `2026-11-0${i + 1}T10:00:00Z`, verifiedAt: `2026-11-0${i + 1}T11:00:00Z`, price: 10 - i, contextKey: 'eur:nuevo' }));
const FUENTES_OK = { 'products.json': { estado: 'ok' }, 'analytics-months.json': { estado: 'ok' }, 'home-layout.json': { estado: 'ok' } };
const d34 = (extra = {}) => ({ esquema: 'datos-reales-min/2', fuentes: FUENTES_OK, precios: [{ id: 'p1', history: hist, observations: obs(3) }], analitica: [{ month: '2026-10', metrics: { visitas: 10 }, topProductos: [{ productId: 'p1', visitas: 3 }] }], portada: { activada: true, publicada: { version: 1, blocks: [{ id: 'b1', title: 'Ofertas', refs: [{ kind: 'product', id: 'p1' }] }] }, borrador: { blocks: [] } }, ...extra });

test('COMPLETO · con todo lo necesario no falta nada (listo, código 0) y la salida contiene solo recuentos', () => {
  const r = correr('--min', escribir('min.json', { productos: [ficha('p1')], categorias: [{ id: 'hogar', name: 'Hogar' }] }), '--d34', escribir('d34.json', d34()));
  assert.equal(r.status, 0, r.stdout + r.stderr); const j = JSON.parse(r.stdout); assert.equal(j.listo, true); assert.deepEqual(j.faltantes, []);
  assert.equal(j.d03_precios.con_3_o_mas_lecturas_verificadas, 1); assert.equal(j.d04_analitica.meses_con_metricas, 1); assert.equal(j.d04_portada.bloques, 1); assert.equal(j.d04_portada.bloques_con_referencias, 1); assert.equal(j.diagnostico_agente_04.ejecutado, true);
  assert.doesNotMatch(r.stdout, /Producto p1|Comercio|Ofertas/, 'no imprime títulos, comercios ni textos de la portada');
});

test('FALTANTES EXACTOS · cada ausencia se nombra por área y campo y no se rellena nada', () => {
  const sinTodo = correr('--min', escribir('min2.json', { productos: [{ id: 'p1', title: 'x', price: 3, currency: 'EUR' }], categorias: [] }), '--d34', escribir('d34b.json', { esquema: 'datos-reales-min/2', fuentes: { 'products.json': { estado: 'ok' }, 'analytics-months.json': { estado: 'ausente' }, 'home-layout.json': { estado: 'estructura_incompatible', detalle: 'estructura_de_portada_inesperada' } }, precios: [], analitica: null, portada: null }));
  assert.equal(sinTodo.status, 1); const j = JSON.parse(sinTodo.stdout); const claves = j.faltantes.map((f) => `${f.area}:${f.campo}`);
  for (const esperado of ['D06:category|category_id', 'D06:lastPriceSync', 'D03:precios', 'D04:analitica', 'D04:analytics-months.json', 'D04:home-layout.json']) assert.ok(claves.includes(esperado), `falta «${esperado}» en ${claves}`);
  const poco = JSON.parse(correr('--min', escribir('min3.json', [ficha('p1')]), '--d34', escribir('d34c.json', d34({ precios: [{ id: 'p1', history: [hist[0]], observations: obs(1) }], analitica: [{ month: '2026-10', metrics: {} }], portada: { activada: false, publicada: null, borrador: { blocks: [] } } }))).stdout).faltantes.map((f) => `${f.area}:${f.campo}`);
  for (const esperado of ['D03:history', 'D03:observations.verifiedAt', 'D04:metrics', 'D04:blocks']) assert.ok(poco.includes(esperado), `falta «${esperado}» en ${poco}`);
});

test('ENTRADAS INVÁLIDAS · esquema equivocado, JSON roto, archivo inexistente, sin argumentos o dentro del repositorio → código 2; ex-16/ex-18 incompletos se declaran', () => {
  const min = escribir('min4.json', { productos: [ficha('p1')] });
  assert.equal(correr().status, 2); assert.equal(correr('--min', path.join(tmp, 'no-existe.json')).status, 2); assert.equal(correr('--min', min, '--d34', escribir('malo.json', { esquema: 'otro/9' })).status, 2);
  fs.writeFileSync(path.join(tmp, 'roto.json'), '{no'); assert.equal(correr('--min', path.join(tmp, 'roto.json')).status, 2); assert.equal(correr('--min', escribir('sinlista.json', { a: 1 })).status, 2);
  const dentro = correr('--min', path.join(RAIZ, 'package.json')); assert.equal(dentro.status, 2); assert.match(dentro.stderr, /FUERA/);
  const medio = correr('--min', min, '--ex16', escribir('ex16.json', { esquema: 'informe-calidad/1' })); assert.equal(medio.status, 1); assert.ok(JSON.parse(medio.stdout).faltantes.some((f) => f.campo === 'ex-16/ex-18'));
  const incompleto = correr('--min', min, '--ex16', escribir('e16.json', { esquema: 'informe-calidad/1', agente: 'calidad-catalogo' }), '--ex18', escribir('e18.json', { esquema: 'informe-calidad/1', agente: 'calidad-catalogo' }));
  assert.equal(incompleto.status, 1); assert.equal(JSON.parse(incompleto.stdout).comparacion_ex16_ex18.ejecutada, false, 'un informe resumido (sin incidencias) se rechaza y se dice');
});

test('SOLO LECTURA Y LIMPIEZA · el analizador no escribe junto a los datos ni deja residuos en la carpeta temporal', () => {
  const antes = fs.readdirSync(tmp).sort(); const min = escribir('min5.json', { productos: [ficha('p1')] }); const h = fs.readFileSync(min, 'utf8');
  correr('--min', min); assert.equal(fs.readFileSync(min, 'utf8'), h); assert.deepEqual(fs.readdirSync(tmp).sort(), [...antes, 'min5.json'].sort());
  const src = fs.readFileSync(path.join(RAIZ, 'scripts', 'analizar-datos-reales.mjs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); assert.doesNotMatch(src, /fetch\s*\(|node:https?|node:net/); assert.doesNotMatch(src, /writeFileSync\((?!path\.join\(tmpDiag)/);
  fs.rmSync(tmp, { recursive: true, force: true });
});
