/**
 * Cobertura por subcategoría, estructura pedida, alias de la raíz de electrónica y orden de búsqueda por carencias.
 * Todo en un directorio temporal: sin red y sin tocar datos reales.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tai-cobertura-'));
process.env.TRADYLOR_DATA_DIR = dir;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const lib = (p) => import(pathToFileURL(path.join(raiz, 'src/lib', p)).href);
const { TAXONOMIA, RAICES_APROBADAS, nodoPorId } = await lib('taxonomia/arbol.ts');
const { ESTRUCTURA_PEDIDA, NODOS_SIN_NOMBRE_PUBLICO } = await lib('taxonomia/estructuraComercial.ts');
const CC = await lib('categoriasComerciales.ts');
const C = await lib('abastecimiento/cobertura.ts');
const D = await lib('abastecimiento/descubrimiento.ts');
const { politicaPorDefecto, cargarPolitica } = await lib('abastecimiento/politica.ts');
const { planTaxonomia } = await lib('abastecimiento/taxonomiaDinamica.ts');

const AHORA = new Date('2026-12-07T12:00:00Z');
const politica = politicaPorDefecto ? politicaPorDefecto() : cargarPolitica().politica;
const CATEGORIAS = [
  { id: 'electronica-y-tecnologia', slug: 'electronica-y-tecnologia', name: 'Electrónica y tecnología', parentId: null },
  { id: 'electronica-y-tecnologia--audio-y-sonido', slug: 'electronica-y-tecnologia--audio-y-sonido', name: 'Audio y sonido', parentId: 'electronica-y-tecnologia' },
];
const AUDIO = 'electronica-tecnologia--audio-y-sonido';
const ficha = (id, extra = {}) => ({
  id, title: `Auriculares ${id}`, image: 'https://example.com/a.jpg', price: 20, merchant: 'aliexpress', sourceId: `AE-${id}`,
  description: 'Auriculares inalámbricos con estuche de carga, micrófono integrado y control táctil para escuchar música y hacer llamadas.',
  affiliateUrl: 'https://s.click.aliexpress.com/e/_abc123', category_id: 'electronica-y-tecnologia', subcategory_id: 'electronica-y-tecnologia--audio-y-sonido',
  lastPriceSync: '2026-12-07T04:00:00.000Z', ...extra,
});

test('la estructura pedida apunta sólo a nodos existentes, sin repetir ninguno y cubriendo las 7 raíces', () => {
  const usados = ESTRUCTURA_PEDIDA.flatMap((g) => g.nodos);
  assert.equal(new Set(usados).size, usados.length);
  for (const g of ESTRUCTURA_PEDIDA) {
    for (const n of g.nodos) { assert.equal(nodoPorId(n)?.nivel, 2, n); assert.equal(nodoPorId(n).padre, g.raiz, n); }
    if (!g.nodos.length) assert.ok(g.nota, g.nombre);
  }
  assert.deepEqual([...new Set(ESTRUCTURA_PEDIDA.map((g) => g.raiz))], [...RAICES_APROBADAS]);
  assert.deepEqual(TAXONOMIA.filter((n) => n.nivel === 2 && !usados.includes(n.id)).map((n) => n.id).sort(), [...NODOS_SIN_NOMBRE_PUBLICO].sort(), 'sólo quedan fuera los que la lista oficial no nombra');
});

test('la raíz de electrónica conserva su id: se traduce en los dos sentidos', () => {
  assert.equal(CC.idEnCatalogo(AUDIO, CATEGORIAS), 'electronica-y-tecnologia--audio-y-sonido');
  assert.equal(CC.idEnArbol('electronica-y-tecnologia--audio-y-sonido'), AUDIO);
  assert.equal(CC.idEnCatalogo('hogar-cocina--bano', CATEGORIAS), 'hogar-cocina--bano');
});

test('cobertura: anuncio repetido cuenta una vez; stock, pendientes y descartes separados', () => {
  const productos = [
    ficha('1005000000001', { inStock: true }),
    { ...ficha('1005000000001'), id: 'copia' },
    ficha('1005000000002'),
    ficha('1005000000003', { lastPriceSync: undefined }),
    ficha('1005000000004', { inStock: false }),
  ];
  const candidatos = [{ red: 'aliexpress', sourceId: '1005000000002', comercio: 'Otra Store', clasificacion: null, motivos: [], estado: 'publicado' }];
  const f = C.calcularCobertura({ politica, candidatos, productos, categorias: CATEGORIAS, ahora: AHORA }).subcategorias.find((s) => s.id === AUDIO);
  assert.equal(f.fichas, 5);
  assert.equal(f.validos, 2);
  assert.equal(f.vendedores, 2);
  assert.deepEqual(f.disponibilidad, { confirmada: 1, noIndicada: 1, agotada: 1 });
  assert.equal(f.pendientesVerificacion, 1);
  assert.equal(f.descartadas, 1);
  assert.equal(f.motivosDescarte.agotado, 1);
  assert.equal(f.estado, 'insuficiente');
  assert.equal(f.falta, 1);
  assert.equal(f.existe, true);
});

test('objetivos configurables y validados', () => {
  assert.equal(C.guardarObjetivo(politica, 'no-existe', 3, 2).ok, false);
  assert.equal(C.guardarObjetivo(politica, AUDIO, -1, 2).ok, false);
  assert.equal(C.guardarObjetivo(politica, AUDIO, 8, 3).ok, true);
  assert.deepEqual(C.leerObjetivos(politica).porSubcategoria[AUDIO], { validos: 8, vendedores: 3 });
  assert.equal(C.guardarObjetivo(politica, AUDIO, null, null).ok, true);
  assert.equal(C.leerObjetivos(politica).porSubcategoria[AUDIO], undefined);
});

test('la planificación busca primero las subcategorías con carencia y reparte entre ellas', () => {
  const p = structuredClone(politica);
  p.descubrimiento = { ...p.descubrimiento, redes: { aliexpress: true }, consultasPorRonda: { aliexpress: 14 }, enfriamientoDias: 3 };
  const carencias = { 'deportes-outdoor--running': 3, 'deportes-outdoor--fitness-y-gimnasio': 3 };
  const plan = D.planificarRonda(p, D.leerEstadoDescubrimiento(), {}, AHORA, carencias);
  assert.equal(plan.length, 14);
  const deportes = plan.filter((c) => c.raizId === 'deportes-outdoor').map((c) => c.subcategoriaId);
  assert.deepEqual(new Set(deportes), new Set(Object.keys(carencias)));
  assert.equal(new Set(plan.map((c) => c.raizId)).size, 7);
});

test('plan de categorías: electrónica cuelga de la raíz que existe, sin duplicarla', () => {
  const cand = (n) => ({
    clave: `aliexpress:${n}`, red: 'aliexpress', comercio: `T${n}`, anunciante: `T${n}`, estado: 'valido', motivos: [], mercado: 'ES', sourceId: `100500000000${n}`,
    titulo: `Proyector portátil modelo X${n}00 para salón`, precio: 80 + n, moneda: 'EUR', imagen: 'https://example.com/p.jpg', atributos: {}, envioAMercado: true, disponible: true,
    enlaceAfiliado: `https://s.click.aliexpress.com/e/_abc${n}`, origen: { sincronizadoEn: '2026-12-07T03:00:00.000Z' },
    clasificacion: { categoriaId: 'electronica-tecnologia', subcategoriaId: 'electronica-tecnologia--televisores', confianza: 'segura' },
  });
  const plan = planTaxonomia([cand(1), cand(2), cand(3)], politica, AHORA, CATEGORIAS);
  assert.deepEqual(plan.crear.find((c) => c.id === 'electronica-y-tecnologia--televisores')?.padre, 'electronica-y-tecnologia', JSON.stringify(plan));
  assert.ok(!plan.crear.some((c) => c.id.startsWith('electronica-tecnologia')));
  for (const c of [...plan.crear, ...plan.cercanas]) assert.ok(!String(c.padre ?? '').startsWith('electronica-tecnologia'), c.id);
});
