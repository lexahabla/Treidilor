/**
 * Estructura oficial de 7 categorías y 50 subcategorías (07/12/2026), regla de visibilidad 3 válidos / 2 vendedores y su uso por
 * el abastecimiento por carencias. SIMULACIÓN con datos de prueba: sin red y sin importaciones reales.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-categorias-');
const { RAICES_APROBADAS, TAXONOMIA, nodoPorId } = await import('../../src/lib/taxonomia/arbol.ts');
const { ESTRUCTURA_PEDIDA, NOMBRES_DE_RAIZ } = await import('../../src/lib/taxonomia/estructuraComercial.ts');
const CC = await import('../../src/lib/categoriasComerciales.ts');
const L = await import('../../src/lib/catalogListing.ts');
const C = await import('../../src/lib/abastecimiento/cobertura.ts');
const D = await import('../../src/lib/abastecimiento/descubrimiento.ts');
const { construirCandidatos } = await import('../../src/lib/abastecimiento/candidatos.ts');
const { clasificarProducto } = await import('../../src/lib/taxonomia/clasificar.ts');
const { politicaPorDefecto } = await import('../../src/lib/abastecimiento/politica.ts');

const AHORA = new Date('2026-12-07T12:00:00Z');
const OFICIAL = {
  'Electrónica y Tecnología': 'Informática|Móviles|Audio|Videojuegos y consolas|Televisores|Accesorios',
  Electrodomésticos: 'Grandes electrodomésticos|Pequeños electrodomésticos de cocina|Cafeteras y bebidas|Aspiración y limpieza|Climatización|Cuidado de ropa|Electrodomésticos inteligentes',
  'Hogar y Cocina': 'Cocina y menaje|Organización y almacenamiento|Limpieza del hogar|Decoración e iluminación|Muebles y accesorios|Baño y lavandería|Climatización y confort',
  'Jardín, DIY y Herramientas': 'Herramientas eléctricas|Herramientas manuales|Jardinería|Riego y piscinas|Maquinaria de jardín|Ferretería y accesorios|Taller y bricolaje',
  'Deportes y Outdoor': 'Fitness y musculación|Running y atletismo|Ciclismo|Senderismo y trekking|Camping y aventura|Deportes acuáticos|Deportes de equipo|Accesorios deportivos',
  'Motor y Movilidad': 'Accesorios para motocicletas|Equipamiento para motoristas|Accesorios para automóviles|Electrónica para vehículos|Mantenimiento y herramientas|Movilidad eléctrica|Bicicletas y accesorios',
  'Belleza, Salud y Cuidado Personal': 'Cuidado facial|Cuidado corporal|Cuidado capilar|Afeitado y depilación|Higiene personal|Aparatos de belleza|Masaje y bienestar|Cuidado dental',
};

const raizCat = (id) => (id === 'electronica-tecnologia' ? 'electronica-y-tecnologia' : id);
const CATEGORIAS = [
  ...RAICES_APROBADAS.map((id) => ({ id: raizCat(id), slug: raizCat(id), name: NOMBRES_DE_RAIZ[id], icon: '·', keywords: [], parentId: null })),
  ...TAXONOMIA.filter((n) => n.nivel === 2).map((n) => {
    const id = CC.idEnCatalogo(n.id, [{ id: 'electronica-y-tecnologia', slug: 'electronica-y-tecnologia', parentId: null }]);
    return { id, slug: id, name: n.nombre, icon: '·', keywords: [], parentId: id.split('--')[0] };
  }),
];
const DESCRIPCION = 'Producto de prueba con una descripción completa en español para que cumpla el criterio comercial de la tienda en esta simulación.';
let serie = 0;
const ficha = (sub, tienda, over = {}) => {
  serie += 1;
  const id = `p${serie}`;
  return {
    id, title: `Producto ${id}`, description: DESCRIPCION, image: 'https://example.com/a.jpg', price: 20 + serie, currency: 'EUR', merchant: tienda, network: 'aliexpress',
    sourceId: `10050000000${String(serie).padStart(5, '0')}`, affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', category: 'x',
    category_id: sub.split('--')[0], subcategory_id: sub, lastPriceSync: '2026-12-07T04:00:00.000Z', specs: {}, ...over,
  };
};

test('las 7 categorías y las 50 subcategorías son exactamente las acordadas, cada una sobre nodos reales', () => {
  assert.deepEqual(RAICES_APROBADAS.map((r) => NOMBRES_DE_RAIZ[r]), Object.keys(OFICIAL));
  for (const raiz of RAICES_APROBADAS) {
    const grupos = ESTRUCTURA_PEDIDA.filter((g) => g.raiz === raiz);
    assert.equal(grupos.map((g) => g.nombre).join('|'), OFICIAL[NOMBRES_DE_RAIZ[raiz]]);
    for (const g of grupos) {
      assert.ok(g.nodos.length > 0, g.nombre);
      for (const n of g.nodos) assert.equal(nodoPorId(n)?.padre, raiz, n);
    }
  }
  assert.equal(ESTRUCTURA_PEDIDA.length, 50);
  const nodos = ESTRUCTURA_PEDIDA.flatMap((g) => g.nodos);
  assert.equal(new Set(nodos).size, nodos.length, 'ningún nodo está en dos subcategorías');
});

test('elegir una raíz muestra su listado, no la portada', () => {
  const index = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'src/pages/index.astro'), 'utf8');
  assert.match(index, /const listingMode = Boolean(queryParam) || filtersActive || Boolean(categoriaUnica);/);
});

const A = 'electronica-y-tecnologia--portatiles-y-sobremesa';
const registro = (productos, id) => CC.subcategoriasDeAdministracion(CATEGORIAS, productos, AHORA).find((s) => s.id === id);

test('la navegación muestra EXACTAMENTE las subcategorías de administración, con su nombre y en su orden', () => {
  const publicas = CC.subcategoriasDeAdministracion(CATEGORIAS, [], AHORA);
  const enAdmin = CATEGORIAS.filter((c) => c.parentId);
  assert.deepEqual(publicas.map((s) => [s.id, s.nombre]), enAdmin.map((c) => [c.id, c.name]));
  assert.ok(publicas.every((s) => !s.disponible), 'sin productos: todas en preparación, ninguna ausente');
  assert.equal(CC.subcategoriasDeAdministracion(CATEGORIAS.slice(0, 7), [], AHORA).length, 0, 'no inventa subcategorías que no existan');
});

test('regla 3/2: sólo decide el estado; hacen falta 3 productos VÁLIDOS de 2 vendedores', () => {
  assert.equal(registro([ficha(A, 'uno'), ficha(A, 'dos')], A).disponible, false, 'dos productos');
  assert.equal(registro([ficha(A, 'uno'), ficha(A, 'uno'), ficha(A, 'uno')], A).disponible, false, 'un solo vendedor');
  assert.equal(registro([ficha(A, 'uno'), ficha(A, 'uno'), ficha(A, 'dos', { lastPriceSync: undefined })], A).disponible, false, 'tres fichas cualesquiera no bastan');
  const ok = registro([ficha(A, 'uno'), ficha(A, 'uno'), ficha(A, 'dos')], A);
  assert.deepEqual([ok.disponible, ok.validos, ok.vendedores], [true, 3, 2]);
});

test('el enlace de una subcategoría muestra sus productos reales, también los que aún no son válidos', () => {
  const productos = [ficha(A, 'uno', { lastPriceSync: undefined }), ficha(A, 'dos'), ficha('electronica-y-tecnologia--componentes', 'uno')];
  const { href } = registro(productos, A);
  const listado = L.buildListing(productos, L.parseListingParams(new URL(href, 'https://x/').searchParams), { resolver: L.makeCategoryResolver(CATEGORIAS), now: AHORA });
  assert.deepEqual(listado.filtered.map((p) => p.id).sort(), productos.slice(0, 2).map((p) => p.id).sort());
});

const cobertura = (productos) => C.calcularCobertura({ politica: politicaPorDefecto(), candidatos: [], productos, categorias: CATEGORIAS, ahora: AHORA });
const filaDe = (c, id) => c.subcategorias.find((s) => s.id === id);

test('abastecimiento: una subcategoría sin productos es objetivo de búsqueda y la insuficiente va antes que la cubierta', () => {
  const AUDIO = 'electronica-tecnologia--audio-y-sonido';
  const MAQUINARIA = 'jardin-bricolaje-herramientas--maquinaria-de-jardin';
  const llena = Array.from({ length: 12 }, (_, i) => ficha('electronica-y-tecnologia--audio-y-sonido', `tienda${i}`));
  const c = cobertura(llena);
  assert.equal(filaDe(c, MAQUINARIA).estado, 'sin_productos');
  assert.ok(filaDe(c, MAQUINARIA).faltaBuscar > 0);
  assert.equal(filaDe(c, AUDIO).faltaBuscar, 0, 'la cubierta no pide búsquedas');
  const politica = politicaPorDefecto();
  politica.descubrimiento = { ...politica.descubrimiento, redes: { aliexpress: true }, consultasPorRonda: { aliexpress: 14 }, enfriamientoDias: 3 };
  const carencias = Object.fromEntries(c.subcategorias.map((s) => [s.id, s.faltaBuscar]));
  const plan = D.planificarRonda(politica, D.leerEstadoDescubrimiento(), { 'electronica-tecnologia': 12 }, AHORA, carencias);
  assert.ok(plan.length > 0);
  assert.ok(plan.every((q) => q.subcategoriaId !== AUDIO), 'no se busca lo ya cubierto mientras haya carencias');
  const raices = new Set(plan.map((q) => q.raizId));
  assert.ok(raices.size >= 6, `reparto entre categorías: ${[...raices].join(', ')}`);
  const porRaiz = plan.reduce((o, q) => ({ ...o, [q.raizId]: (o[q.raizId] ?? 0) + 1 }), {});
  assert.ok((porRaiz['electronica-tecnologia'] ?? 0) <= Math.ceil(plan.length / 5), 'Electrónica no acapara la ronda');
});

test('abastecimiento: el candidato se clasifica en su subcategoría, no se duplica y lo rechazado no se importa', () => {
  assert.equal(clasificarProducto({ titulo: 'Desbrozadora eléctrica 1000 W' }).subcategoriaId, 'jardin-bricolaje-herramientas--maquinaria-de-jardin');
  assert.equal(clasificarProducto({ titulo: 'Balón de fútbol talla 5' }).subcategoriaId, 'deportes-outdoor--deportes-de-equipo');
  const crudo = (externalId, title, over = {}) => ({ network: 'aliexpress', externalId, mercado: 'ES', syncedAt: AHORA.toISOString(), title, price: 25, currency: 'EUR', mainImage: 'https://example.com/a.jpg', affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', merchantName: 'Tienda', ...over });
  const enCatalogo = ficha('jardin-bricolaje-herramientas--maquinaria-de-jardin', 'uno', { sourceId: '1005000000000111' });
  const { candidatos } = construirCandidatos(
    [crudo('1005000000000111', 'Desbrozadora ya publicada'), crudo('1005000000000222', 'Cortasetos a batería')],
    [enCatalogo], { clasificar: (x) => clasificarProducto({ titulo: x.titulo }) },
  );
  assert.equal(candidatos.find((x) => String(x.sourceId).includes('111')).estado, 'publicado', 'el que ya está no vuelve a entrar');
  assert.notEqual(candidatos.find((x) => String(x.sourceId).includes('222')).estado, 'publicado');
});

test('cobertura: un producto válido nuevo sube el contador y la subcategoría pasa a disponible al llegar a 3/2', () => {
  const SUB = 'jardin-bricolaje-herramientas--maquinaria-de-jardin';
  const productos = [ficha(SUB, 'uno'), ficha(SUB, 'uno')];
  assert.deepEqual([registro(productos, SUB).validos, registro(productos, SUB).disponible], [2, false]);
  productos.push(ficha(SUB, 'dos'));
  assert.deepEqual([registro(productos, SUB).validos, registro(productos, SUB).disponible], [3, true]);
});
