// Lectores de fichas: Electrodepot (datos estructurados con coma sobrante y existencias en microdatos) e ieGeek (grupo de producto con variantes).
// Los fragmentos reproducen los datos reales leídos el 06/12/2026. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

setupIsolatedData('treidilor-lectores-');
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const F = await lib('comercio/fichaComercio.ts');
const M = await lib('comercio/motor.ts');
const { anunciantePorId } = await lib('comercio/anunciantes.ts');

const ELECTRODEPOT = anunciantePorId('33871'), IEGEEK = anunciantePorId('129593');
const bloque = (txt) => `<script type="application/ld+json">${txt}</script>`;
// Electrodepot: JSON-LD con coma sobrante tras «seller» y sin existencias; las existencias están en microdatos.
const ED_LD = `{ "@context": "https://schema.org/", "@type": "Product", "name": "Sistema WiFi TP LINK + 2 puertos Fast Ethernet Deco E4 Pack2", "sku": "966153", "image": [ "https://www.electrodepot.es/media/catalog/product/P966153.jpg" ], "brand": { "@type": "Brand", "name": "TP LINK" }, "category": [ "Informática" ], "offers": { "@type": "Offer", "url": "https://www.electrodepot.es/router-tp-link.html", "priceCurrency": "EUR", "price": "64.94", "seller": { "@type": "Organization", "name": "Electrodepot" }, } }`;
const ED_HTML = (extra = '') => `<html>${bloque(ED_LD)}<div itemprop="offers" itemscope><meta itemprop="availability" content="https://schema.org/InStock" />${extra}</div></html>`;
const URL_ED = 'https://www.electrodepot.es/router-tp-link.html';
// ieGeek: ProductGroup con variantes (cada una con su oferta) y un Product aparte sólo con opiniones.
const variante = (id, sku, gtin, nombre, precio, disp) => ({ '@id': `/products/baby-monitor-baby-1t?variant=${id}#variant`, '@type': 'Product', gtin, image: `https://es.iegeek.com/cdn/${id}.png`, name: nombre, offers: { '@id': `/products/baby-monitor-baby-1t?variant=${id}#offer`, '@type': 'Offer', availability: `http:\\/\\/schema.org\\/${disp}`.replace(/\\/g, ''), price: precio, priceCurrency: 'EUR', url: `https://es.iegeek.com/products/baby-monitor-baby-1t?variant=${id}` }, sku });
const GRUPO = { '@context': 'http://schema.org/', '@id': '/products/baby-monitor-baby-1t#product', '@type': 'ProductGroup', brand: { '@type': 'Brand', name: 'ieGeek-ES' }, category: 'Monitores de vídeo para bebés', description: 'ieGeek Baby 1T, vigilabebés con vídeo de 5" en 2K, compatible con dos cámaras. Tecnología segura FHSS de 2,4 GHz, visión nocturna y audio bidireccional.', hasVariant: [variante('45458350309423', 'BM0010GYEUIGV4', '17841996349946', 'ieGeek Vigilabebés con cámara Baby 1T - 1 Cámara + 1 Pantalla', '109.99', 'InStock'), variante('45458350342191', 'BM0010GYEUIGV5', '17841996349953', 'ieGeek Vigilabebés con cámara Baby 1T - 2 Cámaras + 1 Pantalla', '169.99', 'OutOfStock')] };
const RESENAS = { '@context': 'https://schema.org/', '@type': 'Product', '@id': '/products/baby-monitor-baby-1t#product', name: 'ieGeek Vigilabebés con cámara Baby 1T', aggregateRating: { '@type': 'AggregateRating', ratingValue: '5.00', reviewCount: 2 }, review: [] };
const IG_HTML = (grupo = GRUPO) => `<html>${bloque(JSON.stringify({ '@type': 'Organization', name: 'ieGeek-ES' }))}${bloque(JSON.stringify(grupo))}${bloque(JSON.stringify({ '@type': 'FAQPage', mainEntity: [] }))}${bloque(JSON.stringify(RESENAS))}</html>`;
const URL_IG = 'https://es.iegeek.com/products/baby-monitor-baby-1t';

test('Electrodepot: precio, moneda, identificador y existencias aunque el JSON-LD traiga una coma sobrante', () => {
  const f = F.interpretarFicha(ED_HTML(), URL_ED);
  assert.equal(f.precio, 64.94); assert.equal(f.moneda, 'EUR'); assert.equal(f.sku, '966153'); assert.equal(f.disponibilidad, 'in_stock');
  assert.equal(f.gtin, null); assert.equal(f.marca, 'TP LINK'); assert.equal(f.imagenes, 1);
  assert.equal(f.descripcion, undefined, 'sin permiso de contenido no se extrae texto');
});

test('el JSON-LD sólo se repara en las comas sobrantes y nunca dentro de un texto', () => {
  assert.deepEqual(F.leerJsonLd('{"a":"x, }","b":[1,2,],"c":{"d":1,},}'), { a: 'x, }', b: [1, 2], c: { d: 1 } });
  assert.equal(F.leerJsonLd('{"a": }'), null);
  assert.equal(F.leerJsonLd('{"a":"sin cerrar}'), null);
  assert.equal(F.leerJsonLd(''), null);
});

test('Electrodepot: errores y datos incompletos no producen una ficha falsa', () => {
  assert.equal(F.interpretarFicha(`<html>${bloque(ED_LD.replace('"price": "64.94",', ''))}</html>`, URL_ED).precio, null, 'sin precio: lo dice');
  const sinExistencias = F.interpretarFicha(`<html>${bloque(ED_LD)}</html>`, URL_ED);
  assert.equal(sinExistencias.disponibilidad, 'unknown', 'sin existencias declaradas no se supone «en stock»');
  const dudosa = F.interpretarFicha(ED_HTML('<link itemprop="availability" href="https://schema.org/OutOfStock">'), URL_ED);
  assert.equal(dudosa.disponibilidad, 'unknown', 'dos valores distintos en la página: no es inequívoco');
  assert.equal(F.interpretarFicha(ED_HTML().replace('itemprop="availability" content="https://schema.org/InStock"', 'itemprop="availability" content="https://schema.org/OutOfStock"'), URL_ED).disponibilidad, 'out_of_stock');
  assert.equal(F.interpretarFicha(`<html>${bloque(ED_LD.replace('"EUR"', '"USD"'))}</html>`, URL_ED).moneda, 'USD');
  assert.equal(F.interpretarFicha(`<html>${bloque('{ "@type": "Product", "name": "x", "offers": { "price": "5", }')}</html>`, URL_ED), null, 'JSON sin reparación posible');
});

test('cambios de página: sin datos estructurados, con dos productos con oferta o con oferta agregada no se interpreta nada', () => {
  assert.equal(F.interpretarFicha('<html><div itemprop="price" content="64.94"></div></html>', URL_ED), null, 'sólo microdatos: no basta');
  assert.equal(F.interpretarFicha(`<html>${bloque(ED_LD)}${bloque(ED_LD.replace('966153', '1'))}</html>`, URL_ED), null);
  assert.equal(F.interpretarFicha(`<html>${bloque(ED_LD.replace('"@type": "Offer"', '"@type": "AggregateOffer"'))}</html>`, URL_ED), null);
  assert.equal(F.interpretarFicha(`<html>${bloque('[]')}</html>`, URL_ED), null);
});

test('ieGeek: la variante pedida se lee con su precio, su existencia y su GTIN; las opiniones salen del otro bloque', () => {
  const a = F.interpretarFicha(IG_HTML(), URL_IG, new Date(), { referencia: 'BM0010GYEUIGV4' });
  assert.equal(a.precio, 109.99); assert.equal(a.disponibilidad, 'in_stock'); assert.equal(a.gtin, '17841996349946'); assert.equal(a.sku, 'BM0010GYEUIGV4');
  assert.equal(a.varianteConfirmada, true); assert.equal(a.opiniones, 2); assert.equal(a.valoracion, 5);
  assert.match(a.nombre, /1 Cámara \+ 1 Pantalla/);
  const b = F.interpretarFicha(IG_HTML(), URL_IG, new Date(), { id: '45458350342191' });
  assert.equal(b.precio, 169.99); assert.equal(b.disponibilidad, 'out_of_stock'); assert.equal(b.gtin, '17841996349953');
});

test('ieGeek: sin variante identificada, variante inexistente o referencias repetidas, no se adivina', () => {
  assert.equal(F.interpretarFicha(IG_HTML(), URL_IG), null);
  assert.equal(F.interpretarFicha(IG_HTML(), URL_IG, new Date(), { referencia: 'NO-EXISTE' }), null);
  const repetida = { ...GRUPO, hasVariant: [GRUPO.hasVariant[0], { ...GRUPO.hasVariant[1], sku: 'BM0010GYEUIGV4' }] };
  assert.equal(F.interpretarFicha(IG_HTML(repetida), URL_IG, new Date(), { referencia: 'BM0010GYEUIGV4' }), null, 'dos variantes con la misma referencia');
  assert.equal(F.interpretarFicha(IG_HTML({ ...GRUPO, hasVariant: [] }), URL_IG), null);
  const unica = F.interpretarFicha(IG_HTML({ ...GRUPO, hasVariant: [GRUPO.hasVariant[0]] }), URL_IG);
  assert.equal(unica.precio, 109.99, 'con una sola variante no hace falta identificarla');
});

test('descripción: sólo se extrae con permiso de contenido y se limpia el marcado', () => {
  const conTexto = F.interpretarFicha(IG_HTML({ ...GRUPO, description: '<p>Vigilabebés <b>2K</b> con visión nocturna y audio bidireccional para tu tranquilidad.</p>' }), URL_IG, new Date(), { referencia: 'BM0010GYEUIGV4' }, true);
  assert.equal(conTexto.descripcion, 'Vigilabebés 2K con visión nocturna y audio bidireccional para tu tranquilidad.');
  assert.equal(F.interpretarFicha(IG_HTML(), URL_IG, new Date(), { referencia: 'BM0010GYEUIGV4' }).descripcion, undefined);
});

test('precios normalizados: punto, coma y miles; lo ambiguo no se lee', () => {
  for (const [entrada, esperado] of [['64.94', 64.94], ['64,94', 64.94], ['1.299,00', 1299], ['1299', 1299], [' 5,00 € ', 5], [64.94, 64.94], ['', null], ['gratis', null], ['1,299.00', null], ['12.5.3', null], [null, null]]) assert.equal(F.precioNumero(entrada), esperado, String(entrada));
});

test('la identidad de una ficha sin GTIN exige que su referencia sea la del feed', () => {
  const o = { gtin: '8412345678905', sku: '966153', referencia: '', precio: 64.94, a: { moneda: 'EUR', mercado: 'ES', envioDeclarado: true }, descripcion: 'x'.repeat(100) };
  const f = F.interpretarFicha(ED_HTML(), URL_ED);
  assert.ok(!M.motivosDeFicha(o, f).includes('gtin_no_coincide'), 'misma referencia del comercio');
  assert.ok(M.motivosDeFicha({ ...o, sku: '111' }, f).includes('gtin_no_coincide'), 'otra referencia: no se acepta');
  assert.ok(M.motivosDeFicha(o, { ...f, sku: null }).includes('gtin_no_coincide'));
  assert.ok(M.motivosDeFicha(o, { ...f, gtin: '1234567890128' }).includes('gtin_no_coincide'), 'un GTIN distinto siempre bloquea');
});

test('lectura completa con el lector real: errores de red y de página llegan como motivos, no como datos', async () => {
  const cargar = (res) => F.leerFichaComercio(URL_ED, ELECTRODEPOT, { fetchImpl: async () => res });
  assert.equal((await cargar(new Response(ED_HTML()))).ficha.precio, 64.94);
  assert.equal((await cargar(new Response('', { status: 500 }))).error, 'http_500');
  assert.equal((await cargar(new Response('', { status: 404 }))).error, 'ficha_retirada');
  assert.equal((await cargar(new Response('<html>nada</html>'))).error, 'sin_datos_estructurados_inequivocos');
  const r = await F.leerFichaComercio(URL_ED, ELECTRODEPOT, { fetchImpl: async () => { throw new Error('caída'); } });
  assert.match(r.error, /^red:/);
  assert.equal((await F.leerFichaComercio('https://otra.example/x', ELECTRODEPOT)).error, 'url_fuera_del_dominio_del_comercio');
  assert.equal((await F.leerFichaComercio(URL_IG, IEGEEK, { variante: { referencia: 'BM0010GYEUIGV4' }, fetchImpl: async () => new Response(IG_HTML()) })).ficha.precio, 109.99);
});
