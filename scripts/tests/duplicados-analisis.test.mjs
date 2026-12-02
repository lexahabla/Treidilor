// Duplicados históricos (equipo A): clasificación en 4 clases, protección de fichas de lotes (V4),
// URLs genéricas descartadas, simulación con reversión exacta y coherencia con catalogRepair «duplicate-offer».
// Datos SINTÉTICOS (dominios .invalid / ids inventados). Nada toca datos reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { analizarDuplicados, simularCorreccion, idsDeLotes, skuDeFicha, urlCanonica, esUrlGenerica, CAMPO_DUPLICADO_DE } from '../../src/lib/abastecimiento/duplicados.ts';
import { planRepairs, applyRollback } from '../../src/lib/catalogRepair.ts';

const AFF = 'https://s.click.aliexpress.com/s/SINTETICO';
const npi = (sku) => `6%40dis%21EUR%213.87%213.59%21%21%21%40traza%21${sku}%21affd%21%21%21%211%210%21`;
const ae = (id, sid, over = {}) => ({
  id,
  title: `Ficha ${id}`,
  description: `Descripción ${id}`,
  price: 3.59,
  image: `https://img.invalid/${sid}.jpg`,
  category: 'Electrónica y tecnología',
  category_id: 'electronica-tecnologia',
  subcategory_id: 'electronica-tecnologia--accesorios-electronicos',
  merchant: 'aliexpress',
  affiliateUrl: AFF,
  buyNowUrl: `https://es.aliexpress.com/item/${sid}.html?pdp_npi=${npi('12000000000000001')}`,
  sourceId: sid,
  fulfillmentProvider: 'Tienda Sintética',
  pros: [],
  cons: [],
  priceHistory: [{ date: '2026-11-02', price: 3.59 }],
  ...over,
});

const grupoDe = (informe, id) => informe.grupos.find((g) => g.ids.includes(id) && (g.criterio === 'source-id' || g.criterio === 'url-canonica'));

test('clase 1: mismo anuncio, misma tienda y mismo SKU importado varias veces (con y sin prefijo AE-)', () => {
  const productos = [
    ae('a1', '1005000000000001', { priceHistory: [{ date: '2026-11-02', price: 3.59 }, { date: '2026-11-05', price: 3.5 }] }),
    ae('a2', 'AE-1005000000000001', { title: 'Ficha a2 pack 1/3/5 unidades' }),
    ae('a3', '1005000000000001', { network: 'aliexpress' }),
    ae('otro', '1005000000000099', { alternative_product_ids: ['a2', 'a3'] }),
  ];
  const inf = analizarDuplicados(productos);
  const g = grupoDe(inf, 'a1');
  assert.equal(g.clase, 1);
  assert.deepEqual([...g.ids].sort(), ['a1', 'a2', 'a3']);
  assert.equal(g.propuesta.accion, 'redirigir-a-canonica');
  assert.equal(g.propuesta.secundarias.length, 2);
  assert.ok(g.justificacion.some((j) => /mismo SKU/.test(j)));
  assert.ok(g.justificacion.some((j) => /pack/.test(j)), 'el pack en el título con el mismo SKU no lo convierte en variante');
  assert.equal(g.propuesta.redirecciones.length, 2);
  assert.ok(g.propuesta.requiereCambioWeb, 'la web no tiene 301 por ficha: se describe el cambio mínimo');
});

test('clase 2: mismo anuncio vendido por tiendas distintas (o por redes distintas) → ofertas vinculadas, sin fusión', () => {
  const productos = [
    ae('t1', '1005000000000002', { extra: { Tienda: 'Tienda Uno', 'ID tienda': '111' } }),
    ae('t2', '1005000000000002', { extra: { Tienda: 'Tienda Dos', 'ID tienda': '222' } }),
    { ...ae('ebay1', 'v1|300000000001|0'), network: 'ebay', merchant: 'ebay', buyNowUrl: 'https://www.ebay.invalid/itm/300000000001', affiliateUrl: 'https://www.ebay.invalid/itm/300000000001?campid=1' },
    { ...ae('amz1', '300000000001'), network: 'amazon', merchant: 'Amazon', buyNowUrl: 'https://www.amazon.invalid/dp/300000000001' },
  ];
  const inf = analizarDuplicados(productos);
  const g = grupoDe(inf, 't1');
  assert.equal(g.clase, 2);
  assert.equal(g.propuesta.accion, 'ofertas-vinculadas');
  assert.deepEqual(g.propuesta.secundarias, []);
  assert.equal(grupoDe(inf, 'ebay1').clase, 2, 'mismo id en eBay y en otra red: redes distintas');
});

test('clase 3: mismo anuncio y tienda con SKU o atributos de variante distintos → grupo de variantes', () => {
  const sid = '1005000000000003';
  const productos = [
    ae('v1', sid, { buyNowUrl: `https://es.aliexpress.com/item/${sid}.html?pdp_npi=${npi('12000000000000031')}` }),
    ae('v2', sid, { buyNowUrl: `https://es.aliexpress.com/item/${sid}.html?pdp_npi=${npi('12000000000000032')}` }),
    ae('c1', '1005000000000004', { buyNowUrl: undefined, extra: { variantAttributes: { color: 'negro' } } }),
    ae('c2', '1005000000000004', { buyNowUrl: undefined, extra: { variantAttributes: { color: 'blanco' } } }),
  ];
  const inf = analizarDuplicados(productos);
  assert.equal(grupoDe(inf, 'v1').clase, 3);
  assert.equal(grupoDe(inf, 'c1').clase, 3);
  assert.equal(grupoDe(inf, 'v1').propuesta.accion, 'grupo-de-variantes');
  assert.equal(skuDeFicha(productos[0]), 'ae-sku:12000000000000031');
  assert.equal(skuDeFicha({ sourceId: 'v1|123|456' }), 'ebay-var:456');
});

test('clase 4: título igual con anuncios distintos → sólo informe, ninguna acción; no se mezcla con grupos fuertes', () => {
  const productos = [
    ae('s1', '1005000000000005', { title: 'Cable USB-C carga rápida' }),
    ae('s2', '1005000000000006', { title: 'Cable USB-C carga rápida', price: 1.99 }),
  ];
  const inf = analizarDuplicados(productos);
  const g = inf.grupos.find((x) => x.criterio === 'titulo');
  assert.equal(g.clase, 4);
  assert.equal(g.propuesta.accion, 'ninguna');
  assert.equal(inf.grupos.filter((x) => x.criterio === 'source-id').length, 0);
  assert.equal(inf.resumen.fichasSecundarias, 0);
});

test('URL genérica (carrito de Amazon) compartida por anuncios distintos NO agrupa', () => {
  const cart = 'https://www.amazon.es/gp/aws/cart/add.html?ASIN.1=';
  const productos = [
    { ...ae('amzA', 'B000000001'), network: 'amazon', buyNowUrl: `${cart}B000000001` },
    { ...ae('amzB', 'B000000002'), network: 'amazon', buyNowUrl: `${cart}B000000002` },
  ];
  assert.ok(esUrlGenerica(urlCanonica(productos[0].buyNowUrl)));
  const inf = analizarDuplicados(productos);
  assert.equal(inf.grupos.filter((g) => g.criterio !== 'imagen' && g.criterio !== 'titulo').length, 0);
  assert.equal(inf.clavesDescartadas.length, 1);
});

test('V4: las fichas de un lote de abastecimiento únicas nunca aparecen; si coincidieran, nunca son secundarias', () => {
  const lotes = [{ clave: 'abast-sintetico', resultados: [{ clave: 'aliexpress:1005000000000777:ES', resultado: 'created', productId: 'v4-unica' }, { productId: 'v4-dup', resultado: 'created' }], cambios: [] }];
  const protegidos = idsDeLotes(lotes);
  assert.deepEqual(protegidos.sort(), ['v4-dup', 'v4-unica']);
  const productos = [
    ae('v4-unica', 'AE-1005000000000777', { network: 'aliexpress' }),
    ae('h1', '1005000000000008', { priceHistory: Array.from({ length: 30 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, price: 1 })) }),
    ae('v4-dup', 'AE-1005000000000008', { network: 'aliexpress' }),
  ];
  const inf = analizarDuplicados(productos, { protegidos });
  assert.ok(!inf.grupos.some((g) => g.ids.includes('v4-unica')), 'ficha V4 única: nunca señalada');
  const g = grupoDe(inf, 'h1');
  assert.equal(g.propuesta.canonica, 'v4-dup', 'una protegida en el grupo es la canónica');
  assert.ok(!inf.grupos.flatMap((x) => x.propuesta.secundarias).includes('v4-dup'));
  const sim = simularCorreccion(productos, inf);
  assert.equal(sim.products.find((p) => p.id === 'v4-unica'), productos[0], 'la ficha V4 queda idéntica (mismo objeto)');
  assert.equal(sim.products.find((p) => p.id === 'v4-dup'), productos[2], 'la ficha protegida canónica tampoco se modifica');
  assert.equal(sim.products.find((p) => p.id === 'h1').extra[CAMPO_DUPLICADO_DE], 'v4-dup');
});

test('simulación: marca secundarias sin borrar, une historial, reapunta alternativas y la reversión es exacta', () => {
  const productos = [
    ae('a1', '1005000000000001', { priceHistory: [{ date: '2026-11-02', price: 3.59 }, { date: '2026-11-05', price: 3.5 }], alternative_product_ids: ['a2'] }),
    ae('a2', '1005000000000001', { priceHistory: [{ date: '2026-11-03', price: 3.6 }] }),
    ae('otro', '1005000000000099', { alternative_product_ids: ['a2', 'a1'] }),
  ];
  const original = JSON.parse(JSON.stringify(productos));
  const inf = analizarDuplicados(productos);
  const g = grupoDe(inf, 'a1');
  const sim = simularCorreccion(productos, inf);
  assert.equal(sim.products.length, productos.length, 'no se borra ninguna ficha');
  const canon = sim.products.find((p) => p.id === g.propuesta.canonica);
  const sec = sim.products.find((p) => p.id === g.propuesta.secundarias[0]);
  assert.equal(sec.extra[CAMPO_DUPLICADO_DE], canon.id);
  assert.deepEqual(canon.priceHistory.map((p) => p.date), ['2026-11-02', '2026-11-03', '2026-11-05']);
  assert.deepEqual(sim.products.find((p) => p.id === 'otro').alternative_product_ids, [canon.id]);
  assert.deepEqual(productos, original, 'la entrada no se muta');
  assert.deepEqual(applyRollback(sim.products, sim.rollback), original, 'reversión exacta con catalogRepair.applyRollback');
});

test('catalogRepair «duplicate-offer»: ficha sin network y ficha con network del MISMO anuncio forman un solo grupo', () => {
  const productos = [ae('x1', '1005000000000010'), ae('x2', 'AE-1005000000000010', { network: 'aliexpress' }), ae('x3', '1005000000000011')];
  const plan = planRepairs(productos);
  const dup = plan.items.filter((i) => i.kind === 'duplicate-offer');
  assert.deepEqual(dup.map((i) => i.id).sort(), ['x1', 'x2']);
  assert.ok(dup.every((i) => Object.keys(i.patch).length === 0), 'sigue siendo sólo informe');
});

test('CLI: rechaza una salida dentro del repositorio y escribe informe + simulación en una carpeta temporal', () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'dup-datos-'));
  const salida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dup-salida-')), 'out');
  const productos = [ae('a1', '1005000000000001'), ae('a2', '1005000000000001'), ae('u', '1005000000000002')];
  fs.writeFileSync(path.join(datos, 'products.json'), JSON.stringify(productos, null, 2));
  const antes = fs.readFileSync(path.join(datos, 'products.json'), 'utf8');
  const repo = path.resolve(import.meta.dirname, '..', '..');
  const run = (extra) => spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', 'scripts/duplicados-analizar.mjs', '--datos', datos, ...extra], { cwd: repo, encoding: 'utf8' });
  const malo = run(['--salida', path.join(repo, 'tmp-no-debe-existir')]);
  assert.equal(malo.status, 1);
  assert.ok(!fs.existsSync(path.join(repo, 'tmp-no-debe-existir')));
  const ok = run(['--salida', salida, '--simular']);
  assert.equal(ok.status, 0, ok.stderr);
  const inf = JSON.parse(fs.readFileSync(path.join(salida, 'duplicados-informe.json'), 'utf8'));
  assert.equal(inf.resumen.clase1, 1);
  assert.equal(inf.simulacion.reversionExacta, true);
  assert.equal(inf.coherencia.iguales, true);
  assert.equal(fs.readFileSync(path.join(datos, 'products.json'), 'utf8'), antes, 'los datos de entrada no cambian');
  assert.ok(!fs.readFileSync(path.join(salida, 'duplicados-resumen.txt'), 'utf8').includes(AFF), 'no se imprime el enlace de afiliado');
  fs.rmSync(datos, { recursive: true, force: true });
  fs.rmSync(path.dirname(salida), { recursive: true, force: true });
});
