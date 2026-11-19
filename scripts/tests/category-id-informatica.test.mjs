// Regresión · el id real de la categoría raíz es `informatica` (commit 1f34707 «align local categories with production - id/slug informatica»). El id antiguo
// `informatica-oficina` seguía en reglas que, por no coincidir con ninguna categoría, NUNCA se aplicaban (regla prioritaria de asignación, mapa de subcategorías, raíz de reserva).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-catid-');
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { DEFAULT_CATEGORIES, suggestCategoryStrictIn } = await import('../../src/lib/categories.ts');
const { ROOT_SUBCATEGORIES } = await import('../../src/lib/pipeline/config.ts');
const roots = DEFAULT_CATEGORIES.filter((c) => !c.parentId);

test('REGLA PRIORITARIA · un teclado gaming va a informática (la regla obligatoria manda sobre la puntuación de palabras clave)', () => {
  assert.equal(suggestCategoryStrictIn('Teclado mecánico gaming RGB', roots)?.id, 'informatica');
  assert.equal(suggestCategoryStrictIn('Monitor 27 pulgadas', roots)?.id, 'informatica');
});

test('MAPA DE SUBCATEGORÍAS · todas sus claves son ids de categorías raíz reales y la informática tiene su lista', () => {
  const ids = new Set(roots.map((c) => c.id));
  for (const k of Object.keys(ROOT_SUBCATEGORIES)) assert.ok(ids.has(k), `la clave «${k}» no es una categoría raíz`);
  assert.ok(ROOT_SUBCATEGORIES.informatica?.includes('Portátiles'));
});

test('SIN RESTOS · ningún código fuente de `src/` usa ya el id antiguo `informatica-oficina`', () => {
  const hallazgos = [];
  const recorrer = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) recorrer(p); else if (/\.(ts|mjs|astro|json)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('informatica-oficina')) hallazgos.push(path.relative(RAIZ, p)); } };
  recorrer(path.join(RAIZ, 'src'));
  assert.deepEqual(hallazgos, []);
});
