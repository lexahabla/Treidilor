// Fichas publicadas que ya no cumplen los criterios: se marcan «a reevaluar», no se retiran ni se destacan, y se recuperan solas con datos nuevos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-reevaluacion-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const M = await lib('comercio/motor.ts');
const Mt = await lib('comercio/mantenimiento.ts');
const Po = await lib('comercio/portada.ts');
const R = await lib('comercio/reverificacion.ts');
const P = await lib('abastecimiento/politica.ts');
const I = await lib('comercio/investigacion.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const AHORA = new Date('2026-12-07T05:10:00Z');
const hace = (h) => new Date(AHORA.getTime() - h * 3_600_000).toISOString();
const GTIN = '6976367680756', TIPO = 'Relojes inteligentes', CLAVE = 'awin:46000000009:ES', ID = 'mibro-gs-explorer-s-ee5061';
const fuente = (d, titulo, extracto) => ({ titulo, extracto, url: `https://${d}.example/p`, fecha: null });
const fila = { merchant_id: '131533', aw_product_id: '46000000009', merchant_product_id: '77', mpn: 'MI-S', ean: GTIN, brand_name: 'Mibro', product_name: 'Mibro GS Explorer S - Black', merchant_category: 'Smart Watch', search_price: '139.99', currency: 'EUR', in_stock: '1', description: 'Reloj inteligente deportivo con GPS, pantalla AMOLED y resistencia al agua para entrenar y para el uso diario según el fabricante. '.repeat(2), merchant_deep_link: 'https://www.mibrofit.com/products/mibro-gs-explorer-s', aw_deep_link: 'https://www.awin1.com/pclick.php?p=1&a=2&m=131533', merchant_image_url: 'https://x/a.jpg', large_image: 'https://x/b.jpg', aw_image_url: 'https://x/c.jpg' };
const ficha = { url: 'https://www.mibrofit.com/products/mibro-gs-explorer-s', nombre: 'Mibro GS Explorer S - Black', gtin: GTIN, sku: 'MI-S', marca: 'Mibro', precio: 139.99, moneda: 'EUR', disponibilidad: 'in_stock', enviaA: [], costeEnvio: null, imagenes: 3, valoracion: 4.6, opiniones: 367, devolucionDias: null, consultadoEn: hace(5) };
const antigua = { total: 84, dimensiones: { demanda: 35, tendencia: 6, competitividad: 15, rentabilidad: 20, calidad: 8 }, confianza: 'alta', senales: [], sinDatos: [] };
const investigacion = (competencia = {}) => {
  const inv = I.investigacionVacia();
  inv.consultas.d = { clave: `demanda|tipo|${TIPO}`, tipo: 'demanda', ambito: TIPO, fuentes: ['a', 'b', 'c'].map((d, i) => fuente(d, 'Los relojes inteligentes más vendidos', i === 0 ? 'relojes inteligentes populares: Mibro' : 'relojes inteligentes populares')), consultadoEn: hace(1) };
  inv.consultas.t = { clave: `tendencia|tipo|${TIPO}`, tipo: 'tendencia', ambito: TIPO, fuentes: ['d', 'e'].map((d) => fuente(d, 'Relojes inteligentes en tendencia', 'tendencia y novedad en relojes inteligentes')), consultadoEn: hace(1) };
  const k = `competencia|${GTIN}`;
  inv.consultas[k] = { clave: k, tipo: 'competencia', ambito: 'x', consultadoEn: hace(1), fuentes: (competencia.extractos ?? []).map(([d, p]) => fuente(d, 'Mibro GS Explorer S', `por ${p.toFixed(2).replace('.', ',')} €`)), precios: (competencia.directas ?? []).map(([d, p]) => ({ url: `https://${d}.example/p`, dominio: `${d}.example`, precio: p, nombre: 'Mibro GS Explorer S', identidad: 'gtin', consultadoEn: hace(1) })) };
  return inv;
};
function sembrar(competencia) {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.mkdirSync(path.join(DATOS, 'comercio-feeds'));
  fs.writeFileSync(path.join(DATOS, 'comercio-feeds', '131533.json'), JSON.stringify({ descargadoEn: hace(2), filas: [fila] }));
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null }))));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto', portada: false } }));
  const productos = [{ id: ID, title: 'Mibro GS Explorer S', price: 139.99, image: 'https://x/a.jpg', description: 'x'.repeat(120), category_id: 'electronica-tecnologia', affiliateUrl: 'https://www.awin1.com/pclick.php?p=1&a=2&m=131533', merchant: 'Mibro', network: 'awin', link_status: 'active', inStock: true, lastPriceSync: hace(5), specs: { a: 'b' } }];
  for (let i = 1; i <= 6; i++) productos.push({ ...productos[0], id: `otro-${i}`, title: `Otro ${i}`, category_id: 'hogar-cocina', affiliateUrl: 'https://s.click.aliexpress.com/e/_x' });
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify(productos));
  fs.writeFileSync(path.join(DATOS, 'comercio-productos.json'), JSON.stringify({ items: { [CLAVE]: { clave: CLAVE, estado: 'PUBLISHED', titulo: 'Mibro GS Explorer S - Black', marca: 'Mibro', gtin: GTIN, sku: '77', tipo: TIPO, raiz: 'electronica-tecnologia', precio: 139.99, anuncianteId: '131533', comercio: 'Mibro', urlComercio: ficha.url, razones: [], descubiertoEn: hace(30), actualizadoEn: hace(30), ficha, productId: ID, publicadoEn: hace(10), puntuacion: antigua, decision: 'seleccionado' } } }));
  fs.writeFileSync(path.join(DATOS, 'comercio-investigacion.json'), JSON.stringify(investigacion(competencia)));
  for (const p of productos) R.vigilar({ productId: p.id, red: p.network === 'awin' ? 'awin' : 'aliexpress', sourceId: '1', verificadoEn: hace(1), precio: p.price });
}
const registro = () => M.leerProductosComerciales()[CLAVE];
const politica = () => P.cargarPolitica().politica;

test('GS Explorer S con extractos: se marca «a reevaluar» (menos de 80, confianza media), sin retirarla ni tocar su puntuación registrada', () => {
  sembrar({ extractos: [['pccomponentes', 143.99], ['ksixmobile', 159.99]] });
  const r = M.reevaluarPublicados([fila], AHORA, politica());
  assert.deepEqual([r.revisados, r.cambios], [1, 1]);
  const reg = registro();
  assert.equal(reg.revision.estado, 'reevaluar');
  assert.ok(reg.revision.total >= 70 && reg.revision.total < 80, String(reg.revision.total)); assert.equal(reg.revision.confianza, 'media'); assert.equal(reg.revision.decision, 'observacion');
  assert.equal(reg.puntuacion.total, 84, 'la puntuación registrada no se altera');
  assert.equal(reg.estado, 'PUBLISHED'); assert.equal(reg.productId, ID);
  const ficha = JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8')).find((p) => p.id === ID);
  assert.equal(ficha.retirado, undefined, 'la ficha pública sigue ahí');
  assert.equal(M.reevaluarPublicados([fila], AHORA, politica()).cambios, 0, 'idempotente');
});

test('lo marcado no se destaca en la portada, y el mantenimiento lo detecta y avisa', async () => {
  sembrar({ extractos: [['pccomponentes', 143.99], ['ksixmobile', 159.99]] });
  assert.ok(Po.productosElegibles(AHORA).some((p) => p.id === ID), 'antes de marcarla es elegible');
  M.reevaluarPublicados([fila], AHORA, politica());
  assert.ok(Po.productosARevisar().has(ID));
  assert.ok(!Po.productosElegibles(AHORA).some((p) => p.id === ID), 'ya no se destaca');
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  const t = e.tareas.find((x) => x.id === 'publicados');
  assert.deepEqual(t.datos.marcados, [ID]);
  assert.ok(t.hallazgos.some((h) => h.tipo === 'publicado_a_reevaluar' && h.clase === 'humano'));
});

test('con datos nuevos (dos lecturas directas) la ficha supera los criterios y la marca se quita sola', () => {
  sembrar({ extractos: [['pccomponentes', 143.99], ['ksixmobile', 159.99]] });
  M.reevaluarPublicados([fila], AHORA, politica());
  assert.ok(registro().revision);
  fs.writeFileSync(path.join(DATOS, 'comercio-investigacion.json'), JSON.stringify(investigacion({ directas: [['a', 150], ['b', 160]] })));
  const r = M.reevaluarPublicados([fila], AHORA, politica());
  assert.equal(r.cambios, 1);
  assert.equal(registro().revision, undefined);
  assert.ok(Po.productosElegibles(AHORA).some((p) => p.id === ID), 'vuelve a poder destacarse');
});

test('el ciclo comercial busca precios de la competencia para lo publicado a reevaluar', async () => {
  sembrar({ extractos: [['pccomponentes', 143.99]] });
  M.reevaluarPublicados([fila], AHORA, politica());
  fs.writeFileSync(path.join(DATOS, 'comercio-investigacion.json'), JSON.stringify({ ...investigacion({ extractos: [['pccomponentes', 143.99]] }), consultas: { d: investigacion().consultas.d, t: investigacion().consultas.t } }));
  const consultas = [];
  const fetchImpl = async (u) => (String(u).includes('trends.google') ? new Response('<rss></rss>') : new Response('', { status: 404 }));
  const buscar = async (i) => { consultas.push(i.query); return { ok: true, results: [] }; };
  const r = await M.ejecutarCiclo({ ahora: AHORA, filas: async () => [fila], fetchImpl, buscar, pausaMs: 0 });
  assert.equal(r.ejecutado, true, r.mensaje);
  assert.ok(consultas.some((q) => /Mibro/.test(q) && /precio/.test(q)), JSON.stringify(consultas));
  assert.equal(registro().estado, 'PUBLISHED', 'el ciclo no la vuelve a evaluar como candidata ni cambia su estado');
  assert.equal(registro().puntuacion.total, 84);
});
