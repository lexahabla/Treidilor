// Abastecimiento · candidatos: validación de identificadores, enlace, imagen, precio, mercado, disponibilidad,
// duplicados (caché y catálogo) y ofertas cross-merchant separadas. Sin red ni IA.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-abast-cand-');
const cand = await import('../../src/lib/abastecimiento/candidatos.ts');
const clas = await import('../../src/lib/abastecimiento/clasificacion.ts');

const clasificar = () => ({ categoriaId: 'sonido', subcategoriaId: null, familiaId: null, confianza: 'probable', motivo: 'prueba' });
const GTIN = '4006381333931';

const ali = (id, over = {}) => ({
  network: 'aliexpress', externalId: id, affiliateUrl: 'https://s.click.aliexpress.com/e/_abc', directUrl: `https://es.aliexpress.com/item/${id}.html`,
  title: `Auriculares bluetooth ${id}`, price: 19.9, originalPrice: 25, currency: 'EUR', inStock: true, availability: 'in_stock',
  mainImage: 'https://ae01.alicdn.com/kf/x.jpg', extraImages: [], merchantName: 'Tienda Ali', merchantId: 'ali-1', category: 'Audio', syncedAt: '2026-11-29T00:00:00Z', ...over,
});
const ebay = (id, over = {}) => ({
  network: 'ebay', externalId: `v1|${id}|0`, affiliateUrl: `https://www.ebay.es/itm/${id}?mkmk=5339226984`, directUrl: `https://www.ebay.es/itm/${id}`,
  title: `Auriculares inalámbricos ${id}`, price: 15, originalPrice: 15, currency: 'EUR', inStock: true, availability: 'in_stock',
  mainImage: 'https://i.ebayimg.com/images/g/x/s-l500.jpg', extraImages: [], merchantName: 'vendedor', merchantId: 'vendedor', category: 'Auriculares',
  technicalSpecs: { Estado: 'Nuevo', 'Ubicación': 'ES' }, syncedAt: '2026-11-29T00:00:00Z', ...over,
});
const construir = (cache, catalogo = []) => cand.construirCandidatos(cache, catalogo, { clasificar, sincronizadoEn: '2026-11-29T00:00:00Z' }).candidatos;

test('un candidato válido de AliExpress cumple el contrato (clave red:sourceId:mercado)', () => {
  const [c] = construir([ali('1005001234567890')]);
  assert.equal(c.estado, 'valido', c.motivos.join(','));
  assert.equal(c.clave, 'aliexpress:1005001234567890:ES');
  assert.equal(c.mercado, 'ES');
  assert.equal(c.envioAMercado, true);
  assert.equal(c.precioOriginal, 25);
  assert.equal(c.clasificacion.categoriaId, 'sonido');
});

test('productos de muestra/estimados se descartan SIEMPRE', () => {
  const [a, b] = construir([ali('1005001234567891', { estimated: true }), { ...ali('1005001234567892'), externalId: 'demo-1' }]);
  assert.equal(a.estado, 'descartado');
  assert.ok(a.motivos.includes('producto_demo_o_estimado'));
  assert.equal(b.estado, 'descartado');
});

test('identificador: formato por red y coherencia con su URL', () => {
  const [malFormato, contradice] = construir([
    ali('12ab'),
    ali('1005001234567893', { directUrl: 'https://es.aliexpress.com/item/1005009999999999.html' }),
  ]);
  assert.ok(malFormato.motivos.includes('identificador_no_valido'));
  assert.ok(contradice.motivos.includes('identificador_contradice_url'));
});

test('GTIN con dígito de control: válido se conserva, inválido se descarta con aviso', () => {
  const [ok, mal] = construir([ali('1005001234567894', { gtin: GTIN }), ali('1005001234567895', { gtin: '4006381333932' })]);
  assert.equal(ok.gtin, GTIN);
  assert.equal(mal.gtin, null);
  assert.ok(mal.motivos.includes('aviso:gtin_invalido_descartado'));
  assert.equal(mal.estado, 'valido');
});

test('enlace de afiliado: sin enlace / otro dominio → descartado; sin seguimiento → revisión', () => {
  const [sin, otro, sinSeg] = construir([
    ali('1005001234567896', { affiliateUrl: '' }),
    ali('1005001234567897', { affiliateUrl: 'https://evil.example/x' }),
    ali('1005001234567898', { affiliateUrl: 'https://es.aliexpress.com/item/1005001234567898.html' }),
  ]);
  assert.equal(sin.estado, 'descartado');
  assert.ok(otro.motivos.includes('enlace_de_otro_dominio'));
  assert.equal(sinSeg.estado, 'revision');
  assert.ok(sinSeg.motivos.includes('enlace_sin_seguimiento_afiliado'));
});

test('precio, imagen, stock y segunda mano', () => {
  const [p, i, s, u] = construir([
    ali('1005001234567811', { price: 0 }),
    ali('1005001234567812', { mainImage: 'http://inseguro/x.jpg' }),
    ali('1005001234567813', { inStock: false }),
    ebay('227266889201', { technicalSpecs: { Estado: 'Abierto, sin usar', 'Ubicación': 'ES' } }),
  ]);
  assert.ok(p.motivos.includes('precio_no_valido'));
  assert.ok(i.motivos.includes('sin_imagen_valida'));
  assert.ok(s.motivos.includes('sin_stock'));
  assert.ok(u.motivos.includes('segunda_mano_o_abierto'));
});

test('MERCADO: un anuncio de ebay.de es DE (nunca ES); un vendedor alemán en ebay.es se vende en ES con envío no verificado', () => {
  const [de, vendedorDe] = construir([
    ebay('227266889202', { affiliateUrl: 'https://www.ebay.de/itm/227266889202?mkmk=5339226984', directUrl: 'https://www.ebay.de/itm/227266889202', technicalSpecs: { Estado: 'Neu', 'Ubicación': 'DE' } }),
    ebay('227266889203', { technicalSpecs: { Estado: 'Neu', 'Ubicación': 'DE' }, category: 'Kopfhörer' }),
  ]);
  assert.equal(de.mercado, 'DE');
  assert.equal(de.clave, 'ebay:227266889202:DE');
  assert.equal(de.envioAMercado, true);
  assert.equal(vendedorDe.mercado, 'ES');
  assert.equal(vendedorDe.atributos.paisArticulo, 'DE');
  assert.equal(vendedorDe.envioAMercado, null);
  assert.equal(vendedorDe.estado, 'revision');
  // El campo explícito del conector (Grupo 2) manda sobre la URL.
  const [explicito] = construir([ebay('227266889204', { market: 'FR', technicalSpecs: { Estado: 'Neuf', 'Ubicación': 'FR' } })]);
  assert.equal(explicito.mercado, 'FR');
});

test('Awin sin país en el dato → revisión (no se supone ES)', () => {
  const [c] = construir([{ network: 'awin', externalId: '35823014668', affiliateUrl: 'https://www.awin1.com/pclick.php?p=35823014668&a=1&m=2', directUrl: 'https://www.awin1.com/pclick.php?p=35823014668&a=1&m=2', title: 'Producto Awin de prueba', price: 27.75, currency: 'EUR', inStock: true, mainImage: 'https://img.invalid/a.webp', merchantName: 'Shop' }]);
  assert.equal(c.mercado, null);
  assert.equal(c.estado, 'revision');
  assert.ok(c.motivos.includes('mercado_no_determinado'));
});

test('duplicados: misma clave en la caché → descartado; variantes de un anuncio → revisión con clave propia', () => {
  const cs = construir([ali('1005001234567820'), ali('1005001234567820'), ebay('145873141976', { externalId: 'v1|145873141976|444934739398' }), ebay('145873141976', { externalId: 'v1|145873141976|444934739399', price: 16 })]);
  assert.equal(cs[0].estado, 'valido');
  assert.ok(cs[1].motivos.includes('duplicado_en_cache'));
  assert.equal(cs[2].estado, 'revision');
  assert.notEqual(cs[2].clave, cs[3].clave);
  assert.ok(cs[3].motivos.some((m) => m.startsWith('anuncio_con_variantes')));
});

test('frente al catálogo: identidad fuerte (red + id, también ofertas guardadas) → «publicado»; nunca por parecido de título', () => {
  const catalogo = [
    { id: 'ya', title: 'X', price: 1, image: 'https://i/x.jpg', category: 'Sonido', merchant: 'm', affiliateUrl: 'https://es.aliexpress.com/item/1005001234567830.html', network: 'aliexpress', sourceId: '1005001234567830', pros: [], cons: [] },
    { id: 'gemelo', title: 'Auriculares bluetooth 1005001234567831', price: 1, image: 'https://i/x.jpg', category: 'Sonido', merchant: 'm', affiliateUrl: 'https://www.amazon.es/dp/B000000001', network: 'amazon', sourceId: 'B000000001', pros: [], cons: [] },
  ];
  const [ya, parecido] = construir([ali('1005001234567830'), ali('1005001234567831')], catalogo);
  assert.equal(ya.estado, 'publicado');
  assert.equal(ya.atributos.productoCatalogo, 'ya');
  assert.equal(parecido.estado, 'valido', 'un título idéntico de otra red NO es el mismo producto');
});

test('ofertas cross-merchant de la MISMA referencia (mismo GTIN) quedan como candidatos SEPARADOS', () => {
  const cs = construir([ali('1005001234567840', { gtin: GTIN }), ebay('227266889240', { gtin: GTIN })]);
  assert.equal(cs.length, 2);
  assert.notEqual(cs[0].clave, cs[1].clave);
  assert.ok(cs.every((c) => c.estado === 'valido' && c.gtin === GTIN));
});

test('lo eliminado por el administrador no se vuelve a ofrecer', () => {
  const eliminados = { ids: [], offers: [], records: [{ id: 'borrada', deletedAt: '2026-11-01T00:00:00Z', source: 'deletion', identity: { offerKeys: [], sourceIds: ['1005001234567850'], platforms: ['aliexpress'], urls: [], gtins: [], variant: {} } }] };
  const [c] = cand.construirCandidatos([ali('1005001234567850')], [], { clasificar, eliminados }).candidatos;
  assert.equal(c.estado, 'descartado');
  assert.ok(c.motivos.includes('eliminado_por_el_administrador'));
});

test('el adaptador de clasificación sin el módulo del Grupo 1 devuelve la categoría de origen con «sin_clasificar»', async () => {
  const { clasificar: c, disponible } = await clas.cargarClasificador();
  const r = c({ titulo: 'x', categoriaOrigen: 'Audio', subcategoriaOrigen: 'Auriculares' });
  if (!disponible) {
    assert.equal(r.confianza, 'sin_clasificar');
    assert.equal(r.categoriaId, null);
    assert.match(r.motivo, /Audio > Auriculares/);
  } else {
    assert.ok(['segura', 'probable', 'dudosa', 'sin_clasificar'].includes(r.confianza));
  }
});

test('resumen por estado / red / mercado / motivo', () => {
  const cs = construir([ali('1005001234567860'), ali('1005001234567861', { inStock: false })]);
  const r = cand.resumirCandidatos(cs);
  assert.equal(r.total, 2);
  assert.equal(r.porEstado.valido, 1);
  assert.equal(r.porEstado.descartado, 1);
  assert.equal(r.porRed.aliexpress.valido, 1);
  assert.equal(r.porMercado.ES.descartado, 1);
  assert.equal(r.porMotivo['descartado:sin_stock'], 1);
});
