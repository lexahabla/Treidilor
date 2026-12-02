// Capacidades verificables de los proveedores en el CÓDIGO (Equipo C · ronda 2). Solo lectura del código de otros
// equipos (política del abastecimiento, purchaseUrl, conectores). Enlaces e ids SINTÉTICOS; sin red ni credenciales.
import test from 'node:test';
import assert from 'node:assert/strict';

const { atribucionVerificada, evaluarCandidato, politicaPorDefecto, validarPolitica } = await import('../../src/lib/abastecimiento/politica.ts');
const { withEbayCampaign, hasAffiliateTracking } = await import('../../src/lib/purchaseUrl.ts');
const { resumenMercados, mercadoEbay, mercadoAliExpress, mercadoAmazon } = await import('../../src/lib/networks/mercados.ts');
const { cabecerasEbay, filtrosEbay } = await import('../../src/lib/networks/connectors/ebay.ts');
const { CJ_ESQUEMA_VERIFICADO } = await import('../../src/lib/networks/connectors/cj.ts');
const { ADMITAD_AUTH_VERIFICADA } = await import('../../src/lib/networks/connectors/admitad.ts');

const AHORA = new Date('2026-11-30T23:00:00Z');
const EBAY_MKMK = 'https://www.ebay.es/itm/123456789012?mkmk=5338000000';
const EBAY_CAMPID = 'https://www.ebay.es/itm/123456789012?mkcid=1&campid=5338000000&toolid=10001&mkevt=1';
const candidato = (o) => ({
  clave: 'ebay:123456789012:ES', red: 'ebay', mercado: 'ES', moneda: 'EUR', comercio: 'vendedor', sourceId: '123456789012', titulo: 'Casco moto integral',
  precio: 49.9, enlaceAfiliado: EBAY_MKMK, imagen: 'https://i.ebayimg.com/x.jpg', envioAMercado: true, disponible: true,
  clasificacion: { categoriaId: 'motor-movilidad', subcategoriaId: 'motor-movilidad--cascos-y-equipamiento-motorista', familiaId: null, confianza: 'probable', motivo: '' },
  origen: { archivo: 'affiliate-catalog.json', sincronizadoEn: '2026-11-30T21:30:00Z' }, estado: 'valido', motivos: [], ...o,
});
const conCampana = (fn) => { const previo = process.env.EBAY_CAMPAIGN_ID; process.env.EBAY_CAMPAIGN_ID = '5338000000'; try { return fn(); } finally { if (previo === undefined) delete process.env.EBAY_CAMPAIGN_ID; else process.env.EBAY_CAMPAIGN_ID = previo; } };
const sinCampana = (fn) => { const previo = process.env.EBAY_CAMPAIGN_ID; delete process.env.EBAY_CAMPAIGN_ID; try { return fn(); } finally { if (previo !== undefined) process.env.EBAY_CAMPAIGN_ID = previo; } };

test('eBay sin campaña válida → bloqueado de la autopublicación (atribucion_afiliada_no_verificada)', () => {
  sinCampana(() => {
    const ev = evaluarCandidato(politicaPorDefecto(), candidato(), AHORA);
    assert.equal(ev.admitido, false);
    assert.ok(ev.motivos.includes('atribucion_afiliada_no_verificada'), ev.motivos.join(','));
  });
  // Un EBAY_CAMPAIGN_ID mal formado (no numérico de 6-12 cifras) equivale a no tenerlo.
  const previo = process.env.EBAY_CAMPAIGN_ID; process.env.EBAY_CAMPAIGN_ID = 'abc';
  try { assert.equal(atribucionVerificada(candidato()), false); } finally { if (previo === undefined) delete process.env.EBAY_CAMPAIGN_ID; else process.env.EBAY_CAMPAIGN_ID = previo; }
  conCampana(() => {
    assert.equal(evaluarCandidato(politicaPorDefecto(), candidato(), AHORA).admitido, true);
    assert.match(withEbayCampaign(EBAY_MKMK), /campid=5338000000/);
    assert.match(withEbayCampaign(EBAY_MKMK), /mkrid=1185-53479-19255-0/); // rotación de ebay.es
  });
});

test('eBay sin EBAY_CAMPAIGN_ID válida: nunca se verifica aunque el enlace traiga campid (estándar D)', () => {
  sinCampana(() => {
    assert.equal(atribucionVerificada(candidato({ enlaceAfiliado: EBAY_CAMPID })), false, 'sin campaña configurada no se verifica');
    assert.equal(atribucionVerificada(candidato({ enlaceAfiliado: EBAY_CAMPID.replace('5338000000', '9999999999') })), false, 'campid ajeno tampoco');
  });
  conCampana(() => {
    assert.equal(atribucionVerificada(candidato({ enlaceAfiliado: EBAY_CAMPID })), true, 'campid coincidente con nuestra campaña');
    assert.equal(atribucionVerificada(candidato({ enlaceAfiliado: EBAY_CAMPID.replace('5338000000', '9999999999') })), false, 'campid distinto al configurado se rechaza');
  });
  // EBAY_CAMPAIGN_ID mal formado equivale a no tenerlo.
  const previo = process.env.EBAY_CAMPAIGN_ID; process.env.EBAY_CAMPAIGN_ID = 'abc';
  try { assert.equal(atribucionVerificada(candidato({ enlaceAfiliado: EBAY_CAMPID })), false); } finally { if (previo === undefined) delete process.env.EBAY_CAMPAIGN_ID; else process.env.EBAY_CAMPAIGN_ID = previo; }
});

test('la política NO se puede relajar: porDefecto.exigirEnlaceAfiliado=false produce error y se mantiene la comprobación (estándar D)', () => {
  const { politica, errores } = validarPolitica({ porDefecto: { exigirEnlaceAfiliado: false } });
  assert.ok(errores.length > 0, 'relajar una exigencia segura debe errorar');
  assert.ok(errores.some((e) => e.includes('no se puede relajar una exigencia segura')), errores.join(' | '));
  // La exigencia segura se conserva: exigirEnlaceAfiliado sigue siendo true.
  assert.equal(politica.porDefecto.exigirEnlaceAfiliado, true);
  sinCampana(() => {
    const ev = evaluarCandidato(politica, candidato(), AHORA);
    assert.ok(ev.motivos.includes('atribucion_afiliada_no_verificada'), ev.motivos.join(','));
  });
});

test('seguimiento reconocible por red: AliExpress s.click, Awin awin1, Amazon tag; sin seguimiento → no', () => {
  assert.equal(hasAffiliateTracking('https://s.click.aliexpress.com/e/_abc'), true);
  assert.equal(hasAffiliateTracking('https://es.aliexpress.com/item/1005001234567890.html'), false);
  assert.equal(hasAffiliateTracking('https://www.awin1.com/pclick.php?p=1&a=2&m=3'), true);
  assert.equal(hasAffiliateTracking('https://www.amazon.es/dp/B0ABCDEFGH?tag=prueba-21'), true);
  assert.equal(hasAffiliateTracking('https://www.amazon.es/dp/B0ABCDEFGH'), false);
  assert.equal(atribucionVerificada({ red: 'aliexpress', enlaceAfiliado: 'https://s.click.aliexpress.com/e/_abc' }), true);
});

test('mercados: eBay EBAY_xx + deliveryCountry; AliExpress ship_to_country (GB→UK); Amazon solo ES; Awin/CJ/Admitad por anunciante', () => {
  const es = mercadoEbay('ES');
  assert.equal(es.marketplaceId, 'EBAY_ES');
  assert.equal(es.moneda, 'EUR');
  const cab = cabecerasEbay('token-sintetico', es, '5338000000');
  assert.equal(cab['X-EBAY-C-MARKETPLACE-ID'], 'EBAY_ES');
  assert.match(cab['X-EBAY-C-ENDUSERCTX'], /contextualLocation=country%3DES/);
  assert.match(cab['X-EBAY-C-ENDUSERCTX'], /affiliateCampaignId=5338000000/);
  assert.equal(filtrosEbay({}, es), 'deliveryCountry:ES');
  assert.equal(mercadoAliExpress('GB').shipToCountry, 'UK');
  assert.equal(mercadoAliExpress('ES').moneda, 'EUR');
  assert.equal(mercadoAmazon('ES').habilitado, true);
  for (const p of ['DE', 'FR', 'IT', 'GB', 'US']) assert.equal(mercadoAmazon(p).habilitado, false, p);
  const r = Object.fromEntries(resumenMercados().map((x) => [x.red, x.mercados]));
  assert.deepEqual(r.amazon, ['ES']);
  assert.deepEqual(r.awin, ['(por anunciante)']);
});

test('CJ y Admitad siguen marcados como NO verificados en vivo (solo simulaciones)', () => {
  assert.equal(CJ_ESQUEMA_VERIFICADO, false);
  assert.equal(ADMITAD_AUTH_VERIFICADA, false);
});
