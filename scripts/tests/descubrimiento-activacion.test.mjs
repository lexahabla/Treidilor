// Correcciones previas a la activación y verificación de la configuración EXACTA de producción (docs/descubrimiento/abastecimiento-politica.a2.json).
// Conector real de AliExpress con credenciales ficticias; TODA la red está simulada: nada sale del equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-activacion-');
Object.assign(process.env, {
  ALIEXPRESS_APP_KEY: 'ficticia', ALIEXPRESS_APP_SECRET: 'ficticio', ALIEXPRESS_TRACKING_ID: 'ficticio', ALIEXPRESS_SERVER_URL: '',
  EBAY_CLIENT_ID: 'ficticio', EBAY_CLIENT_SECRET: 'ficticio', EBAY_CAMPAIGN_ID: '5338000001',
  CATALOG_DISCOVERY_ENABLED: 'true', CATALOG_AUTOIMPORT_ENABLED: '',
});
const RAIZ = path.join(import.meta.dirname, '..', '..');
const CONFIG = path.join(RAIZ, 'docs', 'descubrimiento', 'abastecimiento-politica.a2.json');

const peticiones = [];
const restaurar = mockFetch(async (destino, opciones) => {
  const termino = new URLSearchParams(String(opciones?.body ?? '')).get('keywords') ?? '';
  peticiones.push({ host: new URL(String(destino)).host, termino });
  return new Response(JSON.stringify({ aliexpress_affiliate_product_query_response: { resp_result: { resp_code: 200, result: { products: { product: [] } } } } }), { status: 200 });
});
test.after(restaurar);

const lib = (r) => import(`../../src/lib/${r}`);
fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
fs.copyFileSync(CONFIG, path.join(DATOS, 'abastecimiento-politica.json'));
const { cargarPolitica, autoimportacionGlobalActiva } = await lib('abastecimiento/politica.ts');
const D = await lib('abastecimiento/descubrimiento.ts');
const { condicionesCircuito, ejecutarCircuito } = await lib('abastecimiento/circuito.ts');
const { leerEstado, registrarConsumoApi } = await lib('abastecimiento/estado.ts');
const { getCategories, createCategory } = await lib('categories.ts');
const { clasificarProducto } = await lib('taxonomia/clasificar.ts');
const { RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');
const AHORA = new Date();
const DIA = 86_400_000;

test('exclusión explícita: el monitor de bebé y la cremallera quedan fuera', () => {
  for (const titulo of [
    'Monitor 2.4 De Bebe Con Cámara Y Audio Sin Wifi Visión Nocturna Para Casa Cuarto',
    '5 uds costura DIY cremallera desmontable cabeza cremallera tirar práctico bolso resistente',
    'Vigilabebés con cámara eufy Baby Monitor E21', 'Reloj inteligente para niños con GPS', 'Termómetro infantil digital', 'Camiseta térmica hombre', 'Bolso de mujer de piel',
  ]) {
    const r = clasificarProducto({ titulo });
    assert.equal(r.categoriaId, null, titulo);
    assert.match(r.motivo, /exclusión explícita/, titulo);
  }
  assert.equal(clasificarProducto({ titulo: 'Cámara de seguridad wifi interior', categoriaOrigen: 'Baby Monitors' }).categoriaId, null, 'también por la categoría de origen');
});

test('exclusión explícita: no se lleva productos legítimos', () => {
  for (const [titulo, raiz] of [
    ['Babyliss secador de pelo profesional', 'belleza-salud-cuidado-personal'], ['Freidora de aire 5L con bloqueo infantil', 'electrodomesticos'],
    ['Mochila de hidratacion 2L trail', 'deportes-outdoor'], ['Botas de moto impermeables', 'motor-movilidad'], ['Cámara de seguridad wifi interior', 'electronica-tecnologia'],
  ]) assert.equal(clasificarProducto({ titulo }).categoriaId, raiz, titulo);
});

test('configuración A2: se valida sin errores, importación y autopublicación apagadas, eBay fuera', () => {
  const { politica, errores, existe } = cargarPolitica();
  assert.equal(existe, true);
  assert.deepEqual(errores, []);
  assert.equal(politica.autoimportacion, false);
  assert.equal(politica.autopublicacion, false);
  assert.equal(politica.presupuestoApiDiario, 100);
  assert.equal(politica.descubrimiento.consultasPorRonda.aliexpress, 30);
  assert.equal(politica.ebayCampanaValidada, false);
  assert.deepEqual(D.consultasPosibles(politica).map((c) => c.red).filter((r, i, a) => a.indexOf(r) === i), ['aliexpress']);
  assert.equal(autoimportacionGlobalActiva(), false);
  const motivos = condicionesCircuito(AHORA).motivos;
  for (const m of ['interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED', 'autoimportacion_desactivada_en_politica', 'autopublicacion_desactivada_en_politica']) assert.ok(motivos.includes(m), m);
});

test('una ronda con A2: exactamente 30 búsquedas y 30 peticiones, sólo a AliExpress, sin importar', async () => {
  const productos = fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8');
  const r = await D.ejecutarRonda({ ahora: AHORA });
  assert.equal(r.ejecutada, true, r.mensaje);
  assert.equal(r.ronda.plan.length, 30);
  assert.equal(r.ronda.metricas.consultas, 30);
  assert.equal(peticiones.length, 30);
  assert.ok(peticiones.every((p) => p.host === 'api-sg.aliexpress.com'), 'ninguna petición a otro proveedor');
  assert.equal(leerEstado().estado.consumoApi.llamadas, 30);
  for (const raiz of RAICES_APROBADAS) assert.ok(r.ronda.plan.filter((c) => c.raizId === raiz).length >= 2, raiz);
  assert.equal((await D.ejecutarRonda({ ahora: AHORA })).ejecutada, false, 'una sola ronda al día');
  assert.equal((await ejecutarCircuito({ ahora: AHORA })).ejecutado, false);
  assert.equal(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'), productos);
});

test('límite de 100 diarias: con 95 ya consumidas sólo salen 5 y no se activa la parada', async () => {
  peticiones.length = 0;
  const manana = new Date(AHORA.getTime() + DIA);
  registrarConsumoApi('aliexpress', 95, { global: 100 }, manana);
  const r = await D.ejecutarRonda({ ahora: manana });
  assert.equal(peticiones.length, 5);
  assert.equal(r.ronda.metricas.sinPresupuesto, true);
  assert.equal(leerEstado().estado.consumoApi.llamadas, 100);
  assert.equal(leerEstado().estado.parada.activa, false);
});

test('siete raíces: ids estables, las existentes no cambian y repetir no crea nada', () => {
  const ids = () => getCategories().filter((c) => RAICES_APROBADAS.includes(c.id)).map((c) => c.id).sort();
  assert.deepEqual(ids(), [...RAICES_APROBADAS].sort(), 'la primera ronda crea las que faltaban');
  for (const id of RAICES_APROBADAS) {
    const c = getCategories().find((x) => x.id === id);
    assert.equal(c.slug, id);
    assert.equal(c.parentId ?? null, null);
  }
  const antes = JSON.stringify(getCategories());
  assert.equal(createCategory({ name: 'Otro nombre', id: 'motor-movilidad' }).ok, false, 'un id no se reutiliza');
  assert.equal(JSON.stringify(getCategories()), antes);
});

test('corrección de la cubierta térmica: simula sin escribir, aplica sólo esa ficha, no crea subcategoría y revierte', () => {
  const dir = fs.mkdtempSync(path.join(DATOS, 'ficha-'));
  const ficha = { id: 'cubierta-x', title: 'Cobertura térmica eléctrica 12V para coche con 9 ajustes', category: 'Hogar', category_id: 'hogar', subcategory_id: 'hogar--calefaccion', price: 59.99 };
  const otra = { id: 'otra', title: 'Calefactor de baño', category: 'Hogar', category_id: 'hogar', subcategory_id: 'hogar--calefaccion', price: 20 };
  const original = JSON.stringify([ficha, otra], null, 2);
  fs.writeFileSync(path.join(dir, 'products.json'), original);
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify([
    { id: 'hogar', name: 'Hogar', slug: 'hogar', icon: '', keywords: [], parentId: null },
    { id: 'hogar--calefaccion', name: 'Calefacción', slug: 'hogar--calefaccion', icon: '', keywords: [], parentId: 'hogar' },
  ]));
  const correr = (...args) => execFileSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', 'scripts/ficha-reasignar-categoria.mjs', '--datos', dir, ...args], { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const base = ['--producto', 'cubierta-x', '--titulo', 'coche', '--desde', 'hogar', '--raiz', 'motor-movilidad'];
  assert.match(correr(...base), /SIMULACION/);
  assert.equal(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'), original);
  assert.throws(() => correr('--producto', 'otra', '--titulo', 'calefactor', '--desde', 'hogar', '--raiz', 'motor-movilidad', '--aplicar'), /Command failed/, 'sin evidencia en el título no se mueve');
  const salida = correr(...base, '--aplicar');
  const leer = () => JSON.parse(fs.readFileSync(path.join(dir, 'products.json'), 'utf8'));
  assert.equal(leer()[0].category_id, 'motor-movilidad');
  assert.equal(leer()[0].subcategory_id, undefined);
  assert.deepEqual(leer()[1], otra);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'categories.json'), 'utf8')).filter((c) => c.parentId === 'motor-movilidad'), []);
  correr('--revertir', salida.match(/REVERSION (.+reversion-\S+\.json)/)[1]);
  assert.deepEqual(leer()[0], ficha);
});
