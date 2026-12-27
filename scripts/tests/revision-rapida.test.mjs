// CATALOGO-UNIFICADO-05 · F4/F5: lo que declara la tienda, el borrador de descripción y la revisión uno a uno. Datos AISLADOS, sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie, apiRequest } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-rapida-');
const AHORA = new Date();
const lib = (f) => import(`../../src/lib/${f}`);
const { construirCandidatos } = await lib('abastecimiento/candidatos.ts');
const { clasificarProducto } = await lib('taxonomia/clasificar.ts');
const { politicaPorDefecto, motivosPublicacion } = await lib('abastecimiento/politica.ts');
const { mapearFilaAwin } = await lib('networks/connectors/awin.ts');
const T = await lib('abastecimiento/triaje.ts');
const K = await lib('abastecimiento/comprobacion.ts');
const V = await lib('abastecimiento/verificacion.ts');
const B = await lib('abastecimiento/bandeja.ts');
const ruta = await import('../../src/pages/api/admin/abastecimiento/verificar-candidato.ts');

const politica = politicaPorDefecto();
const producto = (n, x = {}) => ({ network: 'aliexpress', externalId: `10050090000${String(n).padStart(5, '0')}`, affiliateUrl: `https://s.click.aliexpress.com/e/_${n}`, title: `Consola de videojuegos retro portátil modelo ${n}${n}${n} 4 pulgadas`, price: 39.9, currency: 'EUR',
  mainImage: `https://ae01.alicdn.com/kf/foto${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`, merchantId: `t${n}`, category: 'Consolas', syncedAt: AHORA.toISOString(), mercado: 'ES', availability: 'unknown', inStock: true, sales: 100, ...x });
const clave = (n) => `aliexpress:10050090000${String(n).padStart(5, '0')}:ES`;
const deCache = (l) => construirCandidatos(l, [], { clasificar: (x) => clasificarProducto(x) }).candidatos;
const guardar = (l) => { fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: AHORA.toISOString(), products: l })); fs.writeFileSync(path.join(dir, 'abastecimiento-candidatos.json'), JSON.stringify({ generadoEn: AHORA.toISOString(), candidatos: deCache(l) })); };
const COMPLETA = 'Consola portátil retro con mandos integrados para jugar a títulos clásicos en el sofá o de viaje; la caja incluye el cable de carga.';
const entrada = (n, x = {}) => ({ clave: clave(n), varianteNombre: 'Negra', precio: 39.9, disponibilidad: 'in_stock', descripcion: COMPLETA, confirmo: true, nuevo: true, ...x });

test('Awin: sólo afirma existencias la tienda que lo dice claramente', () => {
  const fila = (stock) => mapearFilaAwin({ aw_product_id: '77', product_name: 'Taladro percutor 20V', aw_deep_link: 'https://www.awin1.com/pclick.php?p=77', merchant_deep_link: 'https://tienda.es/p/77', search_price: '59.90', currency: 'EUR', merchant_name: 'Tienda', aw_image_url: 'https://tienda.es/f.jpg', ...(stock === null ? {} : { in_stock: stock }) })?.availability;
  for (const [stock, esperado] of [['1', 'in_stock'], ['yes', 'in_stock'], ['In Stock', 'in_stock'], ['en stock', 'in_stock'], ['25', 'in_stock'], ['0', 'out_of_stock'], ['no', 'out_of_stock'], ['agotado', 'out_of_stock'], ['consultar', 'unknown'], ['', 'unknown'], [null, 'unknown']]) assert.equal(fila(stock), esperado, String(stock));
});

test('Awin: lo que declara la tienda prueba existencias y estado, no la variante; caduca con la lectura del catálogo', () => {
  const awin = (x = {}) => deCache([producto(1, { network: 'awin', externalId: '40001', affiliateUrl: 'https://www.awin1.com/pclick.php?p=40001&a=1&m=2', availability: 'in_stock', technicalSpecs: { Estado: 'Nuevo' }, ...x })])[0];
  const c = awin(); const t = T.triar(c, politica, AHORA); const r = (id) => t.requisitos.find((q) => q.id === id);
  assert.equal(r('disponibilidad').estado, 'probado'); assert.equal(r('disponibilidad').procedencia, 'awin:catalogo_de_la_tienda');
  assert.equal(r('variante').estado, 'sin_dato'); assert.notEqual(t.clase, 'verificado');
  assert.ok(motivosPublicacion(politica, c, AHORA).includes('sin_verificacion_comercial'), 'sigue haciendo falta una persona');
  assert.equal(awin({ availability: 'unknown', technicalSpecs: {} }).comprobacion, undefined);
  assert.equal(K.comprobacionVigente(awin({ syncedAt: new Date(AHORA.getTime() - 5 * 86_400_000).toISOString() }), AHORA), null);
  assert.equal(deCache([producto(2, { availability: 'in_stock' })])[0].comprobacion, undefined, 'en AliExpress ese campo no lo declara nadie');
});

test('borrador: recoge lo que dice el título y no se puede guardar sin completarlo', () => {
  const c = { titulo: 'Baseus Cargador USB C de 30W, 30 W GaN, cable 1.5 m Bluetooth 5.3 modelo X200', atributos: { marca: 'Baseus' } };
  const b = V.borradorDescripcion(c, { variante: { estado: 'probado', valor: 'Negro', motivo: '' } });
  assert.match(b, /^Producto de la marca Baseus\. Variante: Negro\. Según el anuncio: 30 W, Bluetooth, USB-C\. \[completa:/);
  assert.doesNotMatch(V.borradorDescripcion({ titulo: 'Funda para móvil', atributos: {} }), /anuncio:|Variante|marca/);
  guardar([producto(1)]);
  const r = V.verificarCandidato(entrada(1, { descripcion: `${b} ${COMPLETA}` }), 'admin:x', AHORA, politica);
  assert.equal(r.ok, false); assert.match(r.mensaje, /Completa el borrador/);
});

test('revisión rápida: sólo lo que espera una decisión, y lo decidido no vuelve', () => {
  guardar([producto(1), producto(2), producto(3)]);
  const sub = deCache([producto(1)])[0].clasificacion.subcategoriaId.split('--').slice(0, 2).join('--');
  const filas = [{ id: sub, nombre: 'Consolas', existe: true, visible: false, validos: 0, vendedores: 0, nombresVendedores: [] }];
  const ver = (q) => B.bandeja({ filas, filtros: B.leerFiltros(new URLSearchParams(q)), politica, productos: [], ahora: AHORA });
  const a = ver('vrapida=1'); assert.equal(a.filtros.rapida, true); assert.equal(a.coincidencias, 3);
  assert.equal(a.filas[0].impacto, 'Faltan 3 para abrir «Consolas»'); assert.match(a.filas[0].borrador, /\[completa:/);
  assert.equal(V.verificarCandidato(entrada(1, { segundos: 42.4 }), 'admin:x', AHORA, politica).ok, true);
  assert.equal(B.decidirEnLote({ accion: 'rechazar', claves: [clave(2)], motivo: 'Calidad insuficiente' }, 'admin:x', AHORA).ok, true);
  const b = ver('vvista=todos&vrapida=1'); assert.deepEqual(b.filas.map((f) => f.clave), [clave(3)]); assert.equal(b.ritmo.hoy, 2);
  assert.ok(ver('vvista=todos').coincidencias >= 3, 'la lista completa los sigue enseñando');
});

test('el tiempo por producto sale de lo medido y no se da con menos de 5 medidas', () => {
  const h = (segundos, accion = 'verificar') => ({ en: AHORA.toISOString(), actor: 'admin:x', accion, clave: 'c', resultado: 'guardada', motivos: [], ...(segundos ? { segundos } : {}) });
  assert.deepEqual(V.ritmoVerificacion(AHORA, [h(10), h(20), h(30), h(), h(5, 'rechazar')]), { hoy: 5, medidos: 3, medianaSegundos: null });
  assert.equal(V.ritmoVerificacion(AHORA, [10, 20, 90, 30, 40].map((x) => h(x))).medianaSegundos, 30);
  guardar([producto(1)]); V.verificarCandidato(entrada(1, { segundos: 99_999 }), 'admin:x', AHORA, politica);
  assert.equal(V.historialVerificacion(1)[0].segundos, undefined, 'un tiempo imposible no se anota');
});

test('API: no existe la verificación colectiva; cada producto exige sus propios datos', async () => {
  guardar([producto(1), producto(2)]);
  const cookie = await adminCookie();
  const post = async (body) => { const r = await ruta.POST({ request: apiRequest('/api/admin/abastecimiento/verificar-candidato', { method: 'POST', cookie, body }) }); return [r.status, await r.json()]; };
  const { clave: _, ...sinClave } = entrada(1);
  const [estado, cuerpo] = await post({ accion: 'verificar', claves: [clave(1), clave(2)], ...sinClave });
  assert.equal(estado, 422, JSON.stringify(cuerpo));
  assert.ok(V.candidatosVigentes().every((c) => !c.verificacion), 'no se ha verificado ninguno');
  assert.equal((await post({ accion: 'verificar', ...entrada(1), segundos: 50 }))[0], 200);
  assert.deepEqual(V.candidatosVigentes().map((c) => Boolean(c.verificacion)), [true, false]);
});
