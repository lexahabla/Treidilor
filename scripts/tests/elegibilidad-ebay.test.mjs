// CATALOGO-UNIFICADO-03 · F3: la elegibilidad de eBay juzga el enlace por el que SALE el comprador, con el mismo constructor que la web. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupIsolatedData } from './_helpers.mjs';

setupIsolatedData('treidilor-elegibilidad-ebay-');
const PROPIA = '5338000001', AJENA = '9999999999';
process.env.EBAY_CAMPAIGN_ID = PROPIA;
const { falloDeSalida, buildPurchaseUrl } = await import('../../src/lib/purchaseUrl.ts');
const { evaluarElegibilidad } = await import('../../src/lib/comercial/elegibilidad.ts');
const { getComparableOffers } = await import('../../src/lib/comparableOffers.ts');
const { resolveOfferDestination } = await import('../../src/lib/offerRedirect.ts');

const AHORA = new Date('2026-12-27T10:00:00Z');
const ITEM = '327196281174';
const plano = `https://www.ebay.es/itm/${ITEM}?_skw=cargador&hash=item1`;
const ficha = (over = {}) => ({
  id: 'e1', network: 'ebay', sourceId: `v1|${ITEM}|0`, title: 'Cargador USB-C de 65 W', price: 24.9, image: 'https://img.example.com/e1.jpg', merchant: 'eBay', category_id: 'electronica-tecnologia',
  description: 'Cargador de pared USB-C de 65 vatios para portátil, con cable incluido y protección contra sobrecalentamiento.',
  affiliateUrl: `${plano}&mkmk=${PROPIA}`, buyNowUrl: plano, inStock: true, lastPriceSync: '2026-12-26T10:00:00Z', ...over,
});
const conCampana = (extra = {}) => { const u = new URL(plano); for (const [k, v] of Object.entries({ mkcid: '1', mkrid: '1185-53479-19255-0', siteid: '186', campid: PROPIA, toolid: '10001', mkevt: '1', ...extra })) if (v !== null) u.searchParams.set(k, v); return u.toString(); };

test('la ficha guarda el enlace sin campaña, pero la salida la lleva: es elegible', () => {
  assert.equal(new URL(buildPurchaseUrl(ficha())).searchParams.get('campid'), PROPIA);
  assert.deepEqual(evaluarElegibilidad(ficha(), AHORA).motivos, []);
});

test('el enlace correcto no basta: precio sin verificar, agotada, enlace inactivo o retirada siguen excluidas', () => {
  for (const [over, motivo] of [[{ lastPriceSync: undefined }, 'precio_sin_verificar'], [{ lastPriceSync: '2026-12-01T10:00:00Z' }, 'precio_caducado'], [{ inStock: false }, 'agotado'], [{ link_status: 'broken' }, 'enlace_inactivo'], [{ retirado: true }, 'retirado']]) {
    assert.deepEqual(evaluarElegibilidad(ficha(over), AHORA).motivos, [motivo]);
  }
});

test('sin campaña propia configurada, ninguna ficha de eBay es elegible', () => {
  delete process.env.EBAY_CAMPAIGN_ID;
  try { assert.equal(falloDeSalida(ficha()), 'enlace_no_afiliado'); assert.equal(falloDeSalida(ficha({ buyNowUrl: conCampana() })), 'enlace_no_afiliado'); } finally { process.env.EBAY_CAMPAIGN_ID = PROPIA; }
});

test('campaña ajena (sola o repetida junto a la propia) y dominio parecido: no afiliado', () => {
  assert.equal(falloDeSalida(ficha({ buyNowUrl: conCampana({ campid: AJENA }) })), 'enlace_no_afiliado');
  assert.equal(falloDeSalida(ficha({ buyNowUrl: `${conCampana()}&campid=${AJENA}` })), 'enlace_no_afiliado');
  assert.equal(falloDeSalida(ficha({ affiliateUrl: `https://ebay.otracosa.com/itm/${ITEM}?campid=${PROPIA}`, buyNowUrl: undefined })), 'enlace_no_afiliado');
});

test('atribución incompleta o de otro mercado', () => {
  assert.equal(falloDeSalida(ficha({ buyNowUrl: conCampana() })), null);
  assert.equal(falloDeSalida(ficha({ buyNowUrl: conCampana({ mkevt: null }) })), 'enlace_atribucion_incompleta');
  assert.equal(falloDeSalida(ficha({ buyNowUrl: conCampana({ siteid: '77' }) })), 'enlace_atribucion_incompleta');
  const nl = `https://www.ebay.nl/itm/${ITEM}`;
  assert.equal(falloDeSalida(ficha({ affiliateUrl: nl, buyNowUrl: nl })), 'enlace_atribucion_incompleta', 'mercado sin rotación conocida');
});

test('el destino tiene que ser el anuncio, y la variación, de la ficha', () => {
  const otro = 'https://www.ebay.es/itm/111111111111';
  assert.equal(falloDeSalida(ficha({ buyNowUrl: otro })), 'enlace_no_corresponde');
  assert.equal(falloDeSalida(ficha({ sourceId: undefined })), 'enlace_no_corresponde', 'sin identificador no hay correspondencia demostrada');
  assert.equal(falloDeSalida(ficha({ buyNowUrl: 'https://www.ebay.es/sch/i.html?_nkw=cargador' })), 'enlace_no_corresponde', 'una búsqueda no es un anuncio');
  assert.equal(falloDeSalida(ficha({ buyNowUrl: `https://www.ebay.es/itm/cargador-65w/${ITEM}` })), null, 'formato con título');
  const variacion = ficha({ sourceId: `v1|${ITEM}|466937760078` });
  assert.equal(falloDeSalida(variacion), 'enlace_no_corresponde', 'el enlace no abre la variación de la ficha');
  assert.equal(falloDeSalida({ ...variacion, buyNowUrl: `${plano}&var=466937760078` }), null);
});

test('el resto de redes se juzga como antes, por el enlace guardado', () => {
  const casos = [['https://s.click.aliexpress.com/e/_a', null], ['https://es.aliexpress.com/item/1005.html', 'enlace_no_afiliado'], ['https://www.amazon.es/dp/B0ABCDEFGH?tag=x-21', null], ['https://www.amazon.es/dp/B0ABCDEFGH', 'enlace_no_afiliado'], ['https://www.awin1.com/pclick.php?p=1', null], ['', 'enlace_no_afiliado']];
  for (const [affiliateUrl, esperado] of casos) assert.equal(falloDeSalida({ affiliateUrl, buyNowUrl: 'https://es.aliexpress.com/item/1005.html' }), esperado, affiliateUrl);
});

test('la salida del comparador usa el mismo constructor que la ficha', () => {
  const p = ficha();
  assert.equal(resolveOfferDestination(p, 'nunca-existe', [p]), null, 'una oferta desconocida no cae en otra');
  const { offers } = getComparableOffers(p, { catalog: [p] });
  assert.equal(offers.length, 1);
  const salida = resolveOfferDestination(p, offers[0].offerId, [p]);
  assert.equal(salida.destination, buildPurchaseUrl(p));
  assert.equal(new URL(salida.destination).searchParams.get('campid'), PROPIA);
});
