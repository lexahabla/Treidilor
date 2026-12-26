// El ciclo comercial consulta la Creators API, pero no guarda su contenido mientras la puerta del catálogo esté cerrada (Licencia §2(e) y §2(h)).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-amazon-borradores-');
process.env.CATALOG_DISCOVERY_ENABLED = 'true';
for (const k of ['AMAZON_CREATORS_CATALOGO', 'AMAZON_CREATORS_APROBACION_ESCRITA']) delete process.env[k];
const M = await import('../../src/lib/comercio/motor.ts');
const { nodoPorId, RAICES_APROBADAS } = await import('../../src/lib/taxonomia/arbol.ts');
const AHORA = new Date('2026-12-27T04:07:00Z');

const ali = (n, fecha) => ({
  network: 'aliexpress', externalId: String(1005002000000000 + n), affiliateUrl: `https://s.click.aliexpress.com/e/_k${n}`, directUrl: `https://es.aliexpress.com/item/${1005002000000000 + n}.html`,
  title: `Auriculares bluetooth deportivos modelo Z${n}`, description: 'Auriculares', price: 20 + (n % 50), originalPrice: 90, currency: 'EUR', inStock: true, availability: 'in_stock',
  mainImage: `https://ae01.alicdn.com/kf/${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`, merchantId: `t${n}`, category: 'Audio', rating: 4.6, reviewCount: 30, syncedAt: fecha, firstSeenAt: fecha,
});
const deAmazon = (asin) => ({ network: 'amazon', externalId: asin, title: `CONTENIDO-AMAZON ${asin}`, affiliateUrl: `https://www.amazon.es/dp/${asin}?tag=tradylor-21`, price: 59.49, currency: 'EUR', availability: 'in_stock', mainImage: `https://m.media-amazon.com/images/I/${asin}.jpg`, merchantName: 'Amazon.es', syncedAt: AHORA.toISOString() });

async function ciclo(cuantos, fecha) {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(dir, 'products.json'), '[]');
  fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: fecha, products: Array.from({ length: cuantos }, (_, i) => ali(i + 1, fecha)) }));
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto' } }));
  let consultas = 0;
  const { ejecucion: ej, motivos } = await M.ejecutarCiclo({
    ahora: AHORA, filas: async () => [], pausaMs: 0, buscar: async () => ({ ok: true, results: [] }), fetchImpl: async () => new Response('{}', { status: 404 }),
    detalleAliExpress: async () => new Map(), amazon: async () => { consultas += 1; return { estado: 'ok', mensaje: '10 producto(s).', productos: Array.from({ length: 10 }, (_, i) => deAmazon(`B0PRUEBA${String(i).padStart(2, '0')}`)) }; },
  });
  const con = fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile() && fs.readFileSync(path.join(dir, f), 'utf8').includes('CONTENIDO-AMAZON'));
  const items = Object.values(M.leerBorradores());
  return { consultas, motivos, mensaje: ej?.amazon, otros: items.filter((b) => b.red !== 'amazon').length, amazon: items.filter((b) => b.red === 'amazon').length, archivosConContenido: con };
}

for (const [nombre, cuantos, fecha] of [['más de 600 candidatos de otras redes', 700, '2026-12-26T03:00:00Z'], ['pocos candidatos', 100, '2026-12-26T03:00:00Z'], ['sincronización parada hace más de 14 días', 700, '2026-12-10T03:00:00Z']]) {
  test(`el ciclo consulta Amazon y no guarda su contenido: ${nombre}`, async (t) => {
    const r = await ciclo(cuantos, fecha);
    t.diagnostic(JSON.stringify(r));
    assert.equal(r.consultas, 1, 'el motor conserva su acceso');
    assert.equal(r.mensaje, '10 producto(s).');
    assert.equal(r.amazon, 0);
    assert.deepEqual(r.archivosConContenido, []);
  });
}
