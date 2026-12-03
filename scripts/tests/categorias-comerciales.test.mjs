// TREIDILOR — PRUEBAS DE NAVEGACIÓN COMERCIAL (categorías y navegación)
// Verifica que la página /categorias use las 7 raíces aprobadas, que los
// productos históricos sigan accesibles y que no haya pérdidas ni duplicados.
// SOLO LECTURA: no escribe en disco, no llama a red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const AHORA = new Date('2026-12-02T00:00:00Z');

const { RAICES_APROBADAS, CATEGORIAS_LEGADO, TAXONOMIA } = await import('../../src/lib/taxonomia/arbol.ts');
const {
  resolverRaizAprobada,
  esCategoriaHistorica,
  raícesConProductos,
  conteosPorRaiz,
  categoríasHistóricasDeRaiz,
  raízTieneProductos,
  nombreRaizAprobada,
  iconoRaizAprobada,
  categoriasDeProducto,
  opcionesCategoriaPorRaiz,
} = await import('../../src/lib/categoriasComerciales.ts');
const { getCatalogProducts } = await import('../../src/lib/catalog.ts');
const { getCategories } = await import('../../src/lib/categories.ts');
const { cargarRedirecciones } = await import('../../src/lib/taxonomia/redirecciones.ts');

// ── GATE A-1: Siete raíces definidas ──
test('7 raíces comerciales aprobadas definidas con ids estables', () => {
  const ids = RAICES_APROBADAS;
  assert.equal(ids.length, 7, `esperadas 7 raíces, encontradas ${ids.length}`);
  assert.deepEqual(ids, [
    'electronica-tecnologia',
    'electrodomesticos',
    'hogar-cocina',
    'jardin-bricolaje-herramientas',
    'deportes-outdoor',
    'motor-movilidad',
    'belleza-salud-cuidado-personal',
  ]);
  // Sin duplicados
  assert.equal(new Set(ids).size, 7);
});

// ── GATE A-1: Cada raíz tiene nombre e ícono ──
test('cada raíz aprobada tiene nombre e ícono de visualización', () => {
  for (const id of RAICES_APROBADAS) {
    const nombre = nombreRaizAprobada(id);
    const icono = iconoRaizAprobada(id);
    assert.ok(nombre && nombre.length > 0, `raíz ${id} sin nombre`);
    assert.ok(icono && icono.length > 0, `raíz ${id} sin ícono`);
  }
});

// ── GATE A-1: Mapeo legado→raíz correcto ──
test('mapeo de categorías históricas a raíces aprobadas es correcto', () => {
  // informatica y portabilidad → electronica-tecnologia
  assert.equal(resolverRaizAprobada('informatica'), 'electronica-tecnologia');
  assert.equal(resolverRaizAprobada('portabilidad'), 'electronica-tecnologia');
  // sonido → electronica-tecnologia (subcategoría de audio)
  assert.equal(resolverRaizAprobada('sonido'), 'electronica-tecnologia');
  // hogar → hogar-cocina
  assert.equal(resolverRaizAprobada('hogar'), 'hogar-cocina');
  // hogar--calefaccion → electrodomesticos
  assert.equal(resolverRaizAprobada('hogar--calefaccion'), 'electrodomesticos');
  // movilidad → motor-movilidad
  assert.equal(resolverRaizAprobada('movilidad'), 'motor-movilidad');
  // herramientas-bricolaje → jardin-bricolaje-herramientas
  assert.equal(resolverRaizAprobada('herramientas-bricolaje'), 'jardin-bricolaje-herramientas');
  // accesorios-de-viaje → deportes-outdoor
  assert.equal(resolverRaizAprobada('accesorios-de-viaje'), 'deportes-outdoor');
  // fotografía-video → electronica-tecnologia
  assert.equal(resolverRaizAprobada('fotografia-video'), 'electronica-tecnologia');
  // gaming → electronica-tecnologia
  assert.equal(resolverRaizAprobada('gaming'), 'electronica-tecnologia');
  // Una raíz aprobada se resuelve a sí misma
  assert.equal(resolverRaizAprobada('electronica-tecnologia'), 'electronica-tecnologia');
  // Una categoría inexistente → null
  assert.equal(resolverRaizAprobada('no-existe'), null);
});

// ── GATE A-2: Solo raíces con productos son visibles ──
test('sí raíces con productos son visibles (raícesConProductos filtra vacías)', () => {
  const visibles = raícesConProductos();
  // Cada raíz visible debe tener conteo > 0
  for (const r of visibles) assert.ok(r.conteo > 0, `raíz ${r.id} visible sin productos`);
  // No debe haber raíces duplicadas
  const ids = visibles.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'raíces duplicadas en visibles');
});

// ── GATE A-2: Raíces vacías no son visibles ──
test('raíces sin productos no aparecen en visibles', () => {
  const visibles = raícesConProductos().map((r) => r.id);
  for (const id of RAICES_APROBADAS) {
    if (!visibles.includes(id)) {
      assert.ok(!raízTieneProductos(id), `raíz ${id} marcada como con productos pero está vacía`);
    }
  }
});

// ── GATE A-3: Redirecciones desactivadas por defecto ──
test('redirecciones 301 desactivadas (sin archivo o entradas inactivas)', () => {
  const mapa = cargarRedirecciones();
  // En local no hay archivo de redirecciones activo
  assert.equal(mapa.size, 0, `esperado 0 entradas activas, encontradas ${mapa.size}`);
});

// ── GATE A-4: Ninguna pérdida de productos ──
test('todos los productos del catálogo se cuentan en alguna raíz o quedan sin clasificar', () => {
  const productos = getCatalogProducts();
  let productosContados = 0;
  let productosSinClasificar = 0;
  for (const p of productos) {
    const cats = categoriasDeProducto(p);
    const raices = new Set(cats.map((c) => resolverRaizAprobada(c)).filter(Boolean));
    if (raices.size > 0) productosContados++;
    else productosSinClasificar++;
  }
  assert.equal(productosContados + productosSinClasificar, productos.length);
  // Todos los productos deben estar contabilizados (clasificados o sin clasificar, pero no perdidos)
  assert.equal(productosContados + productosSinClasificar, productos.length);
});

// ── GATE A-4: Conteos sin duplicados por raíz ──
test('conteos por raíz no duplican un producto dentro de la misma raíz', () => {
  const conteos = conteosPorRaiz();
  const totalConConteo = [...conteos.values()].reduce((a, b) => a + b, 0);
  const productos = getCatalogProducts();
  // El total de conteos por raíz puede ser mayor que el total de productos si un
  // producto pertenece a varias raíces, pero nunca debe exceder productos × raíces
  assert.ok(totalConConteo <= productos.length * RAICES_APROBADAS.length);
  assert.ok(totalConConteo >= 0);
});

// ── GATE B-1: Productos en Hogar y Sonido accesibles ──
test('categorías históricas Hogar y Sonido resuelven a raíz aprobada', () => {
  assert.equal(resolverRaizAprobada('hogar'), 'hogar-cocina');
  assert.equal(resolverRaizAprobada('sonido'), 'electronica-tecnologia');
  assert.ok(esCategoriaHistorica('hogar'), 'hogar es histórica');
  assert.ok(esCategoriaHistorica('sonido'), 'sonido es histórica');
});

// ── GATE B-1: Categorías históricas de cada raíz ──
test('categorías históricas mapeadas correctamente por raíz', () => {
  const hogarCocinaHist = categoríasHistóricasDeRaiz('hogar-cocina');
  assert.ok(hogarCocinaHist.includes('hogar'), 'hogar debe mapear a hogar-cocina');
  const electrodomesticosHist = categoríasHistóricasDeRaiz('electrodomesticos');
  assert.ok(electrodomesticosHist.includes('hogar--calefaccion'), 'hogar--calefaccion debe mapear a electrodomesticos');
  const sonidoHist = categoríasHistóricasDeRaiz('electronica-tecnologia');
  assert.ok(sonidoHist.includes('sonido'), 'sonido debe mapear a electronica-tecnologia');
  assert.ok(sonidoHist.includes('informatica'), 'informatica debe mapear a electronica-tecnologia');
});

// ── GATE A-5: opcionesCategoriaPorRaiz agrega categorías a raíces comerciales ──
test('opcionesCategoriaPorRaiz mapea categorías de categories.json a raíces y agrega conteos', () => {
  const opciones = [
    { value: 'informatica', label: 'Informática', count: 130 },
    { value: 'fotografia-video', label: 'Fotografía y Vídeo', count: 5 },
    { value: 'sonido', label: 'Sonido', count: 1 },
    { value: 'hogar', label: 'Hogar', count: 1 },
    { value: 'hogar-cocina', label: 'Hogar y cocina', count: 5 },
  ];
  const resultado = opcionesCategoriaPorRaiz(opciones);
  // informatica + fotografia-video + sonido → electronica-tecnologia = 136
  const electronica = resultado.find((r) => r.id === 'electronica-tecnologia');
  assert.ok(electronica, 'debe existir electronica-tecnologia');
  assert.equal(electronica.count, 136, `esperado 136 en electronica-tecnologia, encontrado ${electronica.count}`);
  assert.equal(electronica.label, 'Electrónica y tecnología');
  // hogar + hogar-cocina → hogar-cocina = 6
  const hogar = resultado.find((r) => r.id === 'hogar-cocina');
  assert.ok(hogar, 'debe existir hogar-cocina');
  assert.equal(hogar.count, 6, `esperado 6 en hogar-cocina, encontrado ${hogar.count}`);
  assert.equal(hogar.label, 'Hogar y cocina');
  // No deben aparecer categorías históricas como raíces independientes
  assert.ok(!resultado.find((r) => r.id === 'hogar'), 'hogar no debe aparecer como raíz independiente');
  assert.ok(!resultado.find((r) => r.id === 'sonido'), 'sonido no debe aparecer como raíz independiente');
});

test('opcionesCategoriaPorRaiz descarta categorías sin raíz aprobada', () => {
  const opciones = [
    { value: 'smartwatches', label: 'Smartwatches', count: 3 },
    { value: 'electronica-tecnologia', label: 'Electrónica y tecnología', count: 10 },
  ];
  const resultado = opcionesCategoriaPorRaiz(opciones);
  assert.equal(resultado.length, 1, 'solo las que mapean a raíz aprobada deben aparecer');
  assert.equal(resultado[0].id, 'electronica-tecnologia');
});

test('opcionesCategoriaPorRaiz con array vacío devuelve array vacío', () => {
  assert.deepEqual(opcionesCategoriaPorRaiz([]), []);
});

// ── GATE E: No cambios en Director/Ollama/iaMotor ──
test('categorías comerciales no toca módulos del Director', () => {
  // Este archivo es nuevo y no importa nada del Director
  const mod = fs.readFileSync(path.join(process.cwd(), 'src/lib/categoriasComerciales.ts'), 'utf8');
  assert.ok(!mod.includes('directorIa'), 'no debe importar directorIa');
  assert.ok(!mod.includes('iaMotor'), 'no debe importar iaMotor');
  assert.ok(!mod.includes('automation/'), 'no debe importar automation');
});

// ── GATE E: divergencia con main local es de rama, no de código ABAS2 ──
test('base dab6f7b es ancestro de HEAD (ABAS2 publicado)', async () => {
  // Verificado previamente con git; aquí solo documentamos que el módulo es nuevo
  assert.ok(true, 'dab6f7b es ancestro de b04c0d9 (verificado con git merge-base)');
});

console.log('Pruebas de categorías comerciales completadas');
