// Reverificación y retirada, persistencia, exclusiones, Amazon, fuentes y portada autónoma. Datos aislados; ninguna red real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-autonomia-');
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const P = await lib('abastecimiento/politica.ts');
const R = await lib('comercio/reverificacion.ts');
const A = await lib('comercio/amazon.ts');
const F = await lib('comercio/fuentes.ts');
const I = await lib('comercio/investigacion.ts');
const H = await lib('comercio/portada.ts');
const { getCatalogProducts, findCatalogProduct, invalidateCatalogCache } = await lib('catalog.ts');
const { fusionarEnCatalogoAfiliados, readAffiliateCatalog } = await lib('affiliateCatalog.ts');
const { construirCandidatos } = await lib('abastecimiento/candidatos.ts');
const { emptyDocument } = await lib('homeLayout/validate.ts');
const { readHomeLayout, writeHomeLayout } = await lib('homeLayout/store.ts');
const { readActivation, writeActivation } = await lib('homeLayout/activationStore.ts');
const { emptyActivation } = await lib('homeLayout/activation.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const AHORA = new Date('2026-12-07T04:00:00Z');
const politica = { ...P.politicaPorDefecto(), presupuestoApiDiario: 100 };
const ficha = (n, extra = {}) => ({
  id: `p${n}`, title: `Producto de prueba ${n}`, price: 20 + n, availability: 'in_stock', inStock: true, image: `https://ae-pic-a1.aliexpress-media.com/kf/${n}.jpg`,
  affiliateUrl: `https://s.click.aliexpress.com/e/_p${n}`, platform: 'aliexpress', sourceId: `100500600000000${n}`, category_id: RAICES_APROBADAS[n % 4], category: 'x', description: 'Descripción de prueba suficiente.', ...extra,
});
const productos = () => JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'));
function reset(n = 8) {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  const lista = Array.from({ length: n }, (_, i) => ficha(i + 1));
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify(lista));
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  for (const p of lista) R.vigilar({ productId: p.id, red: 'aliexpress', sourceId: p.sourceId, sku: `sku-${p.id}`, verificadoEn: null, precio: p.price });
  invalidateCatalogCache();
}
const detalles = (cambios = {}) => async (ids) => new Map(ids.map((id) => { const p = productos().find((x) => x.sourceId === id); return [id, { price: p.price, currency: 'EUR', skuId: `sku-${p.id}`, hostAfiliado: 's.click.aliexpress.com', ...cambios[p.id] }]; }).filter(([, d]) => d.price !== null));
const rever = (cambios, cuando = AHORA) => R.reverificar({ ahora: cuando, politica, detalleAliExpress: detalles(cambios), pausaMs: 0 });

test('reverificación: actualiza el precio de la misma variante y deja la disponibilidad como desconocida', async () => {
  reset();
  const r = await rever({ p1: { price: 19.5 } });
  assert.equal(r.revisadas, 8); assert.equal(r.retiradas, 0);
  assert.equal(productos()[0].price, 19.5);
  assert.equal(productos()[0].availability, 'unknown');
  assert.equal(productos()[0].inStock, undefined, 'sin dato de existencias: ni «en stock» ni «agotado»');
});

test('otra variante → el precio deja de mostrarse, la ficha sigue y todo se repone', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: AHORA });
  reset();
  await rever({ p2: { skuId: 'otra' } });
  invalidateCatalogCache();
  assert.equal(productos().length, 8);
  assert.equal(productos()[1].ofertaEnDuda.motivo, 'variante_distinta');
  const vista = getCatalogProducts().find((p) => p.id === 'p2');
  assert.deepEqual([vista.price, vista.precioOculto, vista.precioOcultoTienda, vista.lastPriceSync], [0, true, 'AliExpress', undefined]);
  assert.equal(findCatalogProduct('p2').price, 0);
  await rever({}, new Date(AHORA.getTime() + 3_600_000));
  assert.equal(productos()[1].ofertaEnDuda, undefined);
  invalidateCatalogCache();
  assert.equal(getCatalogProducts().find((p) => p.id === 'p2').price, 22);
});

const dias = (n) => new Date(AHORA.getTime() + n * 86_400_000);
const caida = async () => { throw new Error('Api access frequency exceeds the limit. this ban will last 1 seconds'); };

test('fuente caída: no se retira nada aunque pasen muchos días, y se reintenta tres veces', async () => {
  reset();
  await rever({});
  const antes = productos().map((p) => [p.price, p.lastPriceSync]);
  let llamadas = 0;
  for (const n of [0, 1, 4, 10, 30]) {
    const r = await R.reverificar({ ahora: dias(n), politica, pausaMs: 0, detalleAliExpress: async () => { llamadas++; return caida(); } });
    assert.equal(r.retiradas, 0);
    assert.ok(r.errores.some((e) => e.startsWith('aliexpress:')));
  }
  const vacia = await R.reverificar({ ahora: dias(31), politica, pausaMs: 0, detalleAliExpress: async () => new Map() });
  assert.equal(vacia.retiradas, 0, 'una respuesta vacía para todo es un fallo de la fuente');
  assert.equal(llamadas, 15, '3 intentos por pasada');
  assert.deepEqual(productos().map((p) => [p.price, p.lastPriceSync]), antes, 'no se inventa ni se refresca ninguna fecha');
});

test('fichas nunca verificadas: una caída tampoco las retira', async () => {
  reset();
  const r = await R.reverificar({ ahora: dias(10), politica, pausaMs: 0, detalleAliExpress: caida });
  assert.equal(r.retiradas, 0);
  assert.equal(productos().filter((p) => p.retirado).length, 0);
});

test('un rechazo puntual se recupera con el reintento', async () => {
  reset();
  let llamadas = 0;
  const r = await R.reverificar({ ahora: AHORA, politica, pausaMs: 0, detalleAliExpress: async (ids) => (++llamadas === 1 ? caida() : detalles({})(ids)) });
  assert.equal(llamadas, 2);
  assert.deepEqual(r.errores, []);
  assert.ok(productos().every((p) => p.lastPriceSync));
});

test('registro por grupo: intentos, respuesta y ausencias de cada consulta', async () => {
  reset();
  let llamadas = 0;
  let r = await R.reverificar({ ahora: AHORA, politica, pausaMs: 0, detalleAliExpress: async (ids) => (++llamadas === 1 ? caida() : new Map([...(await detalles({})(ids))].slice(1))) });
  assert.equal(r.grupos.length, 1);
  assert.deepEqual(r.grupos[0], { anuncios: 8, intentos: 2, respondio: true, devueltos: 7, ausentes: 1 });
  r = await R.reverificar({ ahora: AHORA, politica, pausaMs: 0, detalleAliExpress: caida });
  assert.equal(r.grupos[0].intentos, 3);
  assert.equal(r.grupos[0].respondio, false);
  assert.equal(r.grupos[0].ausentes, 0, 'sin respuesta no se cuenta ninguna ausencia');
  assert.match(r.grupos[0].error, /frequency exceeds the limit/);
  r = await R.reverificar({ ahora: AHORA, politica, pausaMs: 0, detalleAliExpress: async () => new Map() });
  assert.equal(r.grupos[0].error, 'respuesta_vacia');
});

test('un anuncio ausente sólo se retira con la ausencia confirmada en dos días distintos', async () => {
  reset();
  await rever({});
  let r = await rever({ p3: { price: null } });
  assert.deepEqual([r.retiradas, r.ocultadas], [0, 1]);
  r = await rever({ p3: { price: null } });
  assert.equal(r.retiradas, 0, 'el mismo día no cuenta dos veces');
  r = await rever({ p3: { price: null } }, dias(3));
  assert.equal(r.retiradas, 1);
});

test('respuesta parcial con muchas ausencias antiguas: la retirada masiva se aplaza', async () => {
  reset();
  await rever({});
  const solo = async (ids) => new Map([...(await detalles({})(ids))].slice(0, 1));
  const r = await R.reverificar({ ahora: dias(4), politica, pausaMs: 0, detalleAliExpress: solo });
  assert.equal(r.retiradas, 0);
  assert.ok(r.errores.some((e) => e.startsWith('retirada_masiva_aplazada')));
});

test('la sincronización no borra una comprobación mientras el precio no cambie', () => {
  reset();
  const base = { network: 'aliexpress', externalId: '1', price: 10, originalPrice: 10, currency: 'EUR', title: 't', affiliateUrl: 'https://s.click.aliexpress.com/e/x', directUrl: 'https://es.aliexpress.com/item/1.html', description: 'd', discountPercentage: 0, inStock: true, commissionRate: 0, estimatedCommission: 0, category: 'c', merchantName: 'm', rating: 0, reviewCount: 0, mainImage: 'https://x/y.jpg', extraImages: [], syncedAt: AHORA.toISOString() };
  fusionarEnCatalogoAfiliados([{ ...base, verificacion: { varianteId: 'v' } }]);
  fusionarEnCatalogoAfiliados([base]);
  assert.equal(readAffiliateCatalog().products[0].verificacion.varianteId, 'v');
  fusionarEnCatalogoAfiliados([{ ...base, price: 11 }]);
  assert.equal(readAffiliateCatalog().products[0].verificacion, undefined);
});

test('anunciante excluido: nunca es candidato', () => {
  const r = construirCandidatos([{ network: 'awin', externalId: '123', title: 'Licencia Windows 11', price: 20, currency: 'EUR', merchantName: 'Revolution Soft', affiliateUrl: 'https://www.awin1.com/x', mainImage: 'https://x/y.jpg' }], [], { clasificar: () => ({ categoriaId: null, confianza: 'sin_clasificar' }) });
  assert.ok(r.candidatos[0].motivos.includes('anunciante_excluido'));
});

test('Amazon: ASIN desde la investigación, «no elegible» sin insistir y sin datos inventados', async () => {
  const inv = I.investigacionVacia();
  inv.consultas.x = { clave: 'x', consultadoEn: AHORA.toISOString(), fuentes: [{ titulo: 'Freidora X : Amazon.es: Hogar', url: 'https://www.amazon.es/Freidora/dp/B0ABCDEF12?tag=ajeno', extracto: '', fecha: null }, { titulo: 'otro', url: 'https://www.amazon.com/dp/B000000000', extracto: '', fecha: null }] };
  assert.deepEqual(A.asinsDeInvestigacion(inv).map((a) => [a.asin, a.url]), [['B0ABCDEF12', 'https://www.amazon.es/dp/B0ABCDEF12']]);
  assert.equal(A.registroDeAsin(A.asinsDeInvestigacion(inv)[0]).price, undefined);
  let llamadas = 0;
  const f = async (u) => { llamadas += 1; return String(u).includes('o2/token') ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 })) : new Response(JSON.stringify({ reason: 'AssociateNotEligible' }), { status: 403 }); };
  const env = { AMAZON_ACCESS_KEY: 'amzn1.a', AMAZON_SECRET_KEY: 's', AMAZON_ASSOCIATE_TAG: 'x-21' };
  A.olvidarToken();
  assert.equal((await A.buscarAmazon('x', { fetchImpl: f, env })).estado, 'no_elegible');
  assert.equal(llamadas, 2);
  assert.equal((await A.buscarAmazon('x', { fetchImpl: f, env: {} })).estado, 'sin_credenciales');
  const p = A.productoDeItem({ asin: 'B0ABCDEF12', detailPageURL: 'https://www.amazon.es/dp/B0ABCDEF12?tag=x-21', itemInfo: { title: { displayValue: 'T' } } });
  assert.equal(p.availability, 'unknown'); assert.equal(p.price, 0);
});

test('director de fuentes: Temu desactivada, eBay pendiente y las nuevas sólo se anotan', async () => {
  reset();
  const l = F.listaDeFuentes();
  assert.equal(l.fuentes.find((x) => x.id === 'temu').estado, 'DESACTIVADA');
  assert.equal(l.fuentes.find((x) => x.id === 'ebay').estado, 'PENDIENTE_DE_CONFIGURACION');
  const inv = I.investigacionVacia();
  const r = await F.descubrirFuentes(inv, { ahora: AHORA, buscar: async () => ({ ok: true, results: [{ title: 'Programa de afiliados Tienda', url: 'https://tienda.example/afiliados', snippet: 'feed de productos', date: null }, { title: 'x', url: 'https://www.amazon.es/afiliados', snippet: 'afiliado', date: null }] }) });
  assert.equal(r.nuevas, 1);
  assert.equal(F.listaDeFuentes().descubiertas[0].dominio, 'tienda.example');
});

test('portada: sólo elegibles, conserva la anterior, respeta al propietario y se puede recuperar', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: AHORA }); // el catálogo público caduca precios con el reloj real
  reset();
  const doc = emptyDocument();
  const previa = { version: 1, publishedAt: '2026-11-11T00:00:00Z', blocks: [{ id: 'confianza', modality: 'editorial', format: 'banner', width: 12, title: 'Confianza', card: 'promocion', config: { headline: 'Por qué', variant: 'trust', items: [{ title: 'Fecha', text: 'En cada precio.' }] }, refs: [], visible: true }] };
  assert.equal(writeHomeLayout({ ...doc, activation: { enabled: true }, published: previa }).ok, true);
  assert.equal(writeActivation({ ...emptyActivation(), active: true, pinnedVersion: 1, updatedAt: '2026-11-11T00:00:00Z' }).ok, true);
  assert.match(H.actualizarPortada(I.investigacionVacia(), {}, { publicar: true, ahora: AHORA }).mensaje, /mínimo 6/);
  await rever({ p8: { skuId: 'otra' } });
  invalidateCatalogCache();
  const simulada = H.actualizarPortada(I.investigacionVacia(), {}, { publicar: false, ahora: AHORA });
  assert.match(simulada.mensaje, /Propuesta lista/);
  assert.ok(!simulada.propuesta.destacados.includes('p8'), 'lo retirado no se destaca');
  const r = H.actualizarPortada(I.investigacionVacia(), {}, { publicar: true, ahora: AHORA });
  assert.match(r.mensaje, /Portada publicada: versión 2/, r.mensaje);
  assert.equal(readActivation().doc.pinnedVersion, 2);
  assert.deepEqual(readHomeLayout().doc.versions.map((v) => v.version), [1]);
  assert.ok(readHomeLayout().doc.published.blocks.some((b) => b.id === 'confianza'));
  assert.match(H.actualizarPortada(I.investigacionVacia(), {}, { publicar: true, ahora: AHORA }).mensaje, /el mismo/);
  // Corte entre activar y anotar: la versión activada es la propia (pendiente), no una decisión del propietario.
  const guardado = H.leerEstadoPortada();
  fs.writeFileSync(path.join(DATOS, H.ARCHIVO_PORTADA), JSON.stringify({ ...guardado, ultimaVersion: 1, versionPendiente: 2, firma: null }));
  assert.doesNotMatch(H.actualizarPortada(I.investigacionVacia(), {}, { publicar: true, ahora: AHORA }).mensaje, /propietario/);
  assert.equal(H.restaurarPortada('admin', AHORA).ok, true);
  assert.equal(readActivation().doc.pinnedVersion, 1);
  assert.match(H.actualizarPortada(I.investigacionVacia(), {}, { publicar: true, ahora: AHORA }).mensaje, /propietario tiene fijada/);
});
