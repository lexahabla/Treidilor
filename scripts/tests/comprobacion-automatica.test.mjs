// Comprobación de hechos por API (CATALOGO-UNIFICADO-04): sólo respuestas simuladas. Nada sale del equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-comprobacion-');
Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'ficticia', ALIEXPRESS_APP_SECRET: 'ficticio', ALIEXPRESS_TRACKING_ID: 'ficticio', ALIEXPRESS_SERVER_URL: '', CATALOG_DISCOVERY_ENABLED: 'true' });
const lib = (r) => import(`../../src/lib/${r}`);
const K = await lib('abastecimiento/comprobacion.ts');
const T = await lib('abastecimiento/triaje.ts');
const { politicaPorDefecto, motivosPublicacion } = await lib('abastecimiento/politica.ts');
const { hechosDeArticulo } = await lib('networks/connectors/ebay.ts');
const { variantesDeRespuesta } = await lib('networks/connectors/aliexpress.ts');
const B = await lib('abastecimiento/bandeja.ts');

const AHORA = new Date('2026-12-27T12:00:00Z');
const politica = politicaPorDefecto();
const base = (c = {}) => ({ clave: 'aliexpress:1005001234567:ES', red: 'aliexpress', mercado: 'ES', moneda: 'EUR', comercio: 'Tienda Uno', anunciante: '1', sourceId: '1005001234567', gtin: null, titulo: 'Taladro percutor inalámbrico 20V', precio: 25.5, precioOriginal: 30,
  enlaceAfiliado: 'https://s.click.aliexpress.com/e/_abc', imagen: 'https://ae01.alicdn.com/kf/a.jpg', atributos: {}, categoriaOrigen: null, clasificacion: { categoriaId: 'bricolaje-jardin', subcategoriaId: 'bricolaje-jardin--taladros', confianza: 'segura', motivo: '' },
  envioAMercado: true, disponible: null, verificacion: null, origen: { archivo: 'x', sincronizadoEn: '2026-12-27T03:00:00.000Z' }, estado: 'valido', motivos: [], ...c });
const v = (id, precio, nombre = 'Negro') => ({ id, nombre, precio, moneda: 'EUR', envio: 1.99, diasEntrega: '7-12' });
const ebay = (c = {}) => ({ precio: 25.5, moneda: 'EUR', existencias: 'IN_STOCK', condicionId: '1000', condicion: 'Nuevo', conVariantes: false, idVariante: '0', aspectos: [], paisesDeEnvio: ['ES', 'PT'], costeEnvio: 0, ...c });
const nivel = (c) => T.nivelDe(T.triar(c, politica, AHORA));

test('AliExpress: la variante sólo se prueba si es la cotizada o la única, y con el mismo precio', () => {
  const c = base();
  assert.equal(K.comprobarAliExpress(c, [v('12000031234567891', 25.5), v('12000031234567999', 25.5, 'Rojo')], '12000031234567891', AHORA).variante.estado, 'probado');
  const una = K.comprobarAliExpress(c, [v('9', 25.5)], null, AHORA); assert.equal(una.variante.estado, 'probado'); assert.equal(una.sku, '9');
  for (const [lista, sku] of [[[v('1', 25.5), v('2', 25.5)], null], [[v('1', 25.5), v('2', 30)], null], [[v('1', 24)], null], [[v('1', 24), v('2', 30)], '1'], [[{ ...v('1', 25.5), moneda: 'USD' }], '1']]) {
    const r = K.comprobarAliExpress(c, lista, sku, AHORA); assert.equal(r.variante.estado, 'ambiguo', JSON.stringify(lista)); assert.equal(r.sku, undefined);
  }
  assert.equal(K.comprobarAliExpress(c, [], '1', AHORA).variante.estado, 'sin_respuesta');
});

test('AliExpress: que haya variantes u oferta no demuestra existencias ni que sea nuevo', () => {
  const r = K.comprobarAliExpress(base(), [v('9', 25.5)], '9', AHORA);
  assert.equal(r.existencias.estado, 'sin_respuesta'); assert.equal(r.condicion.estado, 'sin_respuesta');
  const c = base({ comprobacion: r }); const n = nivel(c);
  assert.equal(n.nivel, 'automatica_parcial'); assert.match(n.motivo, /existencias/);
});

test('AliExpress: dos SKU que se redondean igual no se distinguen', () => {
  assert.equal(K.comprobarAliExpress(base(), [v('12000031234567891', 25.5), v('12000031234567892', 25.5)], String(Number('12000031234567891')), AHORA).variante.estado, 'ambiguo');
});

test('AliExpress: lee la lista de variantes esté donde esté y no inventa si no la reconoce', () => {
  const nodo = { ae_item_sku_info: { traffic_sku_info_list: [{ sku_id: '12000031234567891', color: 'Negro', size: 'XL', sale_price_with_tax: '25,50', currency: 'EUR', shipping_fees: '0', min_delivery_days: 5, max_delivery_days: 9 }] } };
  assert.deepEqual(variantesDeRespuesta(nodo), [{ id: '12000031234567891', nombre: 'Negro · XL', precio: 25.5, moneda: 'EUR', envio: 0, diasEntrega: '5-9' }]);
  assert.deepEqual(variantesDeRespuesta({ otra: { cosa: [1, 2] } }), []); assert.deepEqual(variantesDeRespuesta({}), []);
});

test('eBay: existencias, estado y envío sólo con lo que declara', () => {
  const c = base({ red: 'ebay', clave: 'ebay:123456789012:ES', sourceId: '123456789012' });
  const ok = K.comprobarEbay(c, ebay(), AHORA);
  assert.deepEqual([ok.variante, ok.existencias, ok.condicion, ok.envio].map((h) => h.estado), ['probado', 'probado', 'probado', 'probado']);
  assert.equal(K.comprobarEbay(c, ebay({ existencias: null }), AHORA).existencias.estado, 'sin_respuesta');
  assert.equal(K.comprobarEbay(c, ebay({ existencias: 'OUT_OF_STOCK' }), AHORA).existencias.estado, 'en_contra');
  assert.equal(K.comprobarEbay(c, ebay({ condicionId: '3000', condicion: 'Usado' }), AHORA).condicion.estado, 'en_contra');
  assert.equal(K.comprobarEbay(c, ebay({ condicionId: null }), AHORA).condicion.estado, 'sin_respuesta');
  assert.equal(K.comprobarEbay(c, ebay({ conVariantes: true, idVariante: '0' }), AHORA).variante.estado, 'ambiguo');
  assert.equal(K.comprobarEbay(c, ebay({ conVariantes: true, idVariante: '55', aspectos: ['Rojo'] }), AHORA).variante.valor, 'Rojo');
  assert.equal(K.comprobarEbay(c, ebay({ precio: 27 }), AHORA).variante.estado, 'ambiguo');
  assert.equal(K.comprobarEbay(c, ebay({ paisesDeEnvio: ['US'] }), AHORA).envio.estado, 'ambiguo');
  assert.equal(K.comprobarEbay(c, ebay({ paisesDeEnvio: null }), AHORA).envio.estado, 'sin_respuesta');
});

test('eBay: la respuesta de getItem se traduce sin suponer lo que falta', () => {
  const r = hechosDeArticulo({ itemId: 'v1|123|0', price: { value: '25.50', currency: 'EUR' }, conditionId: '1000', estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'IN_STOCK' }],
    shipToLocations: { regionIncluded: [{ regionType: 'COUNTRY', regionId: 'ES' }, { regionType: 'COUNTRY', regionId: 'FR' }], regionExcluded: [{ regionType: 'COUNTRY', regionId: 'FR' }] } });
  assert.deepEqual(r, { precio: 25.5, moneda: 'EUR', existencias: 'IN_STOCK', unidades: null, condicionId: '1000', condicion: null, conVariantes: false, idVariante: '0', aspectos: [], paisesDeEnvio: ['ES'], costeEnvio: null });
  const vacio = hechosDeArticulo({}); assert.equal(vacio.precio, null); assert.equal(vacio.existencias, null); assert.equal(vacio.paisesDeEnvio, null);
  assert.equal(hechosDeArticulo({ itemId: 'v1|123|456' }).conVariantes, true);
});

test('vigencia: otro precio, otra moneda, más de dos días o una fecha futura la anulan', () => {
  const k = K.comprobarEbay(base(), ebay(), AHORA);
  assert.ok(K.comprobacionVigente(base({ comprobacion: k }), AHORA));
  assert.equal(K.comprobacionVigente(base({ comprobacion: k, precio: 26 }), AHORA), null);
  assert.equal(K.comprobacionVigente(base({ comprobacion: k, moneda: 'USD' }), AHORA), null);
  assert.equal(K.comprobacionVigente(base({ comprobacion: k }), new Date('2026-12-30T12:00:00Z')), null);
  assert.equal(K.comprobacionVigente(base({ comprobacion: { ...k, en: '2027-01-05T00:00:00Z' } }), AHORA), null);
});

test('nunca abre la puerta de publicación: sin una persona el candidato no es publicable', () => {
  const c = base({ comprobacion: K.comprobarEbay(base(), ebay(), AHORA) });
  assert.equal(nivel(c).nivel, 'automatica_completa');
  assert.deepEqual(motivosPublicacion(politica, c, AHORA), ['sin_verificacion_comercial']);
  assert.notEqual(T.triar(c, politica, AHORA).clase, 'verificado');
  assert.ok(T.triar(c, politica, AHORA).requisitos.some((r) => r.id === 'descripcion' && r.estado === 'sin_dato' && r.resuelve === 'persona'));
});

test('niveles: cada situación cae en el suyo, con motivo', () => {
  assert.equal(nivel(base()).nivel, 'pendiente_humana');
  assert.equal(nivel(base({ envioAMercado: null })).nivel, 'informacion_insuficiente');
  assert.equal(nivel(base({ origen: { archivo: 'x', sincronizadoEn: '2026-11-20T03:00:00.000Z' } })).nivel, 'caducada');
  assert.equal(T.nivelDe(T.triar(base(), politica, AHORA, 'ficha-1')).nivel, 'duplicado');
  assert.equal(nivel(base({ estado: 'descartado', motivos: ['rechazado_por_el_administrador'] })).nivel, 'rechazado');
  assert.equal(nivel(base({ clasificacion: { categoriaId: null, confianza: 'dudosa', motivo: 'fuera_de_taxonomia:alimentacion' } })).nivel, 'incompatible');
  assert.equal(nivel(base({ comprobacion: K.comprobarEbay(base(), ebay({ condicionId: '3000' }), AHORA) })).nivel, 'incompatible');
  assert.equal(nivel(base({ comprobacion: K.comprobarEbay(base(), ebay({ existencias: 'OUT_OF_STOCK' }), AHORA) })).nivel, 'rechazado');
  assert.equal(nivel(base({ clasificacion: { categoriaId: 'bricolaje-jardin', subcategoriaId: 'bricolaje-jardin--taladros', confianza: 'dudosa', motivo: 'x' } })).nivel, 'pendiente_humana');
  const persona = { varianteId: '1', varianteNombre: 'Única', precio: 25.5, moneda: 'EUR', disponibilidad: 'in_stock', descripcion: 'Taladro percutor inalámbrico con batería y maletín, pensado para trabajos de bricolaje en casa y pequeñas reparaciones.', fuente: 'revision_manual:admin', verificadoEn: AHORA.toISOString(), condicion: 'nuevo' };
  assert.equal(nivel(base({ verificacion: persona })).nivel, 'verificado_por_persona');
});

test('evidencias: cada requisito dice quién lo afirma y cuándo; la persona manda sobre la API', () => {
  const k = K.comprobarEbay(base(), ebay({ existencias: 'OUT_OF_STOCK' }), AHORA);
  const req = (c, id) => T.requisitosDe(c, politica, AHORA).find((r) => r.id === id);
  assert.deepEqual([req(base({ comprobacion: k }), 'variante').procedencia, req(base({ comprobacion: k }), 'variante').en], ['ebay:browse.getItem', AHORA.toISOString()]);
  assert.equal(req(base(), 'precio').procedencia, 'API de aliexpress'); assert.equal(req(base(), 'precio').en, '2026-12-27T03:00:00.000Z'); assert.equal(req(base(), 'categoria').procedencia, 'reglas de TREIDILOR');
  const persona = { varianteId: '1', varianteNombre: 'Única', precio: 25.5, moneda: 'EUR', disponibilidad: 'in_stock', descripcion: 'x', fuente: 'revision_manual:admin', verificadoEn: AHORA.toISOString() };
  assert.equal(req(base({ comprobacion: k, verificacion: persona }), 'disponibilidad').estado, 'probado'); assert.equal(req(base({ comprobacion: k, verificacion: persona }), 'disponibilidad').procedencia, 'revision_manual:admin');
  for (const r of T.requisitosDe(base({ comprobacion: k }), politica, AHORA)) assert.ok(r.procedencia && r.evidencia, r.id);
});

test('ronda: comprueba los prioritarios dentro del cupo, guarda lo que dice la API y no importa nada', async () => {
  const D = await lib('abastecimiento/descubrimiento.ts'); const { getCategories } = await lib('categories.ts'); const { readAffiliateCatalog } = await lib('affiliateCatalog.ts');
  fs.writeFileSync(path.join(DATOS, 'products.json'), '[]'); getCategories();
  const peticiones = [];
  const idDe = (t, i) => { let h = 7; for (const x of `${t}#${i}`) h = (h * 31 + x.charCodeAt(0)) % 1_000_000_007; return `100500${String(h).padStart(10, '0')}`; };
  const restaurar = mockFetch(async (_u, o) => {
    const q = new URLSearchParams(String(o?.body ?? '')); peticiones.push(q.get('method'));
    if (q.get('method').endsWith('sku.detail.get')) return new Response(`{"aliexpress_affiliate_product_sku_detail_get_response":{"resp_result":{"resp_code":200,"result":{"ae_item_sku_info":{"traffic_sku_info_list":[{"sku_id":12000031234567891,"color":"Negro","sale_price_with_tax":"11.50","currency":"EUR","shipping_fees":"0"}]}}}}}`, { status: 200 });
    const t = q.get('keywords'); const product = [1, 2, 3, 4, 5].map((i) => ({ product_id: idDe(t, i), product_title: `${t} modelo ${['alfa', 'beta', 'gamma', 'delta', 'omega'][i - 1]}`, product_detail_url: `https://es.aliexpress.com/item/${idDe(t, i)}.html`, promotion_link: `https://s.click.aliexpress.com/e/_${idDe(t, i)}`,
      product_main_image_url: `https://ae01.alicdn.com/kf/${idDe(t, i)}.jpg`, target_sale_price: '11.50', target_original_price: '12.50', commission_rate: '7.0%', shop_id: `${t.length}${i}`, shop_name: `Tienda ${i} ${t}`, lastest_volume: 10 }));
    return new Response(JSON.stringify({ aliexpress_affiliate_product_query_response: { resp_result: { resp_code: 200, result: { products: { product } } } } }), { status: 200 });
  });
  try {
    const p = politicaPorDefecto(); Object.assign(p.descubrimiento, { activo: true, refrescosPorRonda: 0 }); p.descubrimiento.consultasPorRonda.aliexpress = 14; p.presupuestoApiDiario = 100; p.taxonomia.crearCategorias = true;
    assert.equal(p.descubrimiento.comprobacionesPorRonda, 0, 'apagada por defecto');
    const a = await D.ejecutarRonda({ ahora: AHORA, politica: p }); assert.equal(a.ejecutada, true, a.mensaje); assert.ok(peticiones.every((x) => !x.endsWith('sku.detail.get')));
    peticiones.length = 0; p.descubrimiento.comprobacionesPorRonda = 4; const manana = new Date(AHORA.getTime() + 86_400_000);
    const b = await D.ejecutarRonda({ ahora: manana, politica: p }); assert.equal(b.ronda.error, undefined);
    assert.ok(peticiones.length <= 14, String(peticiones.length)); assert.equal(peticiones.filter((x) => x.endsWith('sku.detail.get')).length, b.ronda.comprobacion.pedidos);
    assert.ok(b.ronda.comprobacion.comprobados > 0, JSON.stringify(b.ronda.comprobacion));
    const con = readAffiliateCatalog().products.filter((x) => x.comprobacion); assert.equal(con.length, b.ronda.comprobacion.comprobados);
    assert.equal(con[0].comprobacion.sku, '12000031234567891', 'el SKU largo no pierde dígitos'); assert.equal(con[0].comprobacion.existencias.estado, 'sin_respuesta');
    assert.equal(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'), '[]');
    const vista = B.bandeja({ filas: D.vistaDescubrimiento(manana).subcategorias.subcategorias, filtros: B.leerFiltros(new URLSearchParams('vnivel=automatica_parcial')), ahora: manana, politica: p });
    assert.equal(vista.coincidencias, con.length, JSON.stringify(vista.porNivel)); assert.deepEqual(vista.filas[0].sugerido, { varianteNombre: 'Negro', sku: '12000031234567891', existencias: false, nuevo: false });
  } finally { restaurar(); }
});
