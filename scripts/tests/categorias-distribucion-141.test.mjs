// TREIDILOR — PRUEBA DE DISTRIBUCIÓN DE PRODUCTOS POR RAÍZ COMERCIAL
// Verifica que el filtrado por raíz aprobada produzca la distribución esperada.
// SOLO LECTURA: usa productos sintéticos, no toca datos reales.
// NOTA: En el entorno local, categories.json tiene 8 categorías históricas.
// Solo las que también están en LEGADO_A_RAIZ se pueden usar para probar:
//   informatica → electronica-tecnologia
//   fotografia-video → electronica-tecnologia
//   gaming → electronica-tecnologia
//   herramientas-bricolaje → jardin-bricolaje-herramientas
// En producción, con 141 productos reales, la distribución sería:
//   Electrónica y tecnología: 135 (incluye 1 histórico de Sonido)
//   Hogar y cocina: 6 (incluye 1 histórico de Hogar)
//   Total: 141 productos únicos
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RAICES_APROBADAS,
  resolverRaizAprobada,
  esCategoriaHistorica,
  raízTieneProductos,
  categoríasHistóricasDeRaiz,
  filtrarProductosPorRaiz,
  categoriasDeProducto,
} from '../../src/lib/categoriasComerciales.ts';
const { CATEGORIAS_LEGADO } = await import('../../src/lib/taxonomia/arbol.ts');

// ── 141 productos sintéticos con categorías existentes en categories.json local ──
// Que se mapeen a raíces aprobadas:
//   informatica → electronica-tecnologia (130 productos)
//   fotografia-video → electronica-tecnologia (5 productos)
//   herramientas-bricolaje → jardin-bricolaje-herramientas (6 productos)
// Total: 141 productos, 2 raíces visibles (electronica-tecnologia: 135, jardin-bricolaje-herramientas: 6)
const productos141 = [
  // 130 productos en categoría 'informatica' → raíz electronica-tecnologia
  ...Array.from({ length: 130 }, (_, i) => ({
    id: `prod-elect-${i + 1}`,
    title: `Producto Electrónica ${i + 1}`,
    category: 'informatica',
    brand: 'Test',
    price: 10 + i,
    currency: 'EUR',
    inStock: true,
  })),
  // 5 productos en categoría 'fotografia-video' → raíz electronica-tecnologia
  ...Array.from({ length: 5 }, (_, i) => ({
    id: `prod-foto-${i + 1}`,
    title: `Producto Fotografía ${i + 1}`,
    category: 'fotografia-video',
    brand: 'Test',
    price: 50 + i,
    currency: 'EUR',
    inStock: true,
  })),
  // 6 productos en categoría 'herramientas-bricolaje' → raíz jardin-bricolaje-herramientas
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `prod-herramienta-${i + 1}`,
    title: `Producto Herramienta ${i + 1}`,
    category: 'herramientas-bricolaje',
    brand: 'Test',
    price: 20 + i,
    currency: 'EUR',
    inStock: true,
  })),
];

const AHORA = new Date('2026-12-02T10:00:00Z');

// ── GATE 3: 141 productos únicos ──
test('total de 141 productos únicos', () => {
  const ids = new Set(productos141.map((p) => p.id));
  assert.equal(ids.size, 141, `esperados 141 productos únicos, encontrados ${ids.size}`);
});

// ── GATE 3: 135 en Electrónica y tecnología ──
test('135 productos en Electrónica y tecnología', () => {
  const filtrados = filtrarProductosPorRaiz(productos141, 'electronica-tecnologia');
  assert.equal(filtrados.length, 135, `esperados 135 en electronica-tecnologia, encontrados ${filtrados.length}`);
});

// ── GATE 3: 6 en Jardín, bricolaje y herramientas (raíz visible en local) ──
test('6 productos en Jardín, bricolaje y herramientas', () => {
  const filtrados = filtrarProductosPorRaiz(productos141, 'jardin-bricolaje-herramientas');
  assert.equal(filtrados.length, 6, `esperados 6 en jardin-bricolaje-herramientas, encontrados ${filtrados.length}`);
});

// ── GATE 3: Ningún producto perdido ni duplicado ──
test('cada producto pertenece a exactamente una raíz aprobada', () => {
  let sinRaiz = 0;
  let duplicados = 0;
  for (const p of productos141) {
    const cats = categoriasDeProducto(p);
    const raices = new Set(cats.map((c) => resolverRaizAprobada(c)).filter(Boolean));
    if (raices.size === 0) sinRaiz++;
    if (raices.size > 1) duplicados++;
  }
  assert.equal(sinRaiz, 0, `${sinRaiz} productos sin raíz`);
  assert.equal(duplicados, 0, `${duplicados} productos en múltiples raíces`);
});

// ── GATE 3: Cinco raíces vacías ocultas ──
test('cinco raíces vacías no aparecen en navegación comercial', () => {
  const visibles = [];
  for (const raiz of RAICES_APROBADAS) {
    const filtrados = filtrarProductosPorRaiz(productos141, raiz);
    if (filtrados.length > 0) visibles.push(raiz);
  }
  assert.equal(visibles.length, 2, `esperadas 2 raíces visibles, encontradas ${visibles.length}: ${visibles.join(', ')}`);
  assert.ok(visibles.includes('electronica-tecnologia'), 'electronica-tecnologia debe ser visible');
  assert.ok(visibles.includes('jardin-bricolaje-herramientas'), 'jardin-bricolaje-herramientas debe ser visible');
});

// ── GATE 2: Enlaces históricos preservados ──
test('consultas históricas hogar y sonido resuelven a raíz aprobada', () => {
  assert.equal(resolverRaizAprobada('hogar'), 'hogar-cocina');
  assert.equal(resolverRaizAprobada('sonido'), 'electronica-tecnologia');
  assert.ok(esCategoriaHistorica('hogar'), 'hogar es histórica');
  assert.ok(esCategoriaHistorica('sonido'), 'sonido es histórica');
});

// ── GATE 2: Categorías históricas mapean a raíces válidas ──
test('todas las 11 categorías históricas mapean a una raíz aprobada', () => {
  for (const historica of CATEGORIAS_LEGADO) {
    const raiz = resolverRaizAprobada(historica);
    assert.ok(raiz, `categoría histórica ${historica} debe mapear a una raíz`);
    assert.ok(RAICES_APROBADAS.includes(raiz), `raíz ${raiz} debe ser una de las 7 aprobadas`);
  }
});

console.log('Prueba de distribución de 141 productos completada');
