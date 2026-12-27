// Módulo editorial, campañas/banners, rendimiento y mantenimiento. Datos aislados; sin red.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch, adminCookie, apiRequest } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-editorial-');
const restaurar = mockFetch(async () => { throw new Error('el módulo editorial y las campañas no usan la red'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const Ar = await lib('editorial/articulos.ts');
const Ca = await lib('editorial/calidad.ts');
const Re = await lib('editorial/resolver.ts');
const Te = await lib('editorial/temas.ts');
const Seo = await lib('editorial/seo.ts');
const Cm = await lib('campanas/campanas.ts');
const Rd = await lib('campanas/rendimiento.ts');
const Mt = await lib('comercio/mantenimiento.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const AHORA = new Date('2026-12-07T10:00:00Z');
mock.timers.enable({ apis: ['Date'], now: AHORA }); // el catálogo público caduca los precios con el reloj real
const hace = (d) => new Date(AHORA.getTime() - d * 86_400_000).toISOString();
const raiz = (id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null });
const prod = (n, extra = {}) => ({ id: `p-${n}`, slug: `producto-${n}`, title: `Auriculares de prueba modelo ${n} bluetooth`, price: 20 + n, image: `https://cdn.example.com/img${n}.jpg`, description: 'Descripción suficiente del producto de prueba, con más de cuarenta caracteres.', category_id: 'electronica-tecnologia', category: 'Electrónica y tecnología', affiliateUrl: 'https://s.click.aliexpress.com/e/_oAbC123', link_status: 'active', network: 'aliexpress', merchant: 'AliExpress', sourceId: `AE-${1005000000000 + n}`, inStock: true, specs: { Autonomía: `${10 + n} h`, Peso: `${50 + n} g` }, lastPriceSync: hace(1), extra: { refresh: { lastVerifiedAt: hace(1) } }, ...extra });
function sembrar(productos = [1, 2, 3, 4, 5, 6].map((n) => prod(n))) {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify(productos));
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(RAICES_APROBADAS.map(raiz)));
}
const soloProductos = (productos) => fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify(productos));
const lorem = (n) => Array.from({ length: n }, (_, i) => `palabra${i % 40}`).join(' ');
const texto = (n) => `${lorem(n)}.\n\n${lorem(n)}.`;
const contenidoGuia = (extra = {}) => ({
  tipo: 'guia', titulo: 'Cómo elegir unos auriculares bluetooth para el día a día', resumen: 'Qué mirar al comprar auriculares bluetooth: autonomía, peso y uso previsto, con los datos reales de las fichas del catálogo.', categoriaId: 'electronica-tecnologia',
  secciones: [
    { id: 's1', titulo: 'Qué debes mirar', texto: texto(70), origen: 'editorial', productos: ['p-1', 'p-2'] },
    { id: 's2', titulo: 'Autonomía y peso', texto: texto(70), origen: 'datos', productos: ['p-3'] },
    { id: 's3', titulo: 'Qué dice el fabricante', texto: texto(70), origen: 'fabricante' },
  ], ...extra,
});
const contenidoComp = (extra = {}) => ({
  tipo: 'comparativa', titulo: 'Comparativa de dos auriculares bluetooth económicos', resumen: 'Comparamos dos auriculares bluetooth por autonomía y peso usando los datos de sus fichas, con limitaciones y para quién encaja cada uno.', categoriaId: 'electronica-tecnologia',
  secciones: [{ id: 's1', titulo: 'Cómo comparamos', texto: texto(150), origen: 'editorial', productos: ['p-1', 'p-2'] }],
  comparativa: { productos: ['p-1', 'p-2'], caracteristicas: ['Autonomía', 'Peso'], analisis: { 'p-1': { limitaciones: 'No consta resistencia al agua en su ficha del catálogo.', paraQuien: 'Quien busca un uso diario sencillo y barato.' }, 'p-2': { limitaciones: 'Su peso es algo mayor según la ficha del catálogo.', paraQuien: 'Quien prioriza algo más de autonomía en trayectos.' } } }, ...extra,
});
const evaluar = (a) => Ar.evaluar(a);

test('resolver: el precio solo se muestra con verificación reciente; un retirado no es vigente', () => {
  sembrar([prod(1), prod(2, { extra: { refresh: { lastVerifiedAt: hace(40) } }, lastPriceSync: hace(40) }), prod(3, { retirado: true })]);
  const c = Re.resolverCatalogo(AHORA);
  assert.equal(c.get('p-1').precio, 21); assert.ok(c.get('p-1').precioVerificadoEn);
  assert.equal(c.get('p-2').precio, null, 'precio no verificado hace 40 días: no se muestra como actual');
  assert.equal(Re.resolverIds(['p-3'], c)[0].vigente, false, 'retirado: no vigente');
  assert.match(c.get('p-1').salida, /^\/checkout\//);
});

test('guía: se guarda como borrador, supera los controles y se publica; el flujo de estados se respeta', () => {
  sembrar();
  const a = Ar.guardarArticulo({ contenido: contenidoGuia() }, 'tester', AHORA);
  assert.equal(a.estado, 'borrador'); assert.equal(a.versiones.length, 1); assert.match(a.slug, /^[a-z0-9-]+$/);
  assert.deepEqual(evaluar(a).errores, []);
  assert.throws(() => Ar.cambiarEstado(a.id, 'publicado', 'tester', {}, AHORA), (e) => e.codigo === 'transicion_no_permitida', 'no se salta revisión y aprobación');
  Ar.cambiarEstado(a.id, 'revision', 'tester', {}, AHORA); Ar.cambiarEstado(a.id, 'aprobado', 'tester', {}, AHORA);
  const p = Ar.cambiarEstado(a.id, 'publicado', 'tester', {}, AHORA).articulo;
  assert.equal(p.estado, 'publicado'); assert.ok(p.publicadoEn);
  assert.equal(Ar.publicados().length, 1);
});

test('calidad: bloquea texto corto, afirmaciones no respaldadas, productos inexistentes e imágenes externas', () => {
  sembrar();
  const mal = Ar.guardarArticulo({ contenido: contenidoGuia({ titulo: 'Guía corta de prueba de auriculares', secciones: [{ id: 's1', titulo: 'Única', texto: 'Hemos probado estos auriculares y son los más vendidos con miles de ventas. Oferta limitada solo hoy.', origen: 'editorial', productos: ['no-existe'] }], imagen: 'https://externo.example.com/a.jpg', imagenAlt: '' }) }, 'tester', AHORA);
  const r = evaluar(mal); const e = r.errores.join(' | ');
  assert.equal(r.puedePublicar, false);
  assert.match(e, /pruebas propias/); assert.match(e, /ventas o popularidad/); assert.match(e, /urgencia/); assert.match(e, /ya no está en el catálogo/); assert.match(e, /insuficiente/); assert.match(e, /imagen debe ser una ruta propia/);
  Ar.cambiarEstado(mal.id, 'revision', 'tester', {}, AHORA);
  assert.throws(() => Ar.cambiarEstado(mal.id, 'aprobado', 'tester', {}, AHORA), (x) => x.codigo === 'controles_no_superados' && x.estado === 422);
});

test('comparativa: exige 2 productos, características existentes y limitaciones; la tabla sale del catálogo', () => {
  sembrar();
  const ok = Ar.guardarArticulo({ contenido: contenidoComp() }, 'tester', AHORA); assert.deepEqual(evaluar(ok).errores, []);
  const sin = Ar.guardarArticulo({ contenido: contenidoComp({ titulo: 'Comparativa sin análisis de dos auriculares', comparativa: { productos: ['p-1', 'p-2'], caracteristicas: ['Autonomía', 'Inexistente'], analisis: {} } }) }, 'tester', AHORA);
  const e = evaluar(sin).errores.join(' | '); assert.match(e, /limitaciones/); assert.match(e, /Inexistente/);
  const una = Ar.guardarArticulo({ contenido: contenidoComp({ titulo: 'Comparativa con un único producto elegido', comparativa: { productos: ['p-1'], caracteristicas: ['Autonomía', 'Peso'], analisis: {} } }) }, 'tester', AHORA);
  assert.match(evaluar(una).errores.join(' '), /al menos 2 productos/);
});

test('duplicados: título casi idéntico y contenido calcado se bloquean; la URL no se repite', () => {
  sembrar();
  Ar.guardarArticulo({ contenido: contenidoGuia() }, 'tester', AHORA);
  const dup = Ar.guardarArticulo({ contenido: contenidoGuia({ titulo: 'Cómo elegir unos auriculares bluetooth para el día a día de uso' }), slug: 'otra-url' }, 'tester', AHORA);
  assert.match(evaluar(dup).errores.join(' '), /casi idéntico|se parece demasiado/);
  assert.throws(() => Ar.guardarArticulo({ contenido: contenidoGuia({ titulo: 'Cómo elegir unos auriculares bluetooth para el día a día' }) }, 'tester', AHORA), (e) => e.codigo === 'slug_repetido');
});

test('editar un publicado lo devuelve a revisión, conserva versiones y permite restaurar; la URL publicada no cambia', () => {
  sembrar();
  const a = Ar.guardarArticulo({ contenido: contenidoGuia() }, 'tester', AHORA);
  for (const e of ['revision', 'aprobado', 'publicado']) Ar.cambiarEstado(a.id, e, 'tester', {}, AHORA);
  const editado = Ar.guardarArticulo({ id: a.id, revision: Ar.leerDocumento().articulos[0].revision, contenido: contenidoGuia({ resumen: 'Resumen modificado: qué mirar al comprar auriculares bluetooth según autonomía, peso y uso previsto del comprador.' }) }, 'tester', AHORA);
  assert.equal(editado.estado, 'revision'); assert.equal(Ar.publicados().length, 0, 'deja de mostrarse hasta pasar otra vez los controles');
  assert.throws(() => Ar.guardarArticulo({ id: a.id, slug: 'otra', contenido: contenidoGuia({ resumen: 'Otro resumen distinto para forzar el cambio de contenido del artículo ya publicado antes.' }) }, 'tester', AHORA), (e) => e.codigo === 'slug_publicado');
  assert.throws(() => Ar.guardarArticulo({ id: a.id, revision: 1, contenido: contenidoGuia() }, 'tester', AHORA), (e) => e.codigo === 'conflicto', 'revisión obsoleta: 409');
  const antes = Ar.leerDocumento().articulos[0]; assert.ok(antes.versiones.length >= 3);
  const rest = Ar.restaurarVersion(a.id, 1, 'tester', AHORA); assert.equal(rest.titulo, contenidoGuia().titulo); assert.match(rest.resumen, /Qué mirar al comprar/);
});

test('programar: el mantenimiento publica a su hora lo aprobado que sigue superando los controles; no publica lo que dejó de cumplir', () => {
  sembrar();
  const a = Ar.guardarArticulo({ contenido: contenidoGuia() }, 'tester', AHORA);
  for (const e of ['revision', 'aprobado']) Ar.cambiarEstado(a.id, e, 'tester', {}, AHORA);
  const futura = new Date(AHORA.getTime() + 3_600_000).toISOString();
  const prog = Ar.cambiarEstado(a.id, 'publicado', 'tester', { programadoPara: futura }, AHORA).articulo;
  assert.equal(prog.estado, 'aprobado'); assert.equal(prog.programadoPara, futura);
  assert.equal(Ar.mantenerEditorial(AHORA).publicadosAhora.length, 0, 'aún no es la hora');
  assert.deepEqual(Ar.mantenerEditorial(new Date(AHORA.getTime() + 7_200_000)).publicadosAhora, [a.id]);
  assert.equal(Ar.publicados().length, 1);
  // Con un producto retirado a posteriori, el publicado pasa a revisión (nunca queda un enlace roto en la web).
  soloProductos([1, 2, 3, 4, 5, 6].map((n) => prod(n, n === 1 ? { retirado: true } : {})));
  const r = Ar.mantenerEditorial(new Date(AHORA.getTime() + 8_000_000));
  assert.equal(r.devueltosARevision.length, 1); assert.equal(Ar.publicados().length, 0); assert.ok(Ar.leerDocumento().articulos[0].avisos.length);
});

test('eliminar: solo borradores o archivados', () => {
  sembrar();
  const a = Ar.guardarArticulo({ contenido: contenidoGuia() }, 'tester', AHORA);
  for (const e of ['revision', 'aprobado', 'publicado']) Ar.cambiarEstado(a.id, e, 'tester', {}, AHORA);
  assert.throws(() => Ar.eliminarArticulo(a.id), (e) => e.codigo === 'no_eliminable');
  Ar.cambiarEstado(a.id, 'archivado', 'tester', {}, AHORA); Ar.eliminarArticulo(a.id); assert.equal(Ar.leerDocumento().articulos.length, 0);
});

test('temas: propone para categorías con catálogo y sin cobertura; no crea artículos; no repite', () => {
  sembrar([1, 2, 3, 4, 5, 6, 7].map((n) => prod(n)));
  const r = Te.proponerTemas(AHORA, true);
  assert.equal(r.nuevas.length, 1); assert.equal(Ar.leerDocumento().articulos.length, 0); assert.equal(r.nuevas[0].categoriaId, 'electronica-tecnologia');
  assert.equal(Te.proponerTemas(AHORA, true).nuevas.length, 0, 'no repite una propuesta pendiente');
});

test('datos estructurados: Article, BreadcrumbList e ItemList sin precios ni valoraciones', () => {
  sembrar();
  const a = Ar.guardarArticulo({ contenido: contenidoGuia() }, 'tester', AHORA); const cat = Re.resolverCatalogo(AHORA);
  const d = Seo.datosEstructurados(a, 'https://treidilor.com', Re.resolverIds(['p-1', 'p-2'], cat), null);
  const json = JSON.stringify(d); assert.equal(d.length, 3); assert.match(json, /"@type":"Article"/); assert.match(json, /BreadcrumbList/); assert.match(json, /ItemList/);
  assert.doesNotMatch(json, /price|aggregateRating|review|availability/i);
});

/* ───────── campañas ───────── */
const campana = (extra = {}) => ({ nombre: 'Auriculares destacados', plantilla: 'producto', ubicacion: 'portada-principal', titular: 'Auriculares bluetooth para cada día', subtitulo: 'Una selección con precio comprobado en varios comercios.', boton: { texto: 'Ver la ficha', destino: { tipo: 'producto', id: 'p-1' } }, imagen: { origen: 'producto', productoId: 'p-1', alt: 'Auriculares' }, fondo: 'oscuro', ...extra });

test('campaña: se guarda borrador, supera controles, se activa y es visible; editarla la devuelve a borrador', () => {
  sembrar();
  const c = Cm.guardarCampana({ contenido: campana() }, 'tester', AHORA); assert.equal(c.estado, 'borrador');
  assert.equal(Cm.campanasVisibles(AHORA).length, 0, 'un borrador no se ve');
  Cm.cambiarEstadoCampana(c.id, 'activa', 'tester', AHORA);
  const v = Cm.campanasVisibles(AHORA); assert.equal(v.length, 1); assert.equal(v[0].href, '/producto/producto-1'); assert.match(v[0].imagen, /^https:\/\/cdn\.example\.com\//);
  const ed = Cm.guardarCampana({ id: c.id, contenido: campana({ titular: 'Auriculares bluetooth económicos' }) }, 'tester', AHORA); assert.equal(ed.estado, 'borrador'); assert.equal(Cm.campanasVisibles(AHORA).length, 0);
  assert.ok(ed.versiones.length >= 3); const r = Cm.restaurarCampana(c.id, 1, 'tester', AHORA); assert.equal(r.titular, 'Auriculares bluetooth para cada día');
});

test('campaña: bloquea descuentos/precios/urgencias inventados, destinos rotos, imágenes de terceros y fechas límite sin fin', () => {
  sembrar();
  const cat = Re.resolverCatalogo(AHORA);
  const err = (c) => Cm.evaluarCampana(Cm.normalizarCampana(c), cat, AHORA).errores.join(' | ');
  assert.match(err(campana({ titular: 'Auriculares con 40 % de descuento hoy' })), /descuentos, precios u ofertas/);
  assert.match(err(campana({ subtitulo: 'Solo 9,99 € esta semana en tienda' })), /descuentos, precios u ofertas/);
  assert.equal(err(campana({ subtitulo: `Desde ${Re.eur(21)} según la ficha de la tienda` })), '', 'el precio comprobado del producto destino sí se admite');
  assert.match(err(campana({ boton: { texto: 'Ver', destino: { tipo: 'producto', id: 'no-existe' } } })), /ya no está en el catálogo/);
  assert.match(err(campana({ boton: { texto: 'Ver', destino: { tipo: 'ruta', id: '/upayp1b4' } } })), /ruta interna/);
  assert.match(err(campana({ imagen: { origen: 'propia', url: 'https://otro.com/x.jpg', alt: 'x' } })), /terceros|ruta del sitio/);
  assert.match(err(campana({ subtitulo: 'Disponible hasta el viernes por tiempo limitado' })), /fecha de fin/);
  assert.match(err(campana({ plantilla: 'promocion' })), /descuento verificado/);
});

test('campaña: promoción solo con descuento verificado del producto; caduca por fecha y desaparece; mantenimiento la archiva', () => {
  sembrar([prod(1, { price: 40, extra: { refresh: { lastVerifiedAt: hace(1) }, priceObservations: [{ price: 50, observedAt: hace(10), source: 'tienda' }] } }), ...[2, 3, 4].map((n) => prod(n))]);
  const c = Cm.guardarCampana({ contenido: campana({ nombre: 'Caduca pronto', fin: new Date(AHORA.getTime() + 3_600_000).toISOString() }) }, 'tester', AHORA);
  Cm.cambiarEstadoCampana(c.id, 'activa', 'tester', AHORA);
  assert.equal(Cm.campanasVisibles(AHORA).length, 1);
  const despues = new Date(AHORA.getTime() + 7_200_000);
  assert.equal(Cm.campanasVisibles(despues).length, 0, 'caducada: no se ve');
  assert.equal(Cm.estadoEfectivo(Cm.leerCampanas().campanas[0], despues), 'caducada');
  const m = Cm.mantenerCampanas(despues, true); assert.deepEqual(m.caducadas, [c.id]); assert.equal(Cm.leerCampanas().campanas[0].estado, 'archivada');
});

test('campaña: una activa cuyo destino se retira se pausa y deja de verse; solo hay un principal y hasta 3 secundarios', () => {
  sembrar();
  const c = Cm.guardarCampana({ contenido: campana() }, 'tester', AHORA); Cm.cambiarEstadoCampana(c.id, 'activa', 'tester', AHORA);
  soloProductos([2, 3, 4].map((n) => prod(n)));
  assert.equal(Cm.campanasVisibles(AHORA).length, 0, 'destino retirado: invisible aunque siga «activa»');
  const m = Cm.mantenerCampanas(AHORA, true); assert.equal(m.pausadasPorInvalidas.length, 1); assert.equal(Cm.leerCampanas().campanas[0].estado, 'pausada');
  sembrar();
  for (let i = 0; i < 3; i++) { const x = Cm.guardarCampana({ contenido: campana({ nombre: `Principal ${i}` }) }, 't', new Date(AHORA.getTime() + i * 1000)); Cm.cambiarEstadoCampana(x.id, 'activa', 't', AHORA); }
  for (let i = 0; i < 5; i++) { const x = Cm.guardarCampana({ contenido: campana({ nombre: `Sec ${i}`, ubicacion: 'portada-secundaria' }) }, 't', AHORA); Cm.cambiarEstadoCampana(x.id, 'activa', 't', AHORA); }
  const v = Cm.campanasVisibles(AHORA); assert.equal(v.filter((x) => x.ubicacion === 'portada-principal').length, 1); assert.equal(v.filter((x) => x.ubicacion === 'portada-secundaria').length, 3);
});

test('generador: propone con datos reales y las propuestas superan los controles; no guarda nada', () => {
  sembrar();
  const antes = fs.existsSync(path.join(DATOS, 'campanas-banners.json'));
  const p = Cm.proponerCampanas(AHORA); const cat = Re.resolverCatalogo(AHORA);
  assert.ok(p.length >= 1);
  for (const x of p) assert.deepEqual(Cm.evaluarCampana(x, cat, AHORA).errores, [], x.nombre);
  assert.equal(fs.existsSync(path.join(DATOS, 'campanas-banners.json')), antes);
});

/* ───────── rendimiento ───────── */
const ev = (type, o = {}) => ({ type, createdAt: AHORA.toISOString(), source: 'api', ...o });
test('rendimiento: CTR de afiliación = clics válidos / visitas a fichas; separa banners, descarta panel, recargas y servidor', () => {
  sembrar(); const cat = Re.resolverCatalogo(AHORA);
  const eventos = [
    ...['a', 'b', 'c', 'd'].map((s) => ev('page_view', { path: '/producto/producto-1', productId: 'p-1', sessionId: `s-${s}` })),
    ev('page_view', { path: '/producto/producto-1', productId: 'p-1', sessionId: 's-a' }), // recarga de la misma sesión
    ev('page_view', { path: '/producto/producto-1', productId: 'p-1', source: 'middleware' }), // duplicado del servidor
    ev('page_view', { path: '/upayp1b4/editorial', sessionId: 's-x' }),
    ev('outbound_click', { productId: 'p-1', source: 'redirect', sessionId: 's-a' }), ev('outbound_click', { productId: 'p-1', source: 'redirect', sessionId: 's-b' }),
    ev('outbound_click', { productId: 'p-1', source: 'redirect', sessionId: 's-a' }), // repetido: una vez
    ev('banner_impression', { campaignId: 'cmp-1', sessionId: 's-a', path: '/' }), ev('banner_impression', { campaignId: 'cmp-1', sessionId: 's-b', path: '/' }), ev('banner_impression', { campaignId: 'cmp-1', sessionId: 's-a', path: '/' }),
    ev('banner_click', { campaignId: 'cmp-1', sessionId: 's-a', path: '/' }),
    ev('page_view', { path: '/guias/mi-guia', sessionId: 's-a' }), ev('guide_click', { path: '/guias/mi-guia', sessionId: 's-a' }),
  ];
  const r = Rd.calcularRendimiento(eventos, cat, { ahora: new Date(AHORA.getTime() + 1000) });
  assert.equal(r.fichas.visitas, 4); assert.equal(r.fichas.clicsAfiliados, 2); assert.equal(r.fichas.ctr, 50);
  assert.deepEqual(r.campanas, [{ id: 'cmp-1', impresiones: 2, clics: 1, ctr: 50 }]);
  assert.deepEqual(r.guias, [{ slug: 'mi-guia', visitas: 1, clicsEnTienda: 1 }]);
  assert.equal(r.conversiones.disponibles, false, 'sin ventas ni comisiones inventadas');
  assert.equal(r.porComercio[0].comercio, 'AliExpress');
});

/* ───────── API y mantenimiento ───────── */
test('API editorial y campañas: exigen sesión de administrador, origen y cabecera', async () => {
  sembrar();
  const E = await import('../../src/pages/api/admin/editorial/index.ts'); const C = await import('../../src/pages/api/admin/campanas/index.ts');
  const cookie = await adminCookie();
  assert.equal((await E.GET({ request: apiRequest('/api/admin/editorial', { method: 'GET' }), url: new URL('http://localhost/api/admin/editorial') })).status, 401);
  assert.equal((await C.GET({ request: apiRequest('/api/admin/campanas', { method: 'GET' }), url: new URL('http://localhost/api/admin/campanas') })).status, 401);
  const sin = await E.POST({ request: apiRequest('/api/admin/editorial', { cookie, body: { accion: 'guardar', contenido: contenidoGuia() } }) }); assert.equal(sin.status, 403, 'sin cabecera X-Editorial');
  const req = (url, body, h) => { const r = apiRequest(url, { cookie, body }); r.headers.set(h, '1'); return r; };
  const ok = await E.POST({ request: req('/api/admin/editorial', { accion: 'guardar', contenido: contenidoGuia() }, 'x-editorial') }); const j = await ok.json();
  assert.equal(ok.status, 200); assert.equal(j.articulo.estado, 'borrador'); assert.equal(j.articulo.controles.puedePublicar, true);
  const pub = await E.POST({ request: req('/api/admin/editorial', { accion: 'estado', id: j.articulo.id, a: 'publicado' }, 'x-editorial') }); assert.equal(pub.status, 409, 'no se salta el flujo');
  const lista = await (await E.GET({ request: apiRequest('/api/admin/editorial', { method: 'GET', cookie }), url: new URL('http://localhost/api/admin/editorial') })).json(); assert.equal(lista.articulos.length, 1);
  const cam = await C.POST({ request: req('/api/admin/campanas', { accion: 'guardar', contenido: campana() }, 'x-campanas') }); assert.equal(cam.status, 200);
  const rend = await (await C.GET({ request: apiRequest('/api/admin/campanas?rendimiento=1', { method: 'GET', cookie }), url: new URL('http://localhost/api/admin/campanas?rendimiento=1') })).json(); assert.equal(rend.success, true);
});

test('mantenimiento: la tarea editorial_campanas se ejecuta dentro del programador existente, sin red y sin publicar nada solo', async () => {
  sembrar([1, 2, 3, 4, 5, 6, 7].map((n) => prod(n)));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto', portada: false } }));
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  const t = e.tareas.find((x) => x.id === 'editorial_campanas'); assert.ok(t); assert.equal(t.estado, 'ok');
  assert.equal(t.datos.temasPropuestos, 1); assert.equal(Ar.publicados().length, 0, 'proponer no publica');
});
