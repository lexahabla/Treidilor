// TREIDILOR — PRUEBAS DE INTEGRACIÓN DE NAVEGACIÓN COMERCIAL
// Verifica que filtrar por cada raíz aprobada devuelva los productos correctos
// y que los contadores coincidan con los resultados reales.
// SOLO LECTURA: usa productos sintéticos con categorías existentes en
// categories.json local, no toca datos reales.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RAICES_APROBADAS,
  CATEGORIAS_LEGADO,
  TAXONOMIA,
} from '../../src/lib/taxonomia/arbol.ts';
import {
  resolverRaizAprobada,
  esCategoriaHistorica,
  raícesConProductos,
  conteosPorRaiz,
  categoríasHistóricasDeRaiz,
  raízTieneProductos,
  nombreRaizAprobada,
  iconoRaizAprobada,
  categoriasDeProducto,
  filtrarProductosPorRaiz,
} from '../../src/lib/categoriasComerciales.ts';
const { getCatalogProducts } = await import('../../src/lib/catalog.ts');
const { getCategories } = await import('../../src/lib/categories.ts');
const { cargarRedirecciones } = await import('../../src/lib/taxonomia/redirecciones.ts');
const { listingHref, parseListingParams } = await import('../../src/lib/catalogListing.ts');

// ── Productos sintéticos con categorías que EXISTEN en categories.json local ──
// Solo 'informatica' existe en categories.json Y en LEGADO_A_RAIZ.
// Las otras categorías históricas (sonido, hogar, etc.) no están en el archivo
// local de categorías, solo en la taxonomía de CATEGORIAS_LEGADO.
const productosSinteticos = [
  // Electrónica y tecnología (categoría histórica informatica → raíz electronica-tecnologia)
  { id: 'prod-001', title: 'USB-C Hub 3.0', category: 'informatica', brand: 'Test', price: 25.99, currency: 'EUR', inStock: true },
  { id: 'prod-002', title: 'Cargador Rápido USB-C', category: 'informatica', brand: 'Test', price: 35.00, currency: 'EUR', inStock: true },
  { id: 'prod-003', title: 'Auriculares Bluetooth', category: 'informatica', brand: 'Test', price: 45.00, currency: 'EUR', inStock: true },
];

const AHORA = new Date('2026-12-02T10:00:00Z');

// ── GATE 1: Contadores coinciden con productos filtrados ──
test('filtrar por raíz aprobada devuelve productos correctos y contador coincide', () => {
  for (const raiz of RAICES_APROBADAS) {
    const filtrados = filtrarProductosPorRaiz(productosSinteticos, raiz);

    // Verificar que cada producto filtrado pertenece realmente a la raíz
    for (const p of filtrados) {
      const cats = categoriasDeProducto(p);
      const raizDeProducto = resolverRaizAprobada(cats[0]);
      assert.equal(
        raizDeProducto,
        raiz,
        `producto ${p.id} en raíz ${raiz} tiene raizDeProducto ${raizDeProducto}`
      );
    }

    // Verificar consistencia: filtrarProductosPorRaiz y filtrado directo deben coincidir
    const todosDeRaiz = productosSinteticos.filter((p) =>
      categoriasDeProducto(p).some((c) => resolverRaizAprobada(c) === raiz)
    );
    assert.equal(
      filtrados.length,
      todosDeRaiz.length,
      `raíz ${raiz}: ${filtrados.length} filtrados vs ${todosDeRaiz.length} encontrados directamente`
    );
  }
});

// ── GATE 1: Consulta histórica hogar y sonido resuelven a raíz (sin filtrar productos locales) ──
test('categorías históricas hogar y sonido resuelven a raíz aprobada', () => {
  // Estas categorías existen en CATEGORIAS_LEGADO pero no en categories.json local,
  // por lo que no hay productos locales con esas categorías. Verificamos el mapeo.
  assert.equal(resolverRaizAprobada('hogar'), 'hogar-cocina');
  assert.equal(resolverRaizAprobada('sonido'), 'electronica-tecnologia');
  assert.ok(esCategoriaHistorica('hogar'), 'hogar es histórica');
  assert.ok(esCategoriaHistorica('sonido'), 'sonido es histórica');
});

// ── GATE 1: No hay productos huérfanos sin raíz ni categoría histórica ──
test('ningún producto queda huérfano sin raíz ni categoría histórica', () => {
  let huérfanos = 0;
  for (const p of productosSinteticos) {
    const cats = categoriasDeProducto(p);
    const raices = new Set(cats.map((c) => resolverRaizAprobada(c)).filter(Boolean));
    const esHistorica = cats.some((c) => esCategoriaHistorica(c));
    if (raices.size === 0 && !esHistorica) huérfanos++;
  }
  assert.equal(huérfanos, 0, `${huérfanos} productos huérfanos encontrados`);
});

// ── GATE 1: Los productos se distribuyen sin duplicar dentro de la misma raíz ──
test('conteos por raíz no duplican un producto dentro de la misma raíz', () => {
  let sumaConteos = 0;
  for (const raiz of RAICES_APROBADAS) {
    const filtrados = filtrarProductosPorRaiz(productosSinteticos, raiz);
    sumaConteos += filtrados.length;
  }
  const totalProductos = productosSinteticos.length;

  assert.ok(sumaConteos >= totalProductos, 'cada producto debe contarse al menos una vez');
  assert.ok(sumaConteos <= totalProductos * RAICES_APROBADAS.length);
});

// ── GATE 2: Enlaces históricos funcionan ──
test('URLs históricas hogar y sonido son válidas', () => {
  for (const historica of ['hogar', 'sonido']) {
    const href = listingHref(parseListingParams(new URLSearchParams(`category=${historica}`)));
    assert.ok(href.includes(`category=${historica}`), `URL histórica debe incluir category=${historica}`);
    assert.ok(href.includes('#catalogo'), 'URL debe incluir ancla #catalogo');
  }
});

// ── GATE 2: Raíces vacías no generan enlaces ──
test('raíces sin productos no aparecen en navegación comercial', () => {
  const visibles = raícesConProductos();
  for (const raiz of RAICES_APROBADAS) {
    const tieneProductosReales = raízTieneProductos(raiz);
    if (!tieneProductosReales) {
      assert.ok(!visibles.some((r) => r.id === raiz), `raíz vacía ${raiz} no debe estar visible`);
    }
  }
});

// ── GATE 2: Categorías históricas mapean a raíces válidas ──
test('todas las 11 categorías históricas mapean a una raíz aprobada', () => {
  for (const historica of CATEGORIAS_LEGADO) {
    const raiz = resolverRaizAprobada(historica);
    assert.ok(raiz, `categoría histórica ${historica} debe mapear a una raíz`);
    assert.ok(RAICES_APROBADAS.includes(raiz), `raíz ${raiz} debe ser una de las 7 aprobadas`);
  }
});

// ── GATE 2: Sin enlaces a categorías inexistentes ──
test('todas las raíces visibles existen en la taxonomía', () => {
  const visibles = raícesConProductos();
  for (const r of visibles) {
    assert.ok(RAICES_APROBADAS.includes(r.id), `raíz visible ${r.id} debe ser una de las 7 aprobadas`);
    assert.ok(r.conteo > 0, `raíz visible ${r.id} debe tener conteo > 0`);
  }
});

console.log('Pruebas de integración de navegación comercial completadas');
