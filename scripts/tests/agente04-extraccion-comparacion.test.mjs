// Agente 04 · extracción mínima (sin datos personales ni secretos), equivalencia con los diagnósticos y comparación de informes ex-16/ex-18. Todo sintético y en carpetas temporales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-a04ext-');
const X = await import('../extract-diagnostic-minimal.mjs');
const K = await import('../compare-informes-calidad.mjs');
const { DEFAULT_CATEGORIES } = await import('../../src/lib/categories.ts');
const { detectNetworkId } = await import('../../src/lib/productNetwork.ts');
const { priceStatusOf } = await import('../../src/lib/priceStatus.ts');
const { proposeCategories } = await import('../../src/lib/categoryProposals.ts');
const NOW = new Date('2026-11-19T12:00:00Z');
const iso = (d) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const SECRETOS = ['SECRETO-TAG-21', 'persona@ejemplo.com', '+34 600 123 456', 'TOKEN-INTERNO-ABC', 'COMISION-OCULTA', 'cliente-privado'];
const ficha = (i, over = {}) => ({
  id: `p${i}`, slug: `p${i}`, title: `Auriculares bluetooth ${i}`, title_short: `Auriculares ${i}`, brand: 'Sonic', merchant: 'Tienda', price: 20 + i, currency: 'EUR', inStock: true,
  description: `Auriculares con cancelación. Contacto: persona@ejemplo.com o +34 600 123 456 o https://tienda.example/x?tag=SECRETO-TAG-21`, image: 'https://img.example/a.jpg', gallery: ['https://img.example/b.jpg'],
  affiliateUrl: 'https://www.amazon.es/dp/B000000000?tag=SECRETO-TAG-21&th=1', buyNowUrl: 'https://www.amazon.es/gp/cart?asin=B000000000', asin: 'B000000000', commissionRate: 0.07, visits: 999, priceHistory: [{ date: iso(5), price: 25 }],
  pros: ['a'], cons: ['b'], verdict: 'cliente-privado', specs: { a: '1' }, fulfillmentProvider: 'x', ia_status: 'ok',
  lastPriceSync: iso(3), extra: { secreto: 'TOKEN-INTERNO-ABC', comision: 'COMISION-OCULTA', refresh: { lastVerifiedAt: iso(3), lastAttemptAt: iso(3), status: 'ok', failures: 0, extra: 'x' }, priceReading: { capturedAt: iso(3), capturedAtInferred: false, source: 'interno' }, scraperApiSource: { category: 'Electrónica > Auriculares', seller: { name: 'cliente-privado' } }, crossMerchant: { networks: ['amazon'] } }, ...over,
});

test('PROYECCIÓN · conserva solo lo necesario: ningún secreto, correo, teléfono, etiqueta de afiliado ni dato interno llega a la salida', () => {
  const r = X.extraer([ficha(1), ficha(2, { network: 'awin', affiliateUrl: 'https://tienda.example/p?awc=123_456&clickref=SECRETO-TAG-21' })]);
  const texto = JSON.stringify(r.productos);
  for (const s of SECRETOS) assert.ok(!texto.includes(s), `se filtró «${s}»`);
  assert.deepEqual(r.hallazgos, []);
  for (const k of ['commissionRate', 'visits', 'priceHistory', 'image', 'gallery', 'pros', 'cons', 'verdict', 'specs', 'fulfillmentProvider', 'ia_status', 'slug']) assert.ok(r.excluidos[k] >= 1, `no se excluyó ${k}`);
  assert.equal(r.productos[0].affiliateUrl, 'https://www.amazon.es/'); assert.equal(r.productos[0].asin, 'presente');
  assert.equal(r.productos[1].affiliateUrl, 'https://tienda.example/?awc=1', 'solo el NOMBRE del marcador de red, sin valores ni etiquetas');
  assert.deepEqual(Object.keys(r.productos[0].extra).sort(), ['Sincronizado', 'crossMerchant', 'priceReading', 'refresh', 'rutasCategoria'].filter((k) => k in r.productos[0].extra).sort());
});

test('LISTA BLANCA · un campo nuevo o desconocido (incluso dentro de `extra`) no pasa', () => {
  const r = X.extraer([ficha(1, { campoFuturo: 'x', extra: { desconocido: { a: 1 }, refresh: { lastVerifiedAt: iso(1), status: 'ok', failures: 0, token: 'T' } } })]);
  assert.ok(!('campoFuturo' in r.productos[0])); assert.ok(r.excluidos.campoFuturo === 1); assert.deepEqual(r.productos[0].extra, { refresh: { lastVerifiedAt: iso(1), status: 'ok', failures: 0 } });
});

test('EQUIVALENCIA · red, estado de precio y propuesta de categoría salen IGUAL con la proyección que con la ficha completa', () => {
  const fichas = [ficha(1), ficha(2, { network: undefined, extra: undefined, affiliateUrl: 'https://www.ebay.es/itm/1' }), ficha(3, { category: undefined, extra: { refresh: { lastAttemptAt: iso(1), status: 'error', failures: 2, lastError: 'HTTP 503' }, scraperApiSource: { category: 'Electrónica > Cámaras > cámara reflex' } }, lastPriceSync: undefined, title: 'Producto X', title_short: 'X', description: '', brand: '', asin: '' }), ficha(4, { price: 0 })];
  const min = X.extraer(fichas).productos;
  for (let i = 0; i < fichas.length; i += 1) {
    assert.equal(detectNetworkId(min[i]), detectNetworkId(fichas[i]), `red ${fichas[i].id}`);
    const a = priceStatusOf(fichas[i], NOW); const b = priceStatusOf(min[i], NOW); assert.equal(b.state, a.state, `precio ${fichas[i].id}`); assert.equal(b.availability, a.availability);
  }
  const prop = (l) => proposeCategories(l, DEFAULT_CATEGORIES).map((x) => [x.id, x.confidence, x.proposal?.categoryId ?? null]);
  assert.deepEqual(prop(min), prop(fichas));
});

test('ABORTA · el escáner detecta formas de dato personal o secreto restantes y solo informa de campos, nunca de valores', () => {
  const h = X.escanearSalida([{ id: 'x', description: 'escríbeme a persona@ejemplo.com', extra: { a: ['llama al +34 600 123 456'] }, affiliateUrl: 'https://t.example/?tag=ABC' }]);
  assert.deepEqual(h.map((x) => x.tipo).sort(), ['correo', 'etiqueta_afiliado', 'telefono']);
  assert.ok(h.every((x) => !JSON.stringify(x).includes('persona@')));
});

test('EJECUCIÓN · escribe en una carpeta AISLADA fuera del repositorio, sin sobrescribir, con recuentos y sin valores; rechaza una salida dentro del repositorio', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tai-a04-')); const entrada = path.join(base, 'products.json'); fs.writeFileSync(entrada, JSON.stringify([ficha(1), ficha(2)]));
  const dentro = path.join(path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..'), 'salida-no-permitida');
  assert.equal(X.main([entrada, '--out', dentro]), 2); assert.equal(fs.existsSync(dentro), false);
  const out = path.join(base, 'aislada'); const silencio = console.log; console.log = () => {};
  try { assert.equal(X.main([entrada, '--out', out]), 0); assert.throws(() => X.main([entrada, '--out', out]), /EEXIST/); } finally { console.log = silencio; }
  const inf = JSON.parse(fs.readFileSync(path.join(out, 'informe-extraccion.json'), 'utf8')); assert.equal(inf.productos, 2); assert.equal(inf.escaneo, 'sin_hallazgos'); assert.match(inf.entradaSha256, /^[0-9a-f]{64}$/);
  for (const f of ['products-min.json', 'informe-extraccion.json']) for (const s of SECRETOS) assert.ok(!fs.readFileSync(path.join(out, f), 'utf8').includes(s), `${f} contiene «${s}»`);
  fs.rmSync(base, { recursive: true, force: true });
});

test('ORIGEN · en un servidor sin repositorio (script en /opt/x/scripts) la salida en una carpeta ajena funciona; dentro de un proyecto con package.json se rechaza', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tai-a04o-')); fs.mkdirSync(path.join(base, 'proyecto'), { recursive: true }); fs.writeFileSync(path.join(base, 'proyecto', 'package.json'), '{}');
  assert.equal(X.enRepositorio(path.join(base, 'proyecto', 'sub', 'salida')), true); assert.equal(X.enRepositorio(path.join(base, 'salida-libre')), false);
  fs.rmSync(base, { recursive: true, force: true });
});

test('MODO ORIGEN · el script entra por stdin y devuelve el JSON mínimo por stdout sin crear ningún archivo', async () => {
  const { spawnSync } = await import('node:child_process');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tai-a04s-')); const entrada = path.join(base, 'products.json'); fs.writeFileSync(entrada, JSON.stringify([ficha(1)]));
  const script = fs.readFileSync(new URL('../extract-diagnostic-minimal.mjs', import.meta.url), 'utf8');
  const antes = fs.readdirSync(base).sort();
  const r = spawnSync(process.execPath, ['--input-type=module', '-', entrada, '--out', '-'], { input: script, encoding: 'utf8', cwd: base });
  assert.equal(r.status, 0, r.stderr); const sal = JSON.parse(r.stdout); assert.equal(sal.productos.length, 1);
  for (const s of SECRETOS) assert.ok(!r.stdout.includes(s) && !r.stderr.includes(s), `se filtró «${s}»`);
  assert.match(r.stderr, /Extraídas 1 fichas/); assert.deepEqual(fs.readdirSync(base).sort(), antes, 'no se creó ningún archivo');
  fs.rmSync(base, { recursive: true, force: true });
});

const inc = (codigo, id, certeza = 'advertencia') => ({ codigo, certeza, area: 'ficha', producto: { id } });
const informe = (incidencias, porRed, fecha) => ({ esquema: 'informe-calidad/1', agente: 'calidad-catalogo', generadoEn: fecha, resumen: { productos: 131, incidencias: { total: incidencias.length }, porRed }, incidencias });

test('COMPARACIÓN ex-16/ex-18 · persistentes, nuevas, resueltas, desglose por regla y red, y coherencia lista/resumen', () => {
  const a = informe([inc('sin_categoria', 'p1', 'confirmado'), inc('captura_antigua', 'p2'), inc('captura_antigua', 'p3')], { '~': 3 }, '2026-11-13T10:00:00Z');
  const b = informe([inc('sin_categoria', 'p1', 'confirmado'), inc('captura_antigua', 'p2'), inc('comercio_malformado', 'p9', 'confirmado')], { '~': 2, amazon: 1 }, '2026-11-14T10:00:00Z');
  const c = K.compararInformes(a, b);
  assert.deepEqual([c.seguimiento.persistentes, c.seguimiento.nuevas, c.seguimiento.resueltas], [2, 1, 1]);
  assert.deepEqual(c.porRegla.find((r) => r.regla === 'captura_antigua'), { regla: 'captura_antigua', anterior: 2, posterior: 1 });
  assert.deepEqual(c.porRed.find((r) => r.red === '~'), { red: '~', anterior: 3, posterior: 2 });
  assert.ok(c.coherencia.every((x) => x.coincide)); assert.match(K.aMarkdown(c), /## Por regla/);
});

test('COMPARACIÓN · rechaza lo que no es un informe completo (sin detalle no hay desglose por producto)', () => {
  assert.throws(() => K.compararInformes({ esquema: 'otro' }, informe([], {}, 'x')), /no es un informe-calidad\/1/);
  assert.throws(() => K.compararInformes(informe([], {}, 'x'), { esquema: 'informe-calidad/1', agente: 'calidad-catalogo', resumen: {} }), /informe resumido/);
});
