// Subcategorías: población con el clasificador único, creación con el gestor existente, visibilidad mínima de 3 y respeto a lo bloqueado. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-subcategorias-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
let red = 0;
const restaurar = mockFetch(async () => { red++; throw new Error('sin red'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const Mt = await lib('comercio/mantenimiento.ts');
const C = await lib('categoriasComerciales.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const AHORA = new Date('2026-12-07T05:10:00Z');
const AFIL = 'https://s.click.aliexpress.com/e/_oAbC123';
const raiz = (id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null });
const sub = (id) => { const n = nodoPorId(id); return { id, name: n.nombre, slug: id, icon: '', keywords: [], parentId: n.padre }; };
const ficha = (n, titulo, root, extra = {}) => ({ id: `p-${n}`, title: titulo, price: 20 + n, image: 'https://ae-pic-a1.aliexpress-media.com/kf/x.jpg', description: 'Descripción suficiente del producto de prueba, con más de cuarenta caracteres.', category_id: root, category: nodoPorId(root)?.nombre, affiliateUrl: AFIL, link_status: 'active', network: 'aliexpress', merchant: 'AliExpress', sourceId: `AE-${1005000000000 + n}`, inStock: true, specs: { a: 'b' }, lastPriceSync: AHORA.toISOString(), ...extra });
function sembrar(productos, categorias, taxonomia = { crearCategorias: true, minimoCandidatos: 3, minimoVendedores: 2 }) {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify(productos));
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(categorias));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'dry' }, taxonomia }));
}
const RAICES = RAICES_APROBADAS.map(raiz);
const productos = () => JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'));
const tarea = async (opts = {}) => (await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba', ...opts })).tareas.find((t) => t.id === 'subcategorias');
const MULTIMETRO = 'Multímetro digital ANENG DM850 de 1999 cuentas', CAMPING = 'Quemador de gas de 8800W para acampada, horno portátil', COBERTURA = 'Cobertura térmica eléctrica 12V para coche con 9 ajustes';

test('una ficha sin subcategoría recibe la que el clasificador propone con seguridad si ya existe y es de su raíz; queda constancia y es reversible', async () => {
  sembrar([ficha(1, MULTIMETRO, 'jardin-bricolaje-herramientas'), ficha(2, CAMPING, 'deportes-outdoor'), ficha(3, COBERTURA, 'motor-movilidad')], [...RAICES, sub('jardin-bricolaje-herramientas--herramientas-manuales'), sub('deportes-outdoor--camping'), sub('motor-movilidad--automovil-y-accesorios')]);
  const t = await tarea();
  assert.equal(t.datos.asignadas, 3);
  const [a, b, c] = productos();
  assert.deepEqual([a.subcategory_id, b.subcategory_id, c.subcategory_id], ['jardin-bricolaje-herramientas--herramientas-manuales', 'deportes-outdoor--camping', 'motor-movilidad--automovil-y-accesorios']);
  assert.deepEqual(Object.keys(a.extra.subcategoriaAsignada).sort(), ['antes', 'despues', 'en', 'por']);
  assert.equal(a.extra.subcategoriaAsignada.antes, null, 'para revertir basta con quitar la subcategoría');
  assert.ok(t.hallazgos.filter((h) => h.tipo === 'subcategoria_asignada').every((h) => h.clase === 'correccion_segura' && h.corregido));
  assert.equal((await tarea()).datos.asignadas, 0, 'idempotente');
  assert.equal(red, 0);
});

test('no se asigna si la subcategoría no existe, es de otra raíz, está bloqueada o se pide sólo informe', async () => {
  sembrar([ficha(1, MULTIMETRO, 'jardin-bricolaje-herramientas')], RAICES);
  assert.equal((await tarea()).datos.asignadas, 0, 'la subcategoría no existe en el catálogo de categorías');
  sembrar([ficha(1, MULTIMETRO, 'hogar-cocina')], [...RAICES, sub('jardin-bricolaje-herramientas--herramientas-manuales')]);
  assert.equal((await tarea()).datos.asignadas, 0, 'la ficha está en otra raíz');
  sembrar([ficha(1, MULTIMETRO, 'jardin-bricolaje-herramientas', { extra: { lockedFields: ['subcategory_id'] } })], [...RAICES, sub('jardin-bricolaje-herramientas--herramientas-manuales')]);
  assert.equal((await tarea()).datos.asignadas, 0, 'campo bloqueado por una persona');
  sembrar([ficha(1, MULTIMETRO, 'jardin-bricolaje-herramientas')], [...RAICES, sub('jardin-bricolaje-herramientas--herramientas-manuales')]);
  const informe = await tarea({ corregir: false });
  assert.equal(informe.datos.asignadas, 0); assert.equal(productos()[0].subcategory_id, undefined);
  assert.ok(informe.hallazgos.some((h) => h.tipo === 'subcategoria_asignable'));
});

test('nada se mueve entre subcategorías: lo discutible se informa a una persona', async () => {
  sembrar([ficha(1, MULTIMETRO, 'jardin-bricolaje-herramientas', { subcategory_id: 'jardin-bricolaje-herramientas--jardineria' })], [...RAICES, sub('jardin-bricolaje-herramientas--herramientas-manuales'), sub('jardin-bricolaje-herramientas--jardineria')]);
  const t = await tarea();
  assert.equal(productos()[0].subcategory_id, 'jardin-bricolaje-herramientas--jardineria');
  assert.ok(t.hallazgos.some((h) => h.tipo === 'subcategoria_discutible' && h.clase === 'humano' && h.objeto === 'p-1'));
});

test('una subcategoría aprobada que falta se crea con el gestor sólo con 3 fichas de 2 vendedores y con el padre existente; si no, queda candidata', async () => {
  const CORTAUNAS = (n) => `Cortaúñas plegable ultrafino MR.GREEN modelo ${n} de acero`;
  const tres = [ficha(1, CORTAUNAS(1), 'belleza-salud-cuidado-personal', { merchant: 'A' }), ficha(2, CORTAUNAS(2), 'belleza-salud-cuidado-personal', { merchant: 'B' }), ficha(3, CORTAUNAS(3), 'belleza-salud-cuidado-personal', { merchant: 'A' })];
  sembrar(tres, RAICES);
  const t = await tarea();
  assert.deepEqual(t.datos.creadas, ['belleza-salud-cuidado-personal--accesorios-de-belleza']);
  const cats = JSON.parse(fs.readFileSync(path.join(DATOS, 'categories.json'), 'utf8'));
  const nueva = cats.find((c) => c.id === 'belleza-salud-cuidado-personal--accesorios-de-belleza');
  assert.equal(nueva.parentId, 'belleza-salud-cuidado-personal');
  assert.equal(nueva.name, nodoPorId(nueva.id).nombre, 'nombre en español de la taxonomía aprobada, sin inventar');
  assert.ok(productos().every((p) => p.subcategory_id === nueva.id));
  sembrar(tres.slice(0, 2), RAICES);
  const dos = await tarea();
  assert.deepEqual(dos.datos.creadas, []); assert.equal(dos.datos.candidatas, 1);
  sembrar(tres.map((p) => ({ ...p, merchant: 'A' })), RAICES);
  assert.deepEqual((await tarea()).datos.creadas, [], 'un solo vendedor no basta');
  sembrar(tres, RAICES, { crearCategorias: false, minimoCandidatos: 3, minimoVendedores: 2 });
  assert.deepEqual((await tarea()).datos.creadas, [], 'con la creación apagada en la política, no se crea');
  sembrar(tres, RAICES.filter((r) => r.id !== 'belleza-salud-cuidado-personal'));
  const sinPadre = await tarea();
  assert.deepEqual(sinPadre.datos.creadas, []);
  assert.equal(sinPadre.datos.asignadas, 0, 'sin la raíz como categoría, las fichas ni siquiera se consideran de esa raíz');
});

test('una subcategoría sólo se muestra con 3 productos válidos de 2 vendedores; las demás quedan como candidatas internas y las raíces no se ven afectadas', () => {
  const categorias = [...RAICES, sub('hogar-cocina--iluminacion'), sub('hogar-cocina--decoracion'), sub('hogar-cocina--muebles')];
  const valida = { title: 'Producto de prueba', image: 'https://example.com/a.jpg', price: 20, description: 'Producto de prueba con una descripción completa en español para que cumpla el criterio comercial de la tienda.', affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', lastPriceSync: new Date().toISOString() };
  const p = (n, s) => ficha(n, `Producto ${n}`, 'hogar-cocina', { ...valida, subcategory_id: s, sourceId: `10050000000${n}000`, merchant: n % 2 ? 'A' : 'B' });
  const ids = (prods, min) => C.categoriasVisibles(categorias, prods, min).map((c) => c.id);
  const prods = [p(1, 'hogar-cocina--iluminacion'), p(2, 'hogar-cocina--iluminacion'), p(3, 'hogar-cocina--iluminacion'), p(4, 'hogar-cocina--decoracion'), p(5, 'hogar-cocina--decoracion')];
  const v = ids(prods);
  assert.ok(v.includes('hogar-cocina--iluminacion'), '3 válidos de 2 vendedores: se muestra');
  assert.ok(!v.includes('hogar-cocina--decoracion'), '2 válidos: candidata interna');
  assert.ok(!v.includes('hogar-cocina--muebles'), 'vacía: nunca se muestra');
  assert.ok(v.includes('hogar-cocina'), 'la raíz sigue visible');
  assert.ok(ids(prods, 1).includes('hogar-cocina--decoracion'), 'el mínimo es configurable');
  assert.equal(C.MINIMO_SUBCATEGORIA_VISIBLE, 3);
});

test('portada del motor: la raíz de electrónica (id anterior) entra en «Compra por categoría» con su id real; los carruseles piden 3 o más productos', async () => {
  const Po = await lib('comercio/portada.ts');
  const I = await lib('comercio/investigacion.ts');
  const electronica = { ...raiz('hogar-cocina'), id: 'electronica-y-tecnologia', slug: 'electronica-y-tecnologia', name: 'Electrónica y tecnología', icon: '⚡' };
  const historica = { ...raiz('hogar-cocina'), id: 'informatica', slug: 'informatica', name: 'Informática', icon: '💻' };
  const categorias = [historica, ...RAICES.filter((r) => r.id !== 'electronica-tecnologia'), electronica];
  const prods = [1, 2, 3].map((n) => ficha(n, `Auricular ${n}`, 'electronica-y-tecnologia')).concat([4, 5].map((n) => ficha(n, `Bombilla ${n}`, 'hogar-cocina')));
  sembrar(prods, categorias);
  assert.equal(C.idRealDeRaiz('electronica-tecnologia', categorias), 'electronica-y-tecnologia', 'ni la categoría histórica «informatica» ni ninguna otra representa a la raíz');
  assert.equal(C.slugRealDeRaiz('electronica-tecnologia', categorias), 'electronica-y-tecnologia');
  assert.equal(C.raizPropiaDeCategoria('informatica'), null);
  assert.equal(C.raizPropiaDeCategoria('electronica-y-tecnologia'), 'electronica-tecnologia');
  assert.equal(C.idRealDeRaiz('hogar-cocina', categorias), 'hogar-cocina');
  assert.equal(C.idRealDeRaiz('electrodomesticos', categorias.filter((c) => c.id !== 'electrodomesticos')), null);
  const cats = Po.categoriasPorInteres(I.investigacionVacia(), {});
  assert.ok(cats.includes('electronica-y-tecnologia'), JSON.stringify(cats));
  assert.ok(cats.includes('hogar-cocina'));
  assert.ok(!cats.includes('electrodomesticos'), 'sin fichas no aparece');
  assert.equal(Po.MINIMO_CARRUSEL_CATEGORIA, 3);
  const d = Po.disenar(prods.map((p) => ({ ...p, price: 10 })), cats, AHORA, []);
  const bloques = d.bloques.map((b) => b.id);
  assert.ok(bloques.includes('motor-cat-electronica-y-tecnologia'), 'electrónica tiene 3: tiene su carrusel');
  assert.ok(!bloques.includes('motor-cat-hogar-cocina'), 'hogar tiene 2: no se compone un carrusel casi vacío');
  assert.equal(d.bloques.find((b) => b.id === 'motor-cat-electronica-y-tecnologia').title, 'Electrónica y tecnología');
});

test('iconos: las raíces con el icono genérico reciben el de la taxonomía aprobada; ids y URLs no cambian', async () => {
  const categorias = [...RAICES.map((r) => ({ ...r, icon: r.id === 'hogar-cocina' || r.id === 'motor-movilidad' ? '📦' : '💄' })), { ...raiz('hogar-cocina'), id: 'accesorios-de-viaje', slug: 'accesorios-de-viaje', name: 'Accesorios de viaje', icon: '📦' }];
  sembrar([ficha(1, 'Producto', 'hogar-cocina')], categorias);
  const t = await tarea();
  assert.equal(t.datos.iconosCorregidos, 2);
  const guardadas = JSON.parse(fs.readFileSync(path.join(DATOS, 'categories.json'), 'utf8'));
  assert.equal(guardadas.find((c) => c.id === 'hogar-cocina').icon, C.iconoRaizAprobada('hogar-cocina'));
  assert.equal(guardadas.find((c) => c.id === 'motor-movilidad').icon, C.iconoRaizAprobada('motor-movilidad'));
  assert.equal(guardadas.find((c) => c.id === 'accesorios-de-viaje').icon, '📦', 'una categoría histórica no se toca');
  assert.deepEqual(guardadas.map((c) => c.id), categorias.map((c) => c.id), 'los ids no cambian');
  assert.equal((await tarea()).datos.iconosCorregidos, 0, 'idempotente');
});
