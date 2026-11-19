// X03 · seguridad ESTÁTICA de la prueba automatizada con n8n local (`scripts/automation/prueba-n8n-propuestas.mjs`): solo workflows locales, comprueba el aislamiento antes de nada, no escribe
// tokens en disco, neutraliza la credencial de ensayo, no usa nombres ni hosts de producción y documenta cómo se ejecuta. La ejecución real (Docker) se registra en la batería.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ruta = path.join(RAIZ, 'scripts', 'automation', 'prueba-n8n-propuestas.mjs');
const src = fs.readFileSync(ruta, 'utf8'); const codigo = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('AISLAMIENTO PRIMERO · comprueba el aislamiento real antes de importar o ejecutar, solo admite el workflow local y el contenedor de pruebas, y falla sin Docker', () => {
  assert.ok(codigo.indexOf('comprobar-aislamiento.mjs') < codigo.indexOf("'import:workflow'"), 'el aislamiento se comprueba antes de importar');
  assert.ok(codigo.includes('\\(local\\)'), 'solo admite workflows «(local)»'); assert.match(codigo, /producci\[oó\]n/); assert.match(codigo, /propuestas-entregar\.local\.json/); assert.match(codigo, /treidilor-n8n-pruebas/);
  assert.doesNotMatch(codigo, /treidilor\.com|tradylor\.com|\.produccion\./i); assert.doesNotMatch(codigo, /n8n-nodes-base\.scheduleTrigger|activate|publish/i);
  const sinArgs = spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', ruta], { cwd: RAIZ, encoding: 'utf8' }); assert.equal(sinArgs.status, 2); assert.match(sinArgs.stderr, /Uso:/);
});

test('SIN SECRETOS EN DISCO · los tokens solo viven en memoria; las credenciales entran por un archivo temporal 0600 que se borra y la de ensayo se neutraliza al terminar', () => {
  const destinos = [...codigo.matchAll(/writeFileSync\(([^,]+),/g)].map((m) => m[1].trim()); for (const d of destinos) assert.match(d, /^(path\.join\(datos|path\.join\(tmp|f$)/, `escritura inesperada en ${d}`);
  assert.match(codigo, /mode: 0o600/); assert.match(codigo, /rmSync\(c, \{ recursive: true, force: true \}\)/); assert.match(codigo, /'REVOCADO'/);
  assert.match(codigo, /finally \{[\s\S]*credencial\(null, 'REVOCADO'\)/, 'la credencial se neutraliza siempre, incluso tras un fallo');
  assert.doesNotMatch(src, /tai_[0-9a-f]{16}_[A-Za-z0-9_-]{43}/, 'sin tokens literales');
  assert.match(codigo, /startsWith\(RAIZ\.toLowerCase\(\) \+ path\.sep\)/, 'la carpeta de trabajo no puede estar en el repositorio');
});

test('COBERTURA DECLARADA · el script comprueba alta, idempotencia, 403, 401, 429 sin reintentos, reintentos ante caída, cola sin aplicar y catálogo intacto', () => {
  for (const frag of ['201', '200', '403', '401', '429', 'detener === true', 'tiempos.length === 3', 'applied === false', "=== '[]'"]) assert.ok(codigo.includes(frag), `falta la comprobación «${frag}»`);
  assert.match(codigo, /429 sin reintentos automáticos/);
});
