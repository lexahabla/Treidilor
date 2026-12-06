// Navegación del panel (fuente única), contrato de rutas, permisos del menú y Resumen ejecutivo. Sin red; datos aislados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-panel-');
const restaurar = mockFetch(async () => { throw new Error('el panel no usa la red'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const Nav = await lib('admin/navegacion.ts');
const Res = await lib('admin/resumenEjecutivo.ts');

const master = { master: true }; const admin = { master: false };
const rutaBase = (r) => r.replace(/#.*$/, '');

test('siete áreas en el orden aprobado y Herramientas avanzadas como grupo secundario', () => {
  assert.deepEqual(Nav.AREAS.map((a) => a.id), ['resumen', 'catalogo', 'abastecimiento', 'trafico', 'marketing', 'portada', 'avanzadas']);
  assert.equal(Nav.AREAS.filter((a) => a.avanzada).length, 1); assert.equal(Nav.AREAS.at(-1).avanzada, true);
  const ids = (a) => Nav.AREAS.find((x) => x.id === a).entradas.map((e) => e.id);
  assert.deepEqual(ids('catalogo'), ['products', 'affiliates', 'categories']);
  assert.deepEqual(ids('abastecimiento'), ['abastecimiento', 'director-ia']);
  assert.deepEqual(ids('marketing'), ['marketing', 'editorial', 'campanas']);
  assert.deepEqual(ids('avanzadas'), ['desarrollo-ia', 'transparency', 'usuarios']);
});

test('ninguna entrada del menú anterior se pierde: cada ruta conservada está enlazada o es una subpágina/redirección documentada', () => {
  const enlaces = new Set(Nav.rutasDelMenu(master).map(rutaBase));
  const subpaginasMarketing = /^\/upayp1b4\/marketing\/(usuarios|market-map|calendario|market-action|tendencias)$/;
  const auxiliares = new Set(['/upayp1b4/perfil', '/upayp1b4/curation', '/upayp1b4/amazon-import', '/upayp1b4/trafico-ventas/guia']);
  for (const { ruta } of Nav.RUTAS_CONSERVADAS) {
    const base = rutaBase(ruta);
    const dentro = enlaces.has(base) || [...Nav.rutasDelMenu(master)].some((r) => r === ruta) || ruta === '/upayp1b4?section=analytics';
    assert.ok(dentro || subpaginasMarketing.test(base) || auxiliares.has(base), `ruta sin destino en el menú: ${ruta}`);
  }
  // Las 12 entradas del menú antiguo siguen existiendo con su ruta real.
  for (const r of ['/upayp1b4?section=products', '/upayp1b4?section=affiliates', '/upayp1b4/abastecimiento', '/upayp1b4?section=categories', '/upayp1b4?section=transparency', '/upayp1b4?section=desarrollo-ia', '/upayp1b4/director-ia', '/upayp1b4/marketing', '/upayp1b4/portada', '/upayp1b4/editorial', '/upayp1b4/campanas']) assert.ok(Nav.rutasDelMenu(master).includes(r), r);
  assert.ok(Nav.rutasDelMenu(master).includes('/upayp1b4/trafico-ventas/'), 'Tráfico y ventas: acceso principal');
});

test('los ids que pasan las páginas resuelven a su área (también los heredados)', () => {
  const casos = { resumen: 'resumen', products: 'catalogo', affiliates: 'catalogo', categories: 'catalogo', abastecimiento: 'abastecimiento', 'director-ia': 'abastecimiento', analytics: 'trafico', marketing: 'marketing', editorial: 'marketing', campanas: 'marketing', portada: 'portada', 'desarrollo-ia': 'avanzadas', transparency: 'avanzadas', usuarios: 'avanzadas' };
  for (const [id, area] of Object.entries(casos)) assert.equal(Nav.areaDeActivo(id)?.id, area, id);
});

test('Director IA solo aparece para el master; el resto del menú es igual', () => {
  const para = (u) => Nav.areasVisibles(u).flatMap((a) => a.entradas.map((e) => e.id));
  assert.ok(para(master).includes('director-ia')); assert.ok(!para(admin).includes('director-ia')); assert.ok(!para(null).includes('director-ia'));
  assert.deepEqual(para(master).filter((x) => x !== 'director-ia'), para(admin));
  assert.ok(!Nav.rutasDelMenu(admin).includes('/upayp1b4/director-ia'));
});

test('el servidor sigue protegiendo Director IA y las páginas (el menú no es la protección)', () => {
  const leer = (f) => fs.readFileSync(path.resolve('src/pages/upayp1b4', f), 'utf8');
  assert.match(leer('director-ia.astro'), /if \(!sessionUser\.master\) return Astro\.redirect\('\/upayp1b4\/perfil'\)/);
  for (const f of ['resumen.astro', 'abastecimiento/index.astro', 'portada.astro', 'editorial.astro', 'campanas.astro', 'marketing/index.astro', 'trafico-ventas/index.astro', 'usuarios.astro']) assert.match(leer(f), /role !== 'admin'\) return Astro\.redirect\('\/upayp1b4\/perfil'\)/, f);
  const monolito = fs.readFileSync(path.resolve('src/pages/upayp1b4.astro'), 'utf8');
  assert.match(monolito, /login\.role === 'admin' \? '\/upayp1b4\/resumen' : '\/upayp1b4\/perfil'/, 'el login lleva al Resumen solo a administradores');
  assert.match(monolito, /method === 'GET' && !Astro\.url\.searchParams\.has\('section'\)/, 'la raíz redirige solo en GET y sin ?section=');
  assert.ok(monolito.indexOf("sessionUser.role !== 'admin'") < monolito.indexOf("redirect('/upayp1b4/resumen', 302)"), 'primero se comprueba el rol y después se redirige');
});

/* ───────── Resumen ejecutivo ───────── */
const AHORA = new Date('2026-12-07T08:00:00Z');
const hace = (d) => new Date(AHORA.getTime() - d * 86_400_000).toISOString();
const bloque = (r, id) => r.bloques.find((b) => b.id === id);
const dato = (b, etiqueta) => b.datos.find((d) => d.etiqueta === etiqueta);
function limpiar() { for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true }); fs.writeFileSync(path.join(DATOS, 'products.json'), '[]'); }

test('Resumen con datos vacíos: no inventa cifras, comisiones dice «Sin datos importados» (nunca 0 €)', () => {
  limpiar();
  const r = Res.construirResumen(AHORA);
  assert.deepEqual(r.bloques.map((b) => b.id), ['portada-comercial', 'catalogo', 'comercial', 'mantenimiento', 'fuentes', 'trafico', 'comisiones']);
  const c = bloque(r, 'comisiones'); assert.equal(c.estado, 'sin_datos'); assert.equal(dato(c, 'Comisiones confirmadas').valor, 'Sin datos importados');
  assert.doesNotMatch(JSON.stringify(c), /0\s?€|0\.00/);
  assert.equal(bloque(r, 'comercial').estado, 'sin_datos'); assert.equal(dato(bloque(r, 'comercial'), 'Último ciclo').valor, null);
  assert.equal(dato(bloque(r, 'catalogo'), 'Productos en la tienda').valor, 0);
});

test('Resumen: tienda, registro del motor y borradores son cifras distintas con definición y fuente; los estados no se suman', () => {
  limpiar();
  const prod = (n) => ({ id: `p-${n}`, slug: `p-${n}`, title: `Producto de prueba ${n} con nombre largo`, price: 20 + n, image: '/favicon.svg', description: 'Descripción suficiente del producto de prueba para validar.', category_id: 'electronica-tecnologia', affiliateUrl: 'https://s.click.aliexpress.com/e/_o1', link_status: 'active', network: 'aliexpress', merchant: 'AliExpress', sourceId: `AE-${1005000000000 + n}`, inStock: true, specs: {}, lastPriceSync: hace(1) });
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify([1, 2, 3].map(prod)));
  const reg = (k, estado) => [k, { clave: k, estado, titulo: k, marca: '', gtin: '', sku: '', tipo: 'x', raiz: null, precio: 1, anuncianteId: 'a', comercio: 'c', urlComercio: null }];
  fs.writeFileSync(path.join(DATOS, 'comercio-productos.json'), JSON.stringify({ items: Object.fromEntries([reg('a', 'PUBLISHED'), reg('b', 'RESEARCHED'), reg('c', 'RESEARCHED'), reg('d', 'DRAFT'), reg('e', 'REJECTED')]) }));
  fs.writeFileSync(path.join(DATOS, 'comercio-borradores.json'), JSON.stringify({ items: { x: { clave: 'x', red: 'awin', titulo: 't', precio: 1, categoria: null, faltan: ['gtin'], procedencia: {}, descubiertoEn: hace(2), actualizadoEn: hace(1) }, y: { clave: 'y', red: 'amazon', titulo: 't2', precio: 1, categoria: null, faltan: ['imagen'], procedencia: {}, descubiertoEn: hace(2), actualizadoEn: hace(1) } } }));
  const c = bloque(Res.construirResumen(AHORA), 'catalogo');
  assert.equal(dato(c, 'Productos en la tienda').valor, 3); assert.equal(dato(c, 'Publicados por el motor comercial').valor, 1); assert.equal(dato(c, 'Borradores del motor').valor, 2);
  for (const d of c.datos) { assert.ok(d.definicion.length > 20, d.etiqueta); assert.ok(d.fuente, d.etiqueta); }
  const estados = Object.fromEntries(c.listas[0].filas.map(([k, v]) => [k.match(/\((\w+)\)$/)[1], v])); assert.deepEqual(estados, { RESEARCHED: 2, PUBLISHED: 1, DRAFT: 1, REJECTED: 1 });
  assert.match(c.aviso, /no existe un único contador/);
});

test('Resumen: comisiones confirmadas por moneda solo con operaciones aprobadas o pagadas; un archivo dañado es «No disponible»', () => {
  limpiar();
  const op = (n, estado, comision, moneda = 'EUR') => ({ clave: `k${n}`, plataforma: 'amazon', fuente: 'informe', origenInforme: 'x', importacionId: 'i', atribucion: 'sin', tipo: 'venta', estado, moneda, comision, creadaEn: hace(1), actualizadaEn: hace(1) });
  fs.writeFileSync(path.join(DATOS, 'ventas-afiliados.json'), JSON.stringify({ version: 1, operaciones: [op(1, 'aprobada', 2.5), op(2, 'pagada', 1.25), op(3, 'pendiente', 99), op(4, 'cancelada', 50), op(5, 'pagada', 3, 'USD')], importaciones: [{ id: 'i', fecha: hace(1) }] }));
  const c = bloque(Res.construirResumen(AHORA), 'comisiones');
  assert.equal(c.estado, 'ok'); assert.equal(dato(c, 'Comisiones confirmadas (aprobadas o pagadas)').valor, '3.75 EUR · 3.00 USD'); assert.equal(dato(c, 'Operaciones importadas').valor, 5);
  fs.writeFileSync(path.join(DATOS, 'ventas-afiliados.json'), '{roto');
  assert.equal(bloque(Res.construirResumen(AHORA), 'comisiones').estado, 'no_disponible');
});

test('Resumen: una fuente que falla solo afecta a su tarjeta; las fuentes desactivadas no se cuentan como operativas', () => {
  limpiar();
  fs.writeFileSync(path.join(DATOS, 'comercio-estado.json'), '{roto');
  const r = Res.construirResumen(AHORA);
  assert.equal(r.bloques.length, 7);
  const f = bloque(r, 'fuentes'); const operativas = dato(f, 'Fuentes operativas').valor;
  assert.ok(operativas < dato(f, 'Fuentes registradas').valor, 'hay fuentes no operativas y no se cuentan');
  assert.ok(f.listas[0].filas.every(([, e]) => typeof e === 'string'));
});

test('Resumen: la última ejecución, el próximo ciclo y las incidencias salen de los registros reales', () => {
  limpiar();
  const ej = { clave: 'com-20261207', empezada: hace(0.2), terminada: hace(0.19), modo: 'auto', actor: 'programador', metricas: { consultas: 3, filas: 40, descubiertos: 10, enriquecidos: 8, seleccionados: 1, observacion: 0, descartados: 2, borradores: 4, listos: 1, publicados: 0, publicables: 0, revalidados: 0, actualizados: 0, retirados: 0, repuestos: 0, borradoresImportados: 0, asinDetectados: 0, fuentesNuevas: 0, preciosDeCompetencia: 0 }, publicacion: { mensaje: 'Sin candidatos de confianza alta', seleccion: [], excluidos: {}, productos: [] }, errores: ['feed:presupuesto_api_agotado'] };
  fs.writeFileSync(path.join(DATOS, 'comercio-estado.json'), JSON.stringify({ ejecuciones: [ej], ajustes: [] }));
  fs.writeFileSync(path.join(DATOS, 'comercio-mantenimiento.json'), JSON.stringify({ ejecuciones: [{ clave: 'mant-20261207', empezada: hace(0.1), terminada: hace(0.09), actor: 'programador', estado: 'completa', tareas: [], totales: { detectado: 4, correccion_segura: 1, investigar: 2, humano: 3 } }] }));
  const r = Res.construirResumen(AHORA);
  const c = bloque(r, 'comercial'); assert.match(dato(c, 'Último ciclo').valor, /com-20261207 · programador/); assert.equal(dato(c, 'Estado de la última ejecución').valor, 'Terminó con errores');
  const m = bloque(r, 'mantenimiento'); assert.equal(dato(m, 'Incidencias detectadas').valor, 10); assert.equal(dato(m, 'Requieren intervención humana').valor, 3);
  assert.ok(r.incidencias.some((i) => /intervención humana/.test(i.texto)) && r.incidencias.some((i) => /error/.test(i.texto)));
});
