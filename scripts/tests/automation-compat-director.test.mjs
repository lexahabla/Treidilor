// X05 · compatibilidad Director/Auditor: los contratos existentes NO cambian con la cola, el panel, la aplicación simulada y las rutas v2; los alcances que el registro del Director declara
// existen; el Director sigue leyendo los informes 04/12 por su canal (sus propias pruebas del lector y del puente, ejecutadas en su árbol sin modificarlo); y no hay acoplamiento nuevo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-compat-');
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const raizDirector = [RAIZ, path.resolve(RAIZ, '..', '..')].find((r) => fs.existsSync(path.join(r, 'automation', 'director', 'registro-agentes.v1.json')));
const A = await import('../../src/lib/automationApi.ts');
const C = await import('../../src/lib/automationCatalog.ts');
const calidad = await import('../../automation/lib/calidadCatalogo.mjs');
const sin = !raizDirector && 'el árbol del Director no está disponible (tras fusionar las ramas estará en esta)';

test('CONTRATOS CONGELADOS · automation-catalog/1 conserva exactamente sus campos y sus esquemas; los informes de calidad mantienen su esquema', () => {
  const v1 = ['id', 'title', 'category', 'categoryId', 'subcategoryId', 'network', 'merchant', 'price', 'currency', 'declaredPreviousPrice', 'verifiedDiscount', 'stock', 'rating', 'reviewsCount', 'ratingFlag', 'image', 'descriptionLength', 'hasAffiliateLink', 'capturedAt', 'verifiedAt', 'addedAt'];
  const claves = Object.keys(C.projectProduct({ id: 'p1', title: 'T', price: 10, merchant: 'M', affiliateUrl: 'https://a.example/' }));
  for (const c of calidad.CAMPOS_CONTRATO) assert.ok(claves.includes(c), `falta ${c} del contrato`);
  assert.deepEqual([...claves].sort(), [...new Set([...v1])].sort().filter((k) => claves.includes(k)), 'sin campos nuevos ni perdidos respecto a la lista congelada');
  assert.ok(claves.every((k) => v1.includes(k)), `campo no previsto en v1: ${claves.filter((k) => !v1.includes(k)).join(',')}`);
  assert.equal(calidad.ESQUEMA_INFORME_CALIDAD, 'informe-calidad/1'); assert.equal(calidad.AGENTE_CALIDAD, 'calidad-catalogo');
});

test('ALCANCES · todo alcance que declara el registro del Director existe en la API; `catalog:read` (lo que consumen 04/12) no ganó ni perdió nada y no concede otros', { skip: sin }, () => {
  const reg = JSON.parse(fs.readFileSync(path.join(raizDirector, 'automation', 'director', 'registro-agentes.v1.json'), 'utf8'));
  const usados = [...new Set(reg.capacidades.flatMap((c) => c.alcances ?? []))].sort();
  assert.deepEqual(usados, ['analytics:read', 'catalog:read', 'proposals:create']); for (const s of usados) assert.ok(A.AUTOMATION_SCOPES.includes(s), `el registro usa «${s}» y la API no lo tiene`);
  const c = A.createClient({ name: 'lector-04', scopes: ['catalog:read'] }); assert.equal(c.ok, true); assert.deepEqual(c.client.scopes, ['catalog:read']);
  assert.equal(A.createClient({ name: 'mezcla', scopes: ['catalog:read', 'proposals:create'] }).code, 'alcance_exclusivo', 'leer el catálogo nunca concede proponer');
});

test('ACOPLAMIENTO · el Director no referencia las rutas ni los módulos nuevos, y los módulos nuevos no importan nada del Director', { skip: sin }, () => {
  const rec = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'tests' && e.name !== 'node_modules') rec(p, out); } else if (/\.(mjs|ts|json)$/.test(e.name)) out.push(p); } return out; };
  for (const f of rec(path.join(raizDirector, 'automation', 'director'))) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /automationProposals|automationApply|api\/automation\/v[12]\/(proposals|analytics|portada|import)|AUTOMATION_(PROPOSALS|APPLY|READ_V2|IMPORT_SIMULATE)_ENABLED/, path.relative(raizDirector, f));
  for (const f of ['src/lib/automationProposals.ts', 'src/lib/automationApply.ts', 'src/lib/automationRoute.ts', 'src/lib/automationReads.ts', 'src/lib/automationCatalogV2.ts', 'automation/lib/propuestasDesdeInforme.mjs']) assert.doesNotMatch(fs.readFileSync(path.join(RAIZ, f), 'utf8'), /automation\/director|\.\.\/director|\.\/director/, `${f} importa del Director`);
});

test('COMUNICACIÓN DIRECTOR ↔ AUDITOR · el esquema de informe de los agentes se mantiene y el Director sigue leyendo 04/12 por su canal (pruebas del lector, del puente y del lector de producción, sin modificar su árbol)', { skip: sin }, async () => {
  const proto = await import(pathToFileURL(path.join(raizDirector, 'automation', 'director', 'protocolo.mjs')).href); assert.equal(proto.ESQUEMA_INFORME_AGENTE, 'informe-agente/1');
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'automation/director/tests/f1-3-lectores.test.mjs', 'automation/director/tests/f17-puente.test.mjs', 'automation/director/tests/f20-lector-produccion.test.mjs'], { cwd: raizDirector, encoding: 'utf8', timeout: 240000, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')) });
  const pasan = /^# pass (\d+)/m.exec(r.stdout)?.[1]; const fallan = /^# fail (\d+)/m.exec(r.stdout)?.[1];
  assert.equal(r.status, 0, r.stdout.slice(-600)); assert.equal(fallan, '0'); assert.ok(Number(pasan) >= 40, `solo ${pasan} pruebas del canal del Director`);
});
