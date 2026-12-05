// Anunciantes ampliados: variante exacta entre varias, precio coherente, feeds completos con una descarga al día. Sin red real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

setupIsolatedData('treidilor-anunciantes-');
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const F = await lib('comercio/fichaComercio.ts');
const M = await lib('comercio/motor.ts');
const S = await lib('comercio/puntuacion.ts');
const Fd = await lib('comercio/feeds.ts');
const { anunciantePorId, ANUNCIANTES } = await lib('comercio/anunciantes.ts');
const MIBRO = anunciantePorId('131533');

const oferta = (n, sku, precio, estado = 'InStock') => ({ '@type': 'Offer', name: n, sku, price: precio, priceCurrency: 'EUR', availability: `https://schema.org/${estado}`, url: `/products/x?variant=${sku === 'MI-BL' ? 111 : 222}` });
const pagina = (ofertas) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Reloj X', gtin13: '6970000000001', sku: 'MI-BL', image: ['a', 'b', 'c'], offers: ofertas })}</script>`;
const fila = (extra = {}) => ({ merchant_id: '131533', aw_product_id: '46000000001', merchant_product_id: '222', mpn: 'MI-WH', ean: '6970000000002', brand_name: 'Mibro', product_name: 'Reloj X - White', merchant_category: 'Smart Watch', search_price: '89.99', currency: 'EUR', in_stock: '1', description: 'Reloj inteligente con pantalla, GPS y resistencia al agua para deporte y uso diario según el fabricante.', merchant_deep_link: 'https://www.mibrofit.com/products/x?variant=222', aw_deep_link: 'https://www.awin1.com/pclick.php?p=1&a=2&m=131533', merchant_image_url: 'https://x/a.jpg', ...extra });

test('varias variantes: sólo la del feed (referencia e identificador); sin ella no se elige ninguna', () => {
  const html = pagina([oferta('Black', 'MI-BL', 89.99), oferta('White', 'MI-WH', 94.99, 'OutOfStock')]);
  assert.equal(F.interpretarFicha(html, 'u'), null);
  const f = F.interpretarFicha(html, 'u', new Date(), { referencia: 'MI-WH', id: '222' });
  assert.equal(f.precio, 94.99); assert.equal(f.disponibilidad, 'out_of_stock'); assert.equal(f.varianteConfirmada, true); assert.equal(f.gtin, null);
  assert.match(f.nombre, /White/);
  assert.equal(F.interpretarFicha(html, 'u', new Date(), { referencia: 'MI-WH', id: '111' }), null, 'referencia e identificador contradictorios');
  assert.equal(F.interpretarFicha(html, 'u', new Date(), { referencia: 'OTRA' }), null);
});

test('Mibro: categoría en español, envío declarado por la política de la tienda y precio coherente con el feed', () => {
  const o = M.ofertaDeFila(fila());
  assert.equal(o.tipo, 'Relojes inteligentes'); assert.equal(o.raiz, 'electronica-tecnologia'); assert.deepEqual(M.motivosDeOferta(o), []);
  const f = F.interpretarFicha(pagina([oferta('Black', 'MI-BL', 89.99), oferta('White', 'MI-WH', 89.99)]), 'u', new Date(), { referencia: 'MI-WH', id: '222' });
  assert.deepEqual(M.motivosDeFicha(o, f), []);
  assert.deepEqual(M.motivosDeFicha(o, { ...f, precio: 15 }), ['precio_incoherente_con_el_feed']);
  assert.deepEqual(M.motivosDeFicha(o, { ...f, enviaA: ['DE'] }), ['envio_al_mercado_no_declarado']);
  assert.equal(M.ofertaDeFila(fila({ merchant_category: 'Kids Watch Phone' })).raiz, null, 'infantil sin destino');
  assert.equal(M.productoVerificado(o, f).verificacion.varianteId, 'MI-WH');
});

test('sin señales de demanda: «sin información», no «descartado»', () => {
  const p = { total: 20, dimensiones: { demanda: 0 }, confianza: 'baja' };
  assert.equal(S.decidir(p, 80), 'sin_informacion');
  assert.equal(S.decidir({ total: 40, dimensiones: { demanda: 20 }, confianza: 'media' }, 80), 'descartado');
});

test('feeds: URL derivada sin filtro de marcas, una descarga al día, copia reutilizada y fallo sin reintento', async () => {
  const base = 'https://productdata.awin.com/datafeed/download/apikey/CLAVE/language/es/fid/1,2/bid/9,8/columns/a,b/format/csv/';
  assert.equal(Fd.urlDeAnunciante(base, '115855'), 'https://productdata.awin.com/datafeed/download/apikey/CLAVE/language/es/fid/115855/columns/a,b/format/csv/');
  assert.equal(Fd.urlDeAnunciante('https://otro.example/x/fid/1/', '1'), null);
  let n = 0; let falla = false;
  const fetchImpl = async () => { n += 1; if (falla) return new Response('', { status: 500 }); return new Response('merchant_id,aw_product_id\n63006,1\n'); };
  const t0 = new Date('2026-12-06T04:00:00Z'); const h = (x) => new Date(t0.getTime() + x * 3_600_000);
  const dos = ANUNCIANTES.slice(0, 1);
  assert.equal((await Fd.filasDeAnunciantes({ ahora: t0, fetchImpl, urlBase: base, anunciantes: dos })).filas.length, 1);
  await Fd.filasDeAnunciantes({ ahora: h(5), fetchImpl, urlBase: base, anunciantes: dos });
  assert.equal(n, 1, 'copia reutilizada');
  falla = true;
  let r = await Fd.filasDeAnunciantes({ ahora: h(24), fetchImpl, urlBase: base, anunciantes: dos });
  assert.equal(r.filas.length, 1); assert.ok(!r.avisos.join().includes('CLAVE'));
  await Fd.filasDeAnunciantes({ ahora: h(25), fetchImpl, urlBase: base, anunciantes: dos });
  assert.equal(n, 2, 'sin reintento ese día');
  r = await Fd.filasDeAnunciantes({ ahora: h(96), fetchImpl, urlBase: base, anunciantes: dos });
  assert.equal(r.filas.length, 0, 'una copia de más de 3 días no se usa');
});
