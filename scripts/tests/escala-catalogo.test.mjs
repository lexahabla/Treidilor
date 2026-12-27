// Lo que hace que la web aguante más fichas sin cambiar lo que enseña: mismo resultado con menos trabajo por visita.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escala-'));
process.env.TRADYLOR_DATA_DIR = process.env.DATA_DIR = dir;
process.env.EBAY_CAMPAIGN_ID = '5339000000';
const lib = (f) => import(new URL(`../../src/lib/${f}`, import.meta.url).href);
const { applyCatalogDiversity, getProductModelKey, getProductTypeKey } = await lib('catalogDiversity.ts');
const { productAttributes } = await lib('catalogFacets.ts');
const { estadoComercial, olvidarCacheComercial } = await lib('comercial/seleccion.ts');
const { validosPorCategoria } = await lib('categoriasComerciales.ts');
const { getCatalogProducts, invalidateCatalogCache } = await lib('catalog.ts');
const { withEbayCampaign } = await lib('purchaseUrl.ts');
const { formatDateEs } = await lib('commercialClaims.ts');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** La regla escrita de la forma más literal: por cada hueco, cinco búsquedas de más a menos exigente. */
function diversidadLiteral(productos, { rowSize = 4, pageSize = 40 } = {}) {
  const quedan = [...productos], out = []; let pagina = new Set();
  while (quedan.length) {
    const n = out.length; if (n && n % pageSize === 0) pagina = new Set();
    const prev = out[n - 1], fila = new Set(out.slice(n - (n % rowSize)).map(getProductModelKey));
    const m = getProductModelKey, noAnterior = (p) => !prev || m(p) !== m(prev), otroTipo = (p) => !prev || getProductTypeKey(p) !== getProductTypeKey(prev);
    const libre = (p) => !fila.has(m(p)) && noAnterior(p);
    const reglas = [(p) => libre(p) && !pagina.has(m(p)) && otroTipo(p), (p) => libre(p) && !pagina.has(m(p)), (p) => libre(p) && otroTipo(p), libre, noAnterior];
    let i = -1; for (const r of reglas) if ((i = quedan.findIndex(r)) >= 0) break;
    const [x] = quedan.splice(Math.max(0, i), 1); out.push(x); pagina.add(m(x));
  }
  return out;
}

test('la alternancia de productos da el mismo orden que la regla literal', () => {
  let s = 11; const azar = (n) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; };
  for (let c = 0; c < 400; c++) {
    const modelos = 1 + azar(25), tipos = 1 + azar(5);
    const lista = Array.from({ length: 1 + azar(70) }, (_, i) => ({ id: `p${i}`, sourceId: `m${azar(modelos)}`, category: `t${azar(tipos)}` }));
    const opc = { rowSize: 1 + azar(5), pageSize: 6 + azar(40) };
    assert.deepEqual(applyCatalogDiversity(lista, opc).map((p) => p.id), diversidadLiteral(lista, opc).map((p) => p.id), `caso ${c}`);
  }
});

test('10.000 fichas, todas del mismo tipo: la alternancia no se dispara', () => {
  const lista = Array.from({ length: 10_000 }, (_, i) => ({ id: `p${i}`, sourceId: `m${i % 3000}`, category: 'uno' }));
  const a = performance.now(); assert.equal(applyCatalogDiversity(lista).length, 10_000);
  assert.ok(performance.now() - a < 3000, 'la versión anterior crecía con el cuadrado');
});

const ficha = (i, x = {}) => ({
  id: `p${i}`, slug: `p${i}`, title: `Producto de prueba número ${i} con luz`, category: 'Hogar', category_id: 'hogar', image: `https://ae01.alicdn.com/kf/S${i}.jpg`,
  description: 'Una lámpara para la mesa con tres tonos de luz, base estable y un cable de un metro que se guarda dentro de la base cuando no se usa.',
  price: 20 + i, currency: 'EUR', inStock: true, merchant: 'Tienda', network: 'aliexpress', sourceId: `aliexpress:10050000000${i}`, affiliateUrl: `https://s.click.aliexpress.com/e/_a${i}`, link_status: 'active',
  extra: { refresh: { lastVerifiedAt: new Date().toISOString() }, importMeta: { importedAt: new Date().toISOString() } }, ...x,
});
const guardar = (l) => { fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(l)); invalidateCatalogCache(); };

test('la clasificación comercial se reutiliza entre visitas y se rehace al cambiar una ficha', () => {
  olvidarCacheComercial(); guardar([ficha(1), ficha(2)]);
  assert.notEqual(getCatalogProducts(), getCatalogProducts(), 'cada petición recibe su propia lista');
  const a = estadoComercial(); assert.equal(estadoComercial(), a, 'segunda visita: no se recalcula');
  assert.ok(a.orden.includes('p1'));
  guardar([ficha(1, { inStock: false }), ficha(2)]);
  const b = estadoComercial(); assert.notEqual(b, a); assert.ok(!b.orden.includes('p1'), 'una ficha agotada sale al momento');
  assert.notEqual(estadoComercial({ ahora: new Date(Date.now() + 11 * 60_000) }), b, 'a los 10 minutos se rehace');
});

test('los válidos por categoría se reutilizan un minuto y nunca con otras fichas', () => {
  guardar([ficha(1), ficha(2)]); const a = validosPorCategoria(); assert.equal(validosPorCategoria(), a);
  guardar([ficha(1)]); const b = validosPorCategoria(); assert.notEqual(b, a);
  assert.equal(b.get('hogar')?.validos, 1);
  assert.notEqual(validosPorCategoria(undefined, undefined, new Date()), validosPorCategoria(undefined, undefined, new Date()), 'con una fecha dada se calcula siempre');
});

test('los atributos de una ficha se calculan una vez, y otra si la ficha es nueva', () => {
  const p = ficha(3, { specs: { Color: 'Negro' } });
  assert.deepEqual(productAttributes(p), productAttributes(p));
  const q = { ...p, specs: { Color: 'Rojo' } };
  assert.notDeepEqual(productAttributes(q), productAttributes(p));
});

test('fecha y campaña de eBay, igual que antes', () => {
  assert.equal(formatDateEs('2026-12-27T23:30:00Z'), '28/12/2026'); assert.equal(formatDateEs('nada'), '');
  assert.equal(new URL(withEbayCampaign('https://www.ebay.es/itm/123456789012')).searchParams.get('campid'), '5339000000');
  for (const u of ['https://s.click.aliexpress.com/e/_a1', 'https://www.ebay.es/itm/123456789012?campid=1', 'nada']) assert.equal(withEbayCampaign(u), u);
});
