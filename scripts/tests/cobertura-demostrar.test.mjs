// El diagnóstico de cobertura cuadra sus sumas, no cuenta de más y no toca los datos de origen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('déficit = objetivo × subcategorías − lo que cuenta; el sobrante y lo no apto no tapan huecos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-cob-demo-'));
  const ahora = '2026-12-27T12:00:00.000Z'; const sub = 'electronica-tecnologia--audio-y-sonido'; const vecina = 'electronica-tecnologia--tablets';
  const ficha = (i, mas = {}) => ({ id: `p${i}`, slug: `p${i}`, title: `Auriculares inalámbricos modelo ${i}`, description: 'Auriculares inalámbricos con buena autonomía, estuche de carga y controles táctiles para el uso diario en casa.', price: 20, currency: 'EUR',
    image: 'https://img.invalid/a.jpg', gallery: [], category: 'electronica-tecnologia', category_id: 'electronica-tecnologia', subcategory_id: sub, merchant: 'AliExpress', network: 'aliexpress', sourceId: `100500100000000${i}`,
    affiliateUrl: `https://s.click.aliexpress.com/e/_x${i}`, inStock: true, link_status: 'active', lastPriceSync: ahora, specs: {}, pros: [], cons: [], ...mas });
  const cand = (i, s, mas = {}) => ({ clave: `aliexpress:100500200000000${i}:ES`, red: 'aliexpress', mercado: 'ES', moneda: 'EUR', comercio: `Tienda ${i}`, sourceId: `100500200000000${i}`, titulo: `Producto de prueba número ${i}`, precio: 25, precioOriginal: null,
    enlaceAfiliado: `https://s.click.aliexpress.com/e/_c${i}`, imagen: 'https://img.invalid/c.jpg', atributos: {}, clasificacion: { categoriaId: 'electronica-tecnologia', subcategoriaId: s, confianza: 'segura' }, envioAMercado: true, disponible: null, verificacion: null, origen: { archivo: 'x', sincronizadoEn: ahora }, estado: 'valido', motivos: [], ...mas });
  const datos = {
    'products.json': [1, 2, 3, 4].map((i) => ficha(i)).concat(ficha(5, { sourceId: '1005001000000001' }), ficha(6, { link_status: 'broken' }), ficha(7, { retirado: true })),
    'categories.json': [{ id: 'electronica-tecnologia', name: 'Electrónica', slug: 'electronica-tecnologia', icon: '', keywords: [], parentId: null }, { id: sub, name: 'Audio', slug: sub, icon: '', keywords: [], parentId: 'electronica-tecnologia' }],
    'abastecimiento-candidatos.json': { generadoEn: ahora, candidatos: [cand(1, vecina), cand(2, vecina), cand(3, sub), cand(4, vecina, { estado: 'descartado', motivos: ['sin_stock'] })] },
  };
  for (const [f, v] of Object.entries(datos)) fs.writeFileSync(path.join(dir, f), JSON.stringify(v));
  const antes = Object.keys(datos).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join();
  const salida = path.join(os.tmpdir(), `${path.basename(dir)}.json`);
  const r = spawnSync(process.execPath, ['--experimental-transform-types', '--no-warnings', '--import', './scripts/register-ts.mjs', 'scripts/cobertura-demostrar.mjs', '--datos', dir, '--salida', salida, '--objetivo', '3', '--ahora', ahora], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout.slice(0, 800));
  const j = JSON.parse(fs.readFileSync(salida, 'utf8'));
  const n = j.taxonomia.arbol.nivel2;
  assert.equal(j.fichas.retiradas, 1);
  assert.equal(j.fichas.validasUnicasEnSubcategoria, 4, 'el anuncio repetido, el enlace roto y la retirada no suman');
  assert.equal(j.fichas.validasRepetidas, 1);
  assert.deepEqual(j.deficit.arbol, { subcategorias: n, necesario: 3 * n, validos: 4, cuentan: 3, sobran: 1, deficit: 3 * n - 3, completas: 1 });
  assert.equal(j.deficit.web.deficit, 0);
  assert.equal(j.reserva.escenarios.admisibles.candidatos, 3);
  assert.equal(j.reserva.escenarios.admisibles.cubren, 2, 'el candidato de una subcategoría completa no tapa ningún hueco');
  assert.equal(j.reserva.escenarios.publicablesYa.cubren, 0, 'sin verificación comercial nada es publicable');
  assert.equal(Object.keys(datos).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join(), antes);
  assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(datos).sort());
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(salida, { force: true });
});
