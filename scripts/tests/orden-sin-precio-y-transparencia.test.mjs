// La ordenación sigue siendo útil cuando un proveedor (o todos) deja de tener precio público, y la web dice qué pesa en cada orden.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setupIsolatedData } from './_helpers.mjs';
setupIsolatedData('treidilor-orden-');
const { ALLOWED_CATALOG_SORTS, sortCatalogProducts } = await import('../../src/lib/catalogSort.ts');
const { notaDeOrden, COMISION_SIN_CARGO } = await import('../../src/lib/transparencia.ts');
const { computeConversionScore } = await import('../../src/lib/curation.ts');
const REDES = ['Awin', 'eBay', 'AliExpress', 'CJ', 'Temu'];
const base = Array.from({ length: 60 }, (_, i) => ({ id: `p${String(i).padStart(2, '0')}`, title: `Producto ${i}`, network: REDES[i % 5], merchant: REDES[i % 5], category: `c${i % 4}`, category_id: `c${i % 4}`, price: 5 + ((i * 37) % 200), originalPrice: 300, rating: 3 + (i % 20) / 10, reviewsCount: (i * 53) % 900, conversion_score: (i * 29) % 101, ia_status: 'completed', link_status: 'active' }));
const ocultar = (p) => ({ ...p, price: 0, precioOculto: true, originalPrice: undefined, rating: undefined, reviewsCount: undefined, conversion_score: undefined });
const ids = (l) => l.map((p) => p.id);

for (const red of [...REDES, 'todos']) test(`sin precios públicos: ${red}`, () => {
  const es = (p) => red === 'todos' || p.network === red, lista = base.map((p) => (es(p) ? ocultar(p) : p)), n = lista.filter((p) => p.precioOculto).length;
  for (const orden of ALLOWED_CATALOG_SORTS) {
    const r = sortCatalogProducts(lista, orden); assert.deepEqual(ids(r).sort(), ids(lista).sort(), `${orden}: ni pierde ni repite`); assert.deepEqual(ids(sortCatalogProducts(lista, orden)), ids(r), `${orden}: estable`);
    // El importe guardado no puede influir: se cambia y el orden no se mueve.
    assert.deepEqual(ids(sortCatalogProducts(lista.map((p, i) => (p.precioOculto ? { ...p, price: 1000 - i } : p)), orden)), ids(r), `${orden}: no usa importes ocultos`);
    if (red === 'todos') continue;
    if (/precio/.test(orden)) { assert.ok(r.slice(-n).every((p) => p.precioOculto), `${orden}: al final`); const v = r.slice(0, -n).map((p) => p.price); assert.deepEqual(v, [...v].sort((a, b) => (orden === 'precio_asc' ? a - b : b - a))); }
    if (orden === 'score') { const primera = r.slice(0, 20).filter((p) => p.precioOculto).length; assert.ok(primera >= 2 && primera <= 7, `${primera} de 20 en la primera página`); }
  }
});

test('una ficha sin importe no encabeza «precio de menor a mayor» como si costara 0 €', () => { const r = sortCatalogProducts([{ id: 'a', price: 0 }, { id: 'b', price: 9 }, { id: 'c' }], 'precio_asc'); assert.equal(r[0].id, 'b'); });

test('el texto dice lo que hace la fórmula: la comisión sube la puntuación y no toca los órdenes por precio o valoración', () => {
  const p = { price: 50, reviewsCount: 3, rating: 4 }; assert.ok(computeConversionScore({ ...p, commissionRate: 12 }) > computeConversionScore({ ...p, commissionRate: 2 }));
  for (const o of ['score', 'ranking', 'publicados']) assert.match(notaDeOrden(o), /comisión que puede pagarnos/);
  for (const o of ['precio_asc', 'precio_desc', 'valoracion', 'ventas', 'descuento', 'nombre', 'default']) assert.match(notaDeOrden(o), /comisión no influye/);
  for (const o of ['precio_asc', 'precio_desc', 'valoracion']) { const con = (k) => ids(sortCatalogProducts(base.map((x, i) => ({ ...x, conversion_score: (i * k) % 101 })), o)); assert.deepEqual(con(3), con(71), o); }
});

test('el aviso de afiliación está en catálogo, portada, ficha, comparador, metodología y aviso legal', () => {
  const lee = (f) => fs.readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf-8');
  assert.match(lee('pages/index.astro'), /notaDeOrden\(activeSort\)\} \{COMISION_SIN_CARGO\}/); assert.match(lee('pages/herramientas/comparador.astro'), /COMISION_SIN_CARGO/); assert.match(lee('pages/metodologia.astro'), /id="orden"/);
  for (const f of ['layouts/Layout.astro', 'pages/producto/[slug].astro', 'pages/aviso-legal.astro']) assert.match(lee(f), /\/metodologia#orden/, f); assert.match(COMISION_SIN_CARGO, /comisión/);
});
