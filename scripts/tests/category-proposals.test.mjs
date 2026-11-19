// C1 del Agente 04 · propuestas de categoría para fichas SIN categoría: solo lectura, sin inventar categorías, con confianza y casos ambiguos explícitos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-catprop-');
const { DEFAULT_CATEGORIES } = await import('../../src/lib/categories.ts');
const { proposeCategories, summarizeProposals } = await import('../../src/lib/categoryProposals.ts');
const SUBS = [
  { id: 'audio-auriculares', name: 'Auriculares', slug: 'auriculares', icon: '', keywords: ['auriculares', 'earbuds', 'cascos'], parentId: 'audio-sonido' },
  { id: 'audio-altavoces', name: 'Altavoces', slug: 'altavoces', icon: '', keywords: ['altavoz', 'soundbar'], parentId: 'audio-sonido' },
];
const CATS = [...DEFAULT_CATEGORIES, ...SUBS];
const f = (id, title, over = {}) => ({ id, title, price: 10, ...over });
const get = (list, id) => list.find((x) => x.id === id);

test('NUNCA INVENTA · solo propone categorías raíz existentes, ignora fichas ya categorizadas y no modifica la entrada', () => {
  const input = [f('a', 'Auriculares bluetooth true wireless con cancelación', {}), f('b', 'Teclado mecánico', { category: 'Informatica' }), f('c', 'Cosa sin nombre 123')];
  const copia = JSON.stringify(input);
  const r = proposeCategories(input, CATS);
  assert.deepEqual(r.map((x) => x.id), ['a', 'c'], 'la ficha b ya tiene categoría y no se toca');
  assert.equal(get(r, 'a').proposal.categoryId, 'audio-sonido'); assert.ok(CATS.some((c) => c.id === get(r, 'a').proposal.categoryId && !c.parentId));
  assert.equal(get(r, 'c').confidence, 'sin_evidencia'); assert.equal(get(r, 'c').proposal, null);
  assert.equal(JSON.stringify(input), copia);
});

test('CONFIANZA · ruta de categoría = alta; título claro = media/alta; una señal débil = baja', () => {
  const r = proposeCategories([
    f('ruta', 'Producto X', { extra: { scraperApiSource: { category: 'Electrónica > Cámaras y fotografía > cámara reflex' } } }),
    f('titulo', 'Smartwatch deportivo con pulsera inteligente y GPS'),
    f('debil', 'Soporte sin marca compatible con consola'),
  ], CATS);
  assert.equal(get(r, 'ruta').proposal.categoryId, 'fotografia-video'); assert.equal(get(r, 'ruta').confidence, 'alta');
  assert.equal(get(r, 'titulo').proposal.categoryId, 'smartwatches'); assert.ok(['media', 'alta'].includes(get(r, 'titulo').confidence));
  assert.equal(get(r, 'debil').proposal.categoryId, 'gaming'); assert.equal(get(r, 'debil').confidence, 'baja');
});

test('AMBIGUAS · empate entre categorías → sin propuesta y con candidatos; nada se decide', () => {
  const r = proposeCategories([f('amb', 'Funda para smartwatch y auriculares')], CATS);
  const x = r[0]; assert.equal(x.confidence, 'ambigua'); assert.equal(x.proposal, null); assert.ok(x.candidates.length >= 2);
});

test('MARCA · las fichas vecinas de la misma marca corroboran (suben un nivel) o contradicen (ambigua)', () => {
  const vecinas = ['v1', 'v2', 'v3'].map((id) => f(id, `Auriculares ${id}`, { brand: 'Sonic', category: 'Audio y Sonido', category_id: 'audio-sonido' }));
  const corrobora = proposeCategories([...vecinas, f('n', 'Altavoz portátil bluetooth', { brand: 'Sonic' })], CATS).find((x) => x.id === 'n');
  assert.equal(corrobora.proposal.categoryId, 'audio-sonido'); assert.equal(corrobora.confidence, 'media', 'empate «altavoz» (audio) / «portátil» (informática) resuelto por la marca, sin llegar a alta'); assert.ok(corrobora.evidence.some((e) => /marca «Sonic»/.test(e)));
  const contradice = proposeCategories([...vecinas, f('m', 'Teclado mecánico gaming', { brand: 'Sonic' })], CATS).find((x) => x.id === 'm');
  assert.equal(contradice.confidence, 'ambigua'); assert.equal(contradice.proposal, null); assert.ok(contradice.evidence.some((e) => /contradicción/.test(e)));
  const sinPeso = proposeCategories([f('o1', 'Auriculares', { brand: 'Una', category: 'Audio y Sonido', category_id: 'audio-sonido' }), f('o2', 'Producto raro', { brand: 'Una' })], CATS).find((x) => x.id === 'o2');
  assert.equal(sinPeso.confidence, 'sin_evidencia', 'con una sola vecina no se infiere por marca');
});

test('LÍMITES DE PALABRA · no acierta por sílabas dentro de otras palabras', () => {
  const r = proposeCategories([f('red', 'Network documentation notebook libreta de notas')], CATS)[0];
  assert.notEqual(r.proposal?.categoryId, 'audio-sonido', '«tw» dentro de «network» no es una palabra clave de audio');
});

test('SUBCATEGORÍA · solo si una ÚNICA subcategoría de la categoría ganadora gana con claridad', () => {
  const r = proposeCategories([f('s1', 'Auriculares inalámbricos earbuds'), f('s2', 'Altavoz y auriculares para fiesta')], CATS);
  assert.equal(get(r, 's1').proposal.subcategoryId, 'audio-auriculares');
  assert.equal(get(r, 's2').proposal.subcategoryId, null, 'empate entre subcategorías → no se propone ninguna');
});

test('RESUMEN Y DETERMINISMO · mismos datos, mismo resultado; el resumen cuenta cada nivel', () => {
  const lista = [f('a', 'Auriculares con cancelación'), f('b', 'Producto 1'), f('c', 'Funda para smartwatch y auriculares')];
  const r1 = proposeCategories(lista, CATS); const r2 = proposeCategories(lista, CATS);
  assert.deepEqual(r1, r2);
  const s = summarizeProposals(r1); assert.equal(s.sin_evidencia, 1); assert.equal(s.ambigua, 1); assert.equal(Object.values(s).reduce((a, b) => a + b, 0), 3);
});
