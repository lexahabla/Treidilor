// Taxonomía profesional (Grupo 1): integridad del árbol, ids compatibles con createCategory(), legado de las 11
// categorías de producción y sinónimos sin ambigüedad entre ramas. Sin red ni IA.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-taxonomia-arbol-');
const arbol = await import('../../src/lib/taxonomia/arbol.ts');
const { slugifyCategory } = await import('../../src/lib/categories.ts');
const { tokenizar } = await import('../../src/lib/taxonomia/clasificar.ts');
const { TAXONOMIA, RAICES_APROBADAS, CATEGORIAS_LEGADO, FUERA_DE_TAXONOMIA, SINONIMOS_SOLO_ORIGEN, nodoPorId, nodoPorLegado, rutaDe, idWebSiSeCreaPorNombre, slugTaxonomia } = arbol;

test('las 7 raíces aprobadas existen, en orden y son las únicas de nivel 1', () => {
  const raices = TAXONOMIA.filter((n) => n.nivel === 1).map((n) => n.id);
  assert.deepEqual(raices, [...RAICES_APROBADAS]);
  assert.deepEqual(RAICES_APROBADAS, ['electronica-tecnologia', 'electrodomesticos', 'hogar-cocina', 'jardin-bricolaje-herramientas', 'deportes-outdoor', 'motor-movilidad', 'belleza-salud-cuidado-personal']);
});

test('ids únicos, ≤ 3 niveles, padres existentes y nivel = nivel del padre + 1', () => {
  const ids = TAXONOMIA.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length, 'hay ids repetidos');
  for (const n of TAXONOMIA) {
    assert.ok([1, 2, 3].includes(n.nivel), `${n.id}: nivel ${n.nivel}`);
    if (n.nivel === 1) { assert.equal(n.padre, null); continue; }
    const padre = nodoPorId(n.padre);
    assert.ok(padre, `${n.id}: el padre ${n.padre} no existe`);
    assert.equal(n.nivel, padre.nivel + 1, `${n.id}: nivel incoherente`);
    assert.equal(rutaDe(n.id).length, n.nivel);
  }
});

test('ids de nivel 2 y 3 = padre + "--" + slugifyCategory(nombre) (lo que crearía la web) y slug sin acentos', () => {
  for (const n of TAXONOMIA) {
    assert.match(n.id, /^[a-z0-9-]+$/, `${n.id} no es un slug`);
    assert.equal(slugTaxonomia(n.nombre), slugifyCategory(n.nombre), 'la réplica del slug difiere de categories.ts');
    if (n.nivel > 1) {
      assert.equal(n.id, `${n.padre}--${slugifyCategory(n.nombre)}`);
      assert.equal(idWebSiSeCreaPorNombre(n), n.id);
    }
  }
});

test('cada raíz tiene subcategorías y ninguna subcategoría está vacía de sinónimos', () => {
  for (const r of RAICES_APROBADAS) assert.ok(TAXONOMIA.some((n) => n.padre === r), `${r} sin subcategorías`);
  for (const n of TAXONOMIA.filter((x) => x.nivel >= 2)) {
    const tieneHijos = TAXONOMIA.some((x) => x.padre === n.id);
    assert.ok((n.sinonimos?.length ?? 0) > 0 || tieneHijos, `${n.id} no tiene sinónimos ni familias`);
  }
});

test('el legado cubre las 11 categorías actuales de producción y cada una apunta a un único nodo', () => {
  assert.equal(CATEGORIAS_LEGADO.length, 11);
  const vistos = new Map();
  for (const n of TAXONOMIA) for (const l of n.legado ?? []) { assert.ok(!vistos.has(l), `${l} mapeado dos veces`); vistos.set(l, n.id); }
  for (const l of CATEGORIAS_LEGADO) assert.ok(nodoPorLegado(l), `${l} sin destino`);
  assert.equal(nodoPorLegado('informatica--portatiles').id, 'electronica-tecnologia--portatiles-y-sobremesa');
  assert.equal(nodoPorLegado('hogar--calefaccion').id, 'electrodomesticos--climatizacion');
  assert.equal(nodoPorLegado('sonido').id, 'electronica-tecnologia--audio-y-sonido');
  assert.equal(nodoPorLegado('movilidad').id, 'motor-movilidad');
  assert.equal(nodoPorLegado('herramientas-bricolaje').id, 'jardin-bricolaje-herramientas');
});

test('un mismo sinónimo nunca apunta a dos ramas distintas (ni a una rama y a un tema fuera de la taxonomía)', () => {
  const ramas = new Map();
  const anotar = (s, rama) => { const k = tokenizar(s).join(' '); if (!ramas.has(k)) ramas.set(k, new Set()); ramas.get(k).add(rama); };
  for (const n of TAXONOMIA) { const r = rutaDe(n.id)[0].id; anotar(n.nombre, r); for (const s of n.sinonimos ?? []) anotar(s, r); }
  for (const [id, lista] of Object.entries(SINONIMOS_SOLO_ORIGEN)) { assert.ok(nodoPorId(id), `solo-origen: ${id} no existe`); for (const s of lista) anotar(s, rutaDe(id)[0].id); }
  for (const t of FUERA_DE_TAXONOMIA) { anotar(t.nombre, `fuera:${t.id}`); for (const s of t.sinonimos) anotar(s, `fuera:${t.id}`); }
  const ambiguos = [...ramas].filter(([, v]) => v.size > 1).map(([k, v]) => `${k} → ${[...v].join(' / ')}`);
  assert.deepEqual(ambiguos, []);
});

test('sinónimos multilingües presentes (es/en/de/fr/it) en ramas clave', () => {
  const sin = (id) => (nodoPorId(id)?.sinonimos ?? []).map((s) => tokenizar(s).join(' '));
  const asp = sin('electrodomesticos--aspiradoras');
  for (const s of ['aspiradora', 'vacuum cleaner', 'staubsauger', 'aspirateur', 'aspirapolvere']) assert.ok(asp.includes(s), `aspiradoras sin «${s}»`);
  const tecl = sin('electronica-tecnologia--monitores-y-perifericos--teclados-y-ratones');
  for (const s of ['teclado', 'keyboard', 'tastatur', 'clavier', 'tastiera']) assert.ok(tecl.includes(s), `teclados sin «${s}»`);
  const aur = sin('electronica-tecnologia--audio-y-sonido--auriculares');
  for (const s of ['auriculares', 'headphones', 'kopfhorer', 'ecouteurs', 'cuffie']) assert.ok(aur.includes(s), `auriculares sin «${s}»`);
});
