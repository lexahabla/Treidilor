// Verificación comercial asistida (B2, 10/12/2026): una persona aporta variante, existencias y descripción de un candidato de
// AliExpress. Datos AISLADOS, sin red: caché de afiliados y candidatos de prueba.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie, apiRequest } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-verificacion-');
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const AHORA = new Date();
const { construirCandidatos, registroDeImportacion } = await import('../../src/lib/abastecimiento/candidatos.ts');
const { clasificarProducto } = await import('../../src/lib/taxonomia/clasificar.ts');
const { politicaPorDefecto, motivosPublicacion, DIAS_VERIFICACION } = await import('../../src/lib/abastecimiento/politica.ts');
const { readAffiliateCatalog, fusionarEnCatalogoAfiliados } = await import('../../src/lib/affiliateCatalog.ts');
const V = await import('../../src/lib/abastecimiento/verificacion.ts');
const ruta = await import('../../src/pages/api/admin/abastecimiento/verificar-candidato.ts');

const politica = politicaPorDefecto();
const producto = (externalId, title, price, over = {}) => ({
  network: 'aliexpress', externalId, affiliateUrl: 'https://s.click.aliexpress.com/e/_x', directUrl: `https://es.aliexpress.com/item/${externalId}.html`,
  title, price, currency: 'EUR', mainImage: 'https://ae01.alicdn.com/kf/1.jpg', extraImages: [], merchantName: `Tienda ${externalId.slice(-2)}`, merchantId: `t${externalId.slice(-2)}`,
  category: 'Consolas', syncedAt: AHORA.toISOString(), mercado: 'ES', shipToCountry: 'ES', ...over,
});
const CONSOLA = '1005009000000011', RECAMBIO = '1005009000000022';
const DESCRIPCION = 'Consola portátil retro con pantalla de cuatro pulgadas, batería recargable y mandos integrados para jugar a títulos clásicos.';

/** Reconstruye los candidatos desde la caché, como hace cada ronda, y los guarda. */
function ronda() {
  const { candidatos } = construirCandidatos(readAffiliateCatalog().products, [], { clasificar: (x) => clasificarProducto(x) });
  fs.writeFileSync(path.join(dir, 'abastecimiento-candidatos.json'), JSON.stringify({ generadoEn: AHORA.toISOString(), candidatos }));
  return candidatos;
}
const clave = (id) => `aliexpress:${id}:ES`;
const entrada = (over = {}) => ({ clave: clave(CONSOLA), varianteNombre: 'Negra', precio: 39.9, disponibilidad: 'in_stock', descripcion: DESCRIPCION, confirmo: true, nuevo: true, ...over });

fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: AHORA.toISOString(), products: [
  producto(CONSOLA, 'Consola de videojuegos retro portátil 4 pulgadas', 39.9),
  producto(RECAMBIO, 'Rejilla para freidora de aire A20M, cesta doble', 9.5, { category: 'Electrodomésticos' }),
] }));
const inicial = ronda();

test('punto de partida: el candidato es admisible pero no publicable (sin verificación comercial)', () => {
  const c = inicial.find((x) => x.clave === clave(CONSOLA));
  assert.ok(c, 'existe el candidato');
  assert.equal(V.verificable(c, politica, AHORA).ok, true, JSON.stringify(c.motivos));
  assert.deepEqual(motivosPublicacion(politica, c, AHORA), ['sin_verificacion_comercial']);
});

test('construirVerificacion: rechaza precio distinto, descripción corta o en inglés, afirmaciones no comprobables y falta de confirmación', () => {
  const c = inicial.find((x) => x.clave === clave(CONSOLA));
  const motivos = (e) => { const r = V.construirVerificacion(c, entrada(e), 'admin:prueba', AHORA); return r.ok ? [] : r.motivos.join(' | '); };
  assert.match(motivos({ precio: 35 }), /no coincide con el de la API/);
  assert.match(motivos({ descripcion: 'Consola retro portátil.' }), /al menos 80/);
  assert.match(motivos({ descripcion: 'Retro handheld console with a four inch screen, rechargeable battery and built in controls to play classic games.' }), /español/);
  assert.match(motivos({ descripcion: `${DESCRIPCION} Es la más vendida y tiene envío gratis.` }), /rankings de ventas|superlativos/);
  assert.match(motivos({ descripcion: `${DESCRIPCION} Homologada por la DGT.` }), /homologaciones/);
  assert.match(motivos({ confirmo: false }), /confirmar/);
  assert.match(motivos({ nuevo: false }), /artículo es nuevo/);
  assert.match(motivos({ varianteNombre: '  ' }), /variante/);
  const ok = V.construirVerificacion(c, entrada({ precio: 39.9, sku: 'NEGRA-01' }), 'admin:prueba', AHORA);
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.verificacion.precio, ok.verificacion.moneda, ok.verificacion.varianteId, ok.verificacion.fuente], [39.9, 'EUR', `${CONSOLA}:NEGRA-01`, 'revision_manual:admin:prueba']);
});

test('verificar: queda publicable, sobrevive a la siguiente ronda, lo usa el lote y se pierde si cambia el precio', () => {
  const r = V.verificarCandidato(entrada(), 'admin:prueba', AHORA, politica);
  assert.equal(r.ok, true, r.mensaje);
  assert.equal(r.publicable, true, r.mensaje);
  const enCache = readAffiliateCatalog().products.find((p) => p.externalId === CONSOLA);
  assert.equal(enCache.verificacion.fuente, 'revision_manual:admin:prueba');
  // La ronda siguiente reconstruye los candidatos desde la caché: la verificación sigue ahí.
  const c = ronda().find((x) => x.clave === clave(CONSOLA));
  assert.deepEqual(motivosPublicacion(politica, c, AHORA), []);
  // El lote importa la descripción verificada y las existencias confirmadas (no la de la API).
  const reg = registroDeImportacion(c, enCache);
  assert.equal(reg.description, DESCRIPCION);
  assert.equal(reg.availability, 'in_stock');
  // Caduca a los DIAS_VERIFICACION.
  assert.ok(motivosPublicacion(politica, c, new Date(AHORA.getTime() + (DIAS_VERIFICACION + 1) * 86_400_000)).includes('verificacion_caducada_o_sin_fuente'));
  // Historial.
  assert.equal(V.vistaVerificacion({ politica, ahora: AHORA }).historial[0].resultado, 'guardada');
  // Si la API trae otro precio, la sincronización no conserva la verificación.
  fusionarEnCatalogoAfiliados([producto(CONSOLA, 'Consola de videojuegos retro portátil 4 pulgadas', 41.5)]);
  assert.equal(readAffiliateCatalog().products.find((p) => p.externalId === CONSOLA).verificacion, undefined);
  const tras = ronda().find((x) => x.clave === clave(CONSOLA));
  assert.deepEqual(motivosPublicacion(politica, tras, AHORA), ['sin_verificacion_comercial']);
});

test('no se puede verificar lo que no es admisible (un recambio con aviso de calidad) ni lo que no está en la ronda', () => {
  const r = V.verificarCandidato(entrada({ clave: clave(RECAMBIO), precio: 9.5 }), 'admin:prueba', AHORA, politica);
  assert.equal(r.ok, false);
  assert.match(r.mensaje, /no es admisible/);
  assert.equal(V.verificarCandidato(entrada({ clave: 'aliexpress:999:ES' }), 'admin:prueba', AHORA, politica).ok, false);
});

test('anular: quita la verificación de la caché y de los candidatos', () => {
  ronda();
  assert.equal(V.verificarCandidato(entrada({ precio: 41.5 }), 'admin:prueba', AHORA, politica).ok, true);
  assert.equal(V.anularVerificacion(clave(CONSOLA), 'admin:prueba', AHORA).ok, true);
  assert.equal(readAffiliateCatalog().products.find((p) => p.externalId === CONSOLA).verificacion, undefined);
  const guardado = JSON.parse(fs.readFileSync(path.join(dir, 'abastecimiento-candidatos.json'), 'utf8')).candidatos.find((x) => x.clave === clave(CONSOLA));
  assert.equal(guardado.verificacion, null);
});

test('vista: agrupa por subcategoría, primero la que menos válidos tiene, con enlace directo sin afiliado', () => {
  const v = V.vistaVerificacion({ politica, ahora: AHORA, validosPorSub: {} });
  const g = v.grupos.find((x) => x.subcategoriaId === 'electronica-tecnologia--consolas-y-videojuegos');
  assert.ok(g);
  assert.equal(g.pendientes[0].enlace, `https://es.aliexpress.com/item/${CONSOLA}.html`);
  assert.ok(!v.grupos.some((x) => x.pendientes.some((f) => f.clave === clave(RECAMBIO))), 'el recambio no aparece para verificar');
  // Una subcategoría sin categoría en administración no se ofrece: el lote no podría importarla.
  assert.equal(V.vistaVerificacion({ politica, ahora: AHORA, existentes: new Set(['hogar-cocina--textiles']) }).grupos.length, 0);
});

test('vista: a igualdad de válidos, primero la prioridad del plan y luego más vendedores distintos', () => {
  const base = (sub, comercio, i) => ({ ...inicial.find((x) => x.clave === clave(CONSOLA)), clave: `aliexpress:10050090001${String(i).padStart(5, '0')}:ES`, sourceId: `10050090001${String(i).padStart(5, '0')}`, comercio, clasificacion: { categoriaId: sub.split('--')[0], subcategoriaId: sub, familiaId: null, confianza: 'probable', motivo: 'prueba' } });
  const candidatos = [
    base('hogar-cocina--decoracion', 'A', 1), base('hogar-cocina--decoracion', 'B', 2), base('hogar-cocina--decoracion', 'C', 3), // P3, 3 vendedores
    base('deportes-outdoor--fitness-y-gimnasio', 'A', 4), // P1, 1 vendedor
    base('deportes-outdoor--running', 'A', 5), base('deportes-outdoor--running', 'B', 6), // P2, 2 vendedores
    base('electronica-tecnologia--audio-y-sonido', 'A', 7), // P1 pero con 18 válidos en la web
  ];
  const v = V.vistaVerificacion({ candidatos, politica, ahora: AHORA, validosPorSub: { 'electronica-tecnologia--audio-y-sonido': 18 } });
  assert.deepEqual(v.grupos.map((g) => g.subcategoriaId.split('--')[1]), ['fitness-y-gimnasio', 'running', 'decoracion', 'audio-y-sonido']);
});

test('API: verificar exige la sesión de una persona (no el token de automatización) y el mismo origen', async () => {
  const cuerpo = { accion: 'verificar', ...entrada({ precio: 41.5 }) };
  assert.equal((await ruta.POST({ request: apiRequest('/api/admin/abastecimiento/verificar-candidato', { body: cuerpo }) })).status, 401);
  assert.equal((await ruta.POST({ request: apiRequest('/api/admin/abastecimiento/verificar-candidato', { body: cuerpo, token: true }) })).status, 401, 'el token del Director/n8n no verifica');
  const cookie = await adminCookie();
  const ajeno = new Request('http://localhost/api/admin/abastecimiento/verificar-candidato', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  assert.equal((await ruta.POST({ request: ajeno })).status, 403);
  const ok = await ruta.POST({ request: apiRequest('/api/admin/abastecimiento/verificar-candidato', { body: cuerpo, cookie }) });
  const r = await ok.json();
  assert.equal(ok.status, 200, r.message);
  assert.equal(r.publicable, true);
  const mal = await ruta.POST({ request: apiRequest('/api/admin/abastecimiento/verificar-candidato', { body: { ...cuerpo, precio: 1 }, cookie }) });
  assert.equal(mal.status, 422);
  assert.equal((await ruta.GET({ request: apiRequest('/api/admin/abastecimiento/verificar-candidato', { method: 'GET', token: true }) })).status, 200, 'leer la lista sí se puede con el token');
});
