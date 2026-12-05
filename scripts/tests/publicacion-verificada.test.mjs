// Puerta de publicación (B3/B6): sin variante, disponibilidad y descripción verificadas no se publica nada solo.
// Sin red real: el único conector probado responde desde una simulación.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-publicacion-');
Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'ficticia', ALIEXPRESS_APP_SECRET: 'ficticio', ALIEXPRESS_TRACKING_ID: 'ficticio', ALIEXPRESS_SERVER_URL: '', CATALOG_AUTOIMPORT_ENABLED: 'true' });
let respuesta = { resp_code: 405, resp_msg: 'The result is empty' };
const restaurar = mockFetch(async () => new Response(JSON.stringify({ aliexpress_affiliate_product_query_response: { resp_result: respuesta } }), { status: 200 }));
test.after(restaurar);

const lib = (r) => import(`../../src/lib/${r}`);
const P = await lib('abastecimiento/politica.ts');
const { registroDeImportacion } = await lib('abastecimiento/candidatos.ts');
const { AliExpressConnector } = await lib('networks/connectors/aliexpress.ts');

const AHORA = new Date('2026-12-06T06:00:00Z');
const VERIFICACION = {
  varianteId: '12000000000000001', varianteNombre: 'Negro', precio: 29.79, moneda: 'EUR', disponibilidad: 'in_stock',
  descripcion: 'Afeitadora eléctrica inalámbrica en color negro, con pantalla de batería, cabezal flotante y cable de carga USB.',
  fuente: 'fuente-de-prueba', verificadoEn: '2026-12-06T05:00:00Z',
};
const candidato = (extra = {}) => ({
  clave: 'aliexpress:1005000000000001:ES', red: 'aliexpress', mercado: 'ES', moneda: 'EUR', comercio: 'Tienda', sourceId: '1005000000000001', titulo: 'Afeitadora eléctrica para hombre',
  precio: 29.79, enlaceAfiliado: 'https://s.click.aliexpress.com/e/_prueba', imagen: 'https://ae01.alicdn.com/kf/x.jpg', clasificacion: { categoriaId: 'belleza-salud-cuidado-personal', confianza: 'segura' },
  envioAMercado: true, disponible: null, origen: { archivo: 'x', sincronizadoEn: '2026-12-06T04:00:00Z' }, estado: 'valido', motivos: [], verificacion: VERIFICACION, ...extra,
});
const politica = P.politicaPorDefecto();
const motivos = (c) => P.motivosPublicacion(politica, c, AHORA);

test('la exigencia está activa por defecto y el archivo no puede apagarla', () => {
  assert.equal(politica.exigirInformacionComercial, true);
  const r = P.validarPolitica({ exigirInformacionComercial: false });
  assert.equal(r.politica.exigirInformacionComercial, true);
  assert.match(r.errores.join(' '), /exigirInformacionComercial/);
});

test('con variante, disponibilidad, descripción y afiliación verificadas: admisible y publicable', () => {
  assert.deepEqual(P.evaluarCandidato(politica, candidato(), AHORA).motivos, []);
  assert.deepEqual(motivos(candidato()), []);
  const registro = registroDeImportacion(candidato(), { description: 'Tienda · Cuidado personal', affiliateUrl: 'x' });
  assert.equal(registro.description, VERIFICACION.descripcion);
  assert.equal(registro.availability, 'in_stock');
});

test('un candidato de la API actual (sin comprobación) es admisible pero no publicable', () => {
  const c = candidato({ verificacion: null });
  assert.equal(P.evaluarCandidato(politica, c, AHORA).admitido, true);
  assert.deepEqual(motivos(c), ['sin_verificacion_comercial']);
});

test('cada requisito que falta impide publicar', () => {
  for (const [cambio, motivo] of [
    [{ varianteId: '' }, 'variante_no_identificada'], [{ varianteNombre: ' ' }, 'variante_no_identificada'],
    [{ precio: 31 }, 'precio_no_corresponde_a_la_variante'], [{ moneda: 'USD' }, 'precio_no_corresponde_a_la_variante'],
    [{ disponibilidad: 'unknown' }, 'disponibilidad_no_confirmada'], [{ disponibilidad: 'out_of_stock' }, 'disponibilidad_no_confirmada'],
    [{ descripcion: 'Tienda · Cuidado personal' }, 'informacion_comercial_insuficiente'],
    [{ verificadoEn: '2026-12-01T00:00:00Z' }, 'verificacion_caducada_o_sin_fuente'], [{ verificadoEn: '2027-01-01T00:00:00Z' }, 'verificacion_caducada_o_sin_fuente'], [{ fuente: '' }, 'verificacion_caducada_o_sin_fuente'],
  ]) assert.deepEqual(motivos(candidato({ verificacion: { ...VERIFICACION, ...cambio } })), [motivo], JSON.stringify(cambio));
});

test('afiliación, duplicados y clasificación siguen bloqueando aunque haya comprobación', () => {
  assert.ok(P.evaluarCandidato(politica, candidato({ enlaceAfiliado: 'https://es.aliexpress.com/item/1.html' }), AHORA).motivos.includes('atribucion_afiliada_no_verificada'));
  assert.equal(P.evaluarCandidato(politica, candidato({ estado: 'publicado' }), AHORA).admitido, false);
  assert.equal(P.evaluarCandidato(politica, candidato({ clasificacion: { categoriaId: 'belleza-salud-cuidado-personal', confianza: 'dudosa' } }), AHORA).admitido, false);
});

test('filtro de variantes: cantidades y medidas múltiples', () => {
  for (const t of [
    '12 uds/15 Uds 50mm 75mm 100mm 150mm punta de destornillador Phillips S2', 'Juego de brocas 10 piezas/20 piezas', 'Tira LED 1/2/3 m para televisor 30cm/50cm',
    'Cargador rápido 20W/30W USB C', 'Botella térmica 350ml 500ml 750ml', 'Memoria 64GB/128GB/256GB alta velocidad', 'Pack 1/2/4 piezas esponjas', 'Sartén antiadherente varios tamaños',
  ]) assert.equal(P.variantesAmbiguas(t), true, t);
  for (const t of [
    'Móvil 8GB 128GB pantalla AMOLED', 'Llave de carraca 1/4 pulgadas 46 piezas', 'Caja organizadora 30cm x 20cm', 'Router WiFi 2.4G/5G doble banda', 'Fuente 100-240V 5V/2A',
    'Termo de acero 500ml', 'Cortadora de pelo ENCHEN Boost', 'Juego de 12 piezas de destornillador',
  ]) assert.equal(P.variantesAmbiguas(t), false, t);
});

test('AliExpress: «resultado vacío (405)» es cero resultados; otros rechazos siguen siendo error', async () => {
  const conector = new AliExpressConnector();
  assert.deepEqual(await conector.searchCanonical({ query: 'bolsa de deposito', limit: 5 }), []);
  respuesta = { resp_code: 405, resp_msg: 'This publisher is not registered' };
  await assert.rejects(() => conector.searchCanonical({ query: 'x', limit: 5 }), /not registered/);
  respuesta = { resp_code: 401, resp_msg: 'The result is empty' };
  await assert.rejects(() => conector.searchCanonical({ query: 'x', limit: 5 }), /401/);
});
