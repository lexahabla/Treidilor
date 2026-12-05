// Salidas de afiliado y protecciones de la parte comercial: la comisión es nuestra, un dominio parecido no cuenta,
// los datos estructurados no se pueden romper y el orden público del catálogo solo lo cambia un administrador. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie } from './_helpers.mjs';

setupIsolatedData('treidilor-salida-comercial-');
for (const k of ['EBAY_CAMPAIGN_ID', 'EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET']) delete process.env[k];
const RAIZ = path.join(import.meta.dirname, '..', '..');
const leer = (r) => fs.readFileSync(path.join(RAIZ, r), 'utf8');

const { withEbayCampaign, hasAffiliateTracking, buildPurchaseUrl, ebayCampaignId } = await import('../../src/lib/purchaseUrl.ts');
const { saveCredentials } = await import('../../src/lib/networks/credentials.ts');
const { jsonLd } = await import('../../src/lib/jsonLd.ts');

const PROPIA = '5338000001';
const AJENA = '9999999999';

test('SALIDA-sin-campana: sin campaña propia no se toca ningún enlace', () => {
  const url = `https://www.ebay.es/itm/123456789012?campid=${AJENA}`;
  assert.equal(ebayCampaignId(), '');
  assert.equal(withEbayCampaign(url), url);
});

test('SALIDA-campana-panel: la campaña guardada en el panel de Redes también se usa', () => {
  saveCredentials('ebay', { clientId: 'cliente-sintetico', clientSecret: 'secreto-sintetico', campaignId: PROPIA });
  assert.equal(ebayCampaignId(), PROPIA);
  assert.equal(new URL(withEbayCampaign('https://www.ebay.es/itm/123456789012')).searchParams.get('campid'), PROPIA);
});

test('SALIDA-campana-existente: una campaña ya presente se conserva, pero no verifica la atribución si no es la propia', async () => {
  process.env.EBAY_CAMPAIGN_ID = PROPIA;
  const { atribucionVerificada } = await import('../../src/lib/abastecimiento/politica.ts');
  const ajeno = `https://www.ebay.es/itm/123456789012?campid=${AJENA}`;
  assert.equal(withEbayCampaign(ajeno), ajeno);
  assert.equal(atribucionVerificada({ red: 'ebay', enlaceAfiliado: ajeno }), false);
  assert.equal(atribucionVerificada({ red: 'ebay', enlaceAfiliado: `https://www.ebay.es/itm/1?campid=${PROPIA}` }), true);
  assert.equal(atribucionVerificada({ red: 'ebay', enlaceAfiliado: `https://ebay.otracosa.com/itm/1?campid=${PROPIA}` }), false, 'un dominio parecido nunca verifica');
  assert.equal(new URL(buildPurchaseUrl({ affiliateUrl: 'https://www.ebay.es/itm/1' })).searchParams.get('campid'), PROPIA);
});

test('SALIDA-dominios: un dominio parecido no recibe campaña ni cuenta como afiliado', () => {
  process.env.EBAY_CAMPAIGN_ID = PROPIA;
  for (const url of ['https://ebay.otracosa.com/itm/1', 'https://www.ebay.xyz/itm/1', 'https://ebay.es.ejemplo.net/itm/1']) {
    assert.equal(withEbayCampaign(url), url, url);
    assert.equal(hasAffiliateTracking(`${url}?campid=${PROPIA}`), false, url);
  }
  assert.equal(hasAffiliateTracking('https://www.amazon.xyz/dp/B000000000?tag=x-21'), false);
  assert.equal(hasAffiliateTracking('https://aliexpress.ejemplo.com/item/1.html?aff_fcid=x'), false);
  assert.equal(hasAffiliateTracking('https://www.amazon.es/dp/B000000000?tag=x-21'), true);
  assert.equal(hasAffiliateTracking('https://es.aliexpress.com/item/1.html?aff_fcid=x'), true);
  assert.equal(hasAffiliateTracking('https://s.click.aliexpress.com/e/_abc'), true);
});

test('SALIDA-jsonld: un texto con </script> no puede cerrar los datos estructurados y se lee igual', () => {
  const datos = { name: 'x</script><script>alert(1)</script>' };
  const texto = jsonLd(datos);
  assert.ok(!texto.includes('<'));
  assert.deepEqual(JSON.parse(texto), datos);
  for (const r of ['src/pages/producto/[slug].astro', 'src/layouts/Layout.astro']) {
    assert.doesNotMatch(leer(r), /ld\+json" set:html=\{JSON\.stringify/, r);
  }
});

test('SALIDA-out: la ruta heredada delega en la salida única', () => {
  const fuente = leer('src/pages/out/[id].astro');
  assert.match(fuente, /\/api\/redirect\?id=\$\{encodeURIComponent\(id\)\}&src=out/);
  assert.doesNotMatch(fuente, /affiliateUrl|buildPurchaseUrl\(/);
});

test('PANEL-orden-global: sin sesión 401, usuario sin rol de administrador 403, administrador 200', async () => {
  const { POST } = await import('../../src/pages/api/admin/catalog-sort.ts');
  const { createUser } = await import('../../src/lib/userStore.ts');
  const { authenticateUser, createAdminSession, getSessionUser } = await import('../../src/lib/adminAuth.ts');
  const pedir = (cookie) => POST({ request: new Request('http://local/api/admin/catalog-sort', { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ sort: 'recientes' }) }) });
  assert.equal((await pedir()).status, 401);
  const cookie = await adminCookie();
  const admin = getSessionUser(new Request('http://local/', { headers: { cookie: cookie.split(';')[0] } }));
  createUser({ username: 'lector', password: 'Clave-lectora-123', name: 'Lector' }, admin);
  const lector = createAdminSession(authenticateUser('lector', 'Clave-lectora-123')).split(';')[0];
  assert.equal((await pedir(lector)).status, 403);
  assert.equal((await pedir(cookie.split(';')[0])).status, 200);
});

test('PANEL-asistente: borrar exige una persona y el recálculo no depende de una petición relativa', () => {
  const fuente = leer('src/pages/api/v1/admin/opencode-command.ts');
  assert.match(fuente, /confirmDelete === true/);
  assert.match(leer('src/pages/upayp1b4.astro'), /pendingDelete/);
  assert.doesNotMatch(fuente, /fetch\('\/api\//);
  assert.match(fuente, /recalcConversionScores\(\)/);
});
