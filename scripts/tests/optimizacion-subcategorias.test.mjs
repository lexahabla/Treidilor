// Optimización de subcategorías (10/12/2026): búsqueda por carencias reales, avisos de calidad del clasificador y términos nuevos.
// Títulos REALES de candidatos de AliExpress del 10/12 escritos aquí como texto (la prueba no lee datos de producción). Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-optimizacion-');
const { clasificarProducto, avisoDeCalidad } = await import('../../src/lib/taxonomia/clasificar.ts');
const { RAICES_APROBADAS, TAXONOMIA } = await import('../../src/lib/taxonomia/arbol.ts');
const { PLAN_BUSQUEDAS } = await import('../../src/lib/taxonomia/busquedas.ts');
const { NOMBRES_DE_RAIZ } = await import('../../src/lib/taxonomia/estructuraComercial.ts');
const CC = await import('../../src/lib/categoriasComerciales.ts');
const C = await import('../../src/lib/abastecimiento/cobertura.ts');
const D = await import('../../src/lib/abastecimiento/descubrimiento.ts');
const { construirCandidatos } = await import('../../src/lib/abastecimiento/candidatos.ts');
const { politicaPorDefecto } = await import('../../src/lib/abastecimiento/politica.ts');
const { veredictoDe } = await import('../../src/lib/abastecimiento/veredicto.ts');

const AHORA = new Date('2026-12-10T12:00:00Z');
const raizCat = (id) => (id === 'electronica-tecnologia' ? 'electronica-y-tecnologia' : id);
const RAICES = RAICES_APROBADAS.map((id) => ({ id: raizCat(id), slug: raizCat(id), name: NOMBRES_DE_RAIZ[id], icon: '·', keywords: [], parentId: null }));
const subcategoria = (n) => { const id = CC.idEnCatalogo(n.id, RAICES); return { id, slug: id, name: n.nombre, icon: '·', keywords: [], parentId: id.split('--')[0] }; };

/* ───────────── B4 · avisos de calidad ───────────── */

test('clasificador: recambios, máquinas industriales y títulos en otro alfabeto van a revisión sin cambiar de subcategoría', () => {
  const casos = [
    ['Rejilla para freidora de aire A20M, cesta doble, accesorio para freidora de aire', 'electrodomesticos--freidoras-de-aire', /recambio_o_accesorio/],
    ['Termostato NTC de 200K para accesorios de freidora de aire Joyoung, sensor de temperatura', 'electrodomesticos--freidoras-de-aire', /recambio_o_accesorio/],
    ['Rollo de cepillo multiusos para aspiradora, cepillo de repuesto para aspiradora inalámbrica', 'electrodomesticos--aspiradoras', /recambio_o_accesorio/],
    ['Cepillo para aspiradora de mano, compatible con los modelos Deerma DX1000', 'electrodomesticos--aspiradoras', /destino_tras_para/],
    ['Puntas de irrigador sónico dental, 10 unidades', 'belleza-salud-cuidado-personal--salud-bucodental', /recambio_o_accesorio/],
    ['Cápsula de Café Reutilizable para Nescafé Dolce Gusto Genius S Plus', 'electrodomesticos--cafeteras', /recambio_o_accesorio/],
    ['Máquina Amasadora de Harina de Acero Inoxidable, Amasadora Espiral de 20 kg', 'electrodomesticos--robots-de-cocina', /capacidad_industrial/],
    ['Amasadora de masa en espiral comercial de doble velocidad, 50 L', 'electrodomesticos--robots-de-cocina', /uso_industrial/],
    ['Cortacésped eléctrico Weed Eater Тримм gub Для Травы Rasentrimmer Desbrozadora', 'jardin-bricolaje-herramientas--maquinaria-de-jardin', /titulo_en_otro_alfabeto/],
  ];
  for (const [titulo, sub, motivo] of casos) {
    const r = clasificarProducto({ titulo });
    assert.equal(r.confianza, 'dudosa', titulo);
    assert.equal(r.subcategoriaId, sub, `${titulo}: la subcategoría no cambia`);
    assert.match(r.motivo, motivo, titulo);
  }
  // Con la categoría de origen de AliExpress (como llegan en producción) también se marcan.
  assert.equal(clasificarProducto({ titulo: 'Tablero Principal Original Para Mi Robot 3C STYTJ02YM B106CN, Placa Base', categoriaOrigen: 'Electrodomésticos > Robots aspiradores' }).confianza, 'dudosa');
});

test('clasificador: los aparatos de verdad no reciben aviso (ni por su capacidad ni por mencionar recambios)', () => {
  for (const titulo of [
    'Robot aspirador ABIR K30, estación de vaciado automático, Lidar láser', 'Freidora de Aire Digital Profesional de 10L con Doble Cajón',
    'Cosori Freidora de Aire 5,5 L sin aceite, 11 programas', "De'Longhi Magnifica S cafetera superautomática",
    'Irrigador Bucal Portátil Recargable 2026 Mejorado, 300ML, 3 Boquillas', 'Oral-B iO 2 cepillo de dientes eléctrico con 2 cabezales de repuesto',
    'Philips OneBlade afeitadora eléctrica', 'Remington plancha de pelo cerámica', 'Cecotec microondas con grill 20 L',
    'Deshumidificador doméstico de 1,8 litros, con tecnología de semiconductor', 'Robot de cocina multifunción 3,5 L con báscula',
    'Batidora de vaso 1,5 L 1200 W', 'Pistola de masaje de tejido profundo BOOSTER Pro 3', 'Rowenta Silence Force aspiradora sin bolsa',
    'Desbrozadora eléctrica 1000 W', 'Cargador Original samsung carga Ultrarápida (25W) Para Galaxy A12 A13',
  ]) {
    const r = clasificarProducto({ titulo });
    assert.notEqual(r.confianza, 'dudosa', `${titulo}: ${r.motivo}`);
  }
  assert.equal(avisoDeCalidad('Rejilla para freidora', null), null, 'sin subcategoría no hay aviso de recambio');
  assert.equal(avisoDeCalidad('Filtro de agua para grifo', 'hogar-cocina--bano'), null, 'fuera de las subcategorías de aparato no se aplica');
});

test('candidatos: un recambio con aviso no queda admisible; el aparato sí', () => {
  const crudo = (externalId, title) => ({ network: 'aliexpress', externalId, mercado: 'ES', syncedAt: AHORA.toISOString(), title, price: 25, currency: 'EUR', mainImage: 'https://example.com/a.jpg', affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', merchantName: 'Tienda', shipToCountry: 'ES' });
  const { candidatos } = construirCandidatos(
    [crudo('1005000000000901', 'Rejilla para freidora de aire A20M, cesta doble'), crudo('1005000000000902', 'Freidora de aire digital 5 L sin aceite')],
    [], { clasificar: (x) => clasificarProducto({ titulo: x.titulo }) },
  );
  const politica = politicaPorDefecto();
  const v = (id) => veredictoDe(candidatos.find((c) => String(c.sourceId).includes(id)), politica, AHORA);
  assert.notEqual(v('901').veredicto, 'admisible', JSON.stringify(v('901')));
  assert.notEqual(v('902').veredicto, 'rechazado', JSON.stringify(v('902')));
});

/* ───────────── B3 · búsqueda por carencias reales ───────────── */

test('cobertura: un candidato admisible sin verificación comercial NO cubre la subcategoría', () => {
  const SUB = 'electronica-tecnologia--consolas-y-videojuegos';
  const categorias = [...RAICES, ...TAXONOMIA.filter((n) => n.nivel === 2).map(subcategoria)];
  const crudo = (i) => ({ network: 'aliexpress', externalId: `100500000000${1000 + i}`, mercado: 'ES', syncedAt: AHORA.toISOString(), title: `Consola de videojuegos retro portátil modelo ${i}`, price: 40 + i, currency: 'EUR', mainImage: 'https://example.com/a.jpg', affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', merchantName: `Tienda ${i}`, shipToCountry: 'ES' });
  const { candidatos } = construirCandidatos([0, 1, 2, 3, 4].map(crudo), [], { clasificar: (x) => clasificarProducto({ titulo: x.titulo }) });
  const fila = C.calcularCobertura({ politica: politicaPorDefecto(), candidatos, productos: [], categorias, ahora: AHORA }).subcategorias.find((s) => s.id === SUB);
  assert.ok(fila.candidatos.admisibles >= 3, JSON.stringify(fila.candidatos));
  assert.equal(fila.candidatos.publicables, 0, 'sin verificación comercial nada es publicable');
  assert.equal(fila.faltaBuscar, fila.falta, 'sigue pidiendo búsquedas: los admisibles no llenan la subcategoría');
  assert.ok(fila.faltaBuscar > 0);
});

test('descubrimiento: las subcategorías sin categoría en administración van al final, pero no se quitan', () => {
  const politica = politicaPorDefecto();
  politica.descubrimiento = { ...politica.descubrimiento, redes: { aliexpress: true }, consultasPorRonda: { aliexpress: 30 }, enfriamientoDias: 3 };
  const todas = D.consultasPosibles(politica);
  const existentes = new Set(TAXONOMIA.filter((n) => n.nivel === 2 && !n.id.endsWith('--trekking') && !n.id.endsWith('--senderismo') && !n.id.endsWith('--patinetes-electricos')).map((n) => n.id));
  const fuera = (q) => !existentes.has(q.subcategoriaId);
  assert.ok(todas.some(fuera), 'el plan tiene entradas de subcategorías aún no creadas');
  const plan = D.planificarRonda(politica, D.leerEstadoDescubrimiento(), {}, AHORA, {}, existentes);
  assert.equal(plan.length, 30);
  assert.equal(plan.filter(fuera).length, 0, 'con búsquedas pendientes de subcategorías existentes, las que no existen esperan');
  // Si sólo quedan las que no existen, se siguen buscando (la política puede crearlas por agrupación real).
  const soloFuera = D.planificarRonda({ ...politica, descubrimiento: { ...politica.descubrimiento, consultasPorRonda: { aliexpress: todas.length } } }, D.leerEstadoDescubrimiento(), {}, AHORA, {}, existentes);
  assert.ok(soloFuera.some(fuera), 'no se eliminan del plan');
  // Sin la lista de existentes, el orden es el de siempre.
  assert.deepEqual(D.planificarRonda(politica, D.leerEstadoDescubrimiento(), {}, AHORA, {}).map((q) => q.clave), D.planificarRonda(politica, D.leerEstadoDescubrimiento(), {}, AHORA).map((q) => q.clave));
});

/* ───────────── B5 · términos ───────────── */

test('términos: Motociclismo y Cuidado del cabello tienen búsquedas; fuera los términos sin resultados o que traían industriales', () => {
  const terminos = (sub, red = 'aliexpress') => PLAN_BUSQUEDAS.filter((e) => e.sub === sub).flatMap((e) => e[red]);
  for (const sub of ['motor-movilidad--motociclismo', 'belleza-salud-cuidado-personal--cuidado-del-cabello']) {
    assert.ok(terminos(sub).length >= 3, sub);
    assert.ok(terminos(sub, 'ebay').length >= 1, sub);
  }
  const todos = PLAN_BUSQUEDAS.flatMap((e) => e.aliexpress);
  for (const t of ['horno electrico', 'amasadora', 'esterilla yoga']) assert.ok(!todos.includes(t), t);
  // Ninguna subcategoría de la lista del 10/12 se queda sin términos de eBay (salvo Cosmética, excluida por decisión del propietario).
  for (const sub of ['deportes-outdoor--fitness-y-gimnasio', 'electrodomesticos--hornos-y-microondas', 'electronica-tecnologia--televisores', 'hogar-cocina--textiles']) assert.ok(terminos(sub, 'ebay').length >= 1, sub);
  assert.equal(terminos('belleza-salud-cuidado-personal--cosmetica').length, 0, 'Cosmética sigue sin términos');
  // Sin duplicados dentro de cada red.
  for (const red of ['aliexpress', 'ebay']) { const l = PLAN_BUSQUEDAS.flatMap((e) => e[red]); assert.equal(new Set(l).size, l.length, red); }
});
