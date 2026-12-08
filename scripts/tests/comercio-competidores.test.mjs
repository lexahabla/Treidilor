// Precios publicados por otras tiendas: identidad estricta, robots.txt y puntuación. Sin red real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-competidores-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
const restaurar = mockFetch(async () => { throw new Error('sin red en las pruebas'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const C = await lib('comercio/competidores.ts');
const S = await lib('comercio/puntuacion.ts');
const I = await lib('comercio/investigacion.ts');
const M = await lib('comercio/motor.ts');
const { anunciantePorId } = await lib('comercio/anunciantes.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const P = { marca: 'Mibro', titulo: 'Mibro GS Explorer S', gtin: '6976367680756', precio: 139.99 };
const pagina = (nombre, precio, extra = {}) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: nombre, ...(extra.gtin ? { gtin13: extra.gtin } : {}), offers: extra.ofertas ?? { '@type': 'Offer', price: precio, priceCurrency: extra.moneda ?? 'EUR', availability: `https://schema.org/${extra.estado ?? 'InStock'}` } })}</script>`;

test('identidad: mismo GTIN o marca y modelo exactos; versiones y accesorios fuera', () => {
  assert.equal(C.mismoProducto(P, 'Mibro GS Explorer S Smartwatch con GPS', null), 'modelo');
  assert.equal(C.mismoProducto(P, 'lo que sea', '06976367680756'), 'gtin');
  assert.equal(C.mismoProducto(P, 'Smartwatch Mibro GS Explorer S, GPS, Aut. 20 días, doble correa, Negro', null), 'modelo', 'el reloj que incluye correas');
  for (const accesorio of ['Mibro GS Explorer S correa de silicona', 'Protector pantalla Mibro GS Explorer S', 'Cargador compatible Mibro GS Explorer S']) assert.equal(C.mismoProducto(P, accesorio, null), null, accesorio);
  for (const [nombre, gtin] of [['Mibro GS Explorer S-Ti Standard', null], ['Mibro GS Explorer Smartwatch', null], ['Mibro GS Explorer S Pro', null], ['Correa para Mibro GS Explorer S', null], ['Amazfit GS Explorer S', null], ['Mibro GS Explorer S', '1234567890123']]) assert.equal(C.mismoProducto(P, nombre, gtin), null, nombre);
  assert.equal(C.mismoProducto({ ...P, titulo: 'Mibro Explorer - Black' }, 'Mibro Explorer Black', null), null, 'modelo de una palabra exige GTIN');
});

test('robots.txt: gana la regla más larga', () => {
  const r = 'User-agent: *\nDisallow: /privado\nAllow: /privado/publico\nDisallow: /*?sort=\n\nUser-agent: OtroBot\nDisallow: /';
  assert.equal(C.permitidoPorRobots(r, '/producto/x'), true);
  assert.equal(C.permitidoPorRobots(r, '/privado/x'), false);
  assert.equal(C.permitidoPorRobots(r, '/privado/publico/x'), true);
  assert.equal(C.permitidoPorRobots(r, '/lista?sort=1'), false);
  assert.equal(C.permitidoPorRobots('User-agent: *\nDisallow: /', '/x'), false);
});

test('precio publicado: un producto, un precio en euros y sin agotado', () => {
  assert.equal(C.precioPublicado(pagina('x', '149,90')).precio, 149.9);
  assert.equal(C.precioPublicado(pagina('x', 10, { moneda: 'USD' })), null);
  assert.equal(C.precioPublicado(pagina('x', 10, { estado: 'OutOfStock' })), null);
  assert.equal(C.precioPublicado(pagina('x', 0, { ofertas: [{ price: 10, priceCurrency: 'EUR' }, { price: 12, priceCurrency: 'EUR' }] })), null);
  assert.equal(C.precioPublicado('<html></html>'), null);
});

const tiendas = { 'a.example': pagina('Mibro GS Explorer S', 149.9), 'b.example': pagina('Reloj Mibro GS Explorer S negro', 159), 'c.example': pagina('Mibro GS Explorer S-Ti', 139), 'd.example': pagina('Mibro GS Explorer S', 20) };
const pedidas = [];
const web = async (u) => { const url = new URL(String(u)); pedidas.push(url.hostname + url.pathname); if (url.pathname === '/robots.txt') return new Response(url.hostname === 'e.example' ? 'User-agent: *\nDisallow: /' : ''); return new Response(tiendas[url.hostname] ?? pagina('Mibro GS Explorer S', 100)); };
const fuentes = ['a', 'b', 'c', 'd', 'e'].map((x) => ({ titulo: 't', url: `https://${x}.example/p`, extracto: '', fecha: null })).concat([{ titulo: 't', url: 'https://www.amazon.es/dp/B0', extracto: '', fecha: null }, { titulo: 't', url: 'https://www.mibrofit.com/p', extracto: '', fecha: null }]);

test('lectura: sólo tiendas permitidas con el mismo producto; marketplaces, tienda propia y robots fuera', async () => {
  pedidas.length = 0;
  const r = await C.preciosDeCompetidores(P, fuentes, 'mibrofit.com', { fetchImpl: web, maximo: 10 });
  assert.deepEqual(r.precios.map((x) => [x.dominio, x.precio]), [['a.example', 149.9], ['b.example', 159]]);
  assert.ok(!pedidas.some((x) => /amazon|mibrofit/.test(x)));
  assert.ok(!pedidas.includes('e.example/p'), 'robots lo prohíbe');
  const motivos = Object.fromEntries(r.revisadas.map((x) => [x.dominio, x.resultado]));
  assert.equal(motivos['c.example'], 'no_es_el_mismo_producto'); assert.equal(motivos['d.example'], 'precio_de_otro_orden'); assert.equal(motivos['e.example'], 'robots_lo_prohibe');
});

test('puntuación: dos precios leídos puntúan como observados; uno solo no basta', () => {
  const inv = I.investigacionVacia();
  const producto = { titulo: P.titulo, marca: 'Mibro', tipo: 'Relojes inteligentes', raiz: 'electronica-tecnologia', precio: 139.99, descripcion: 'x'.repeat(100), imagenes: 3, gtin: P.gtin };
  const con = (precios) => { inv.consultas = { c: { clave: `competencia|${P.gtin}`, fuentes: [], precios } }; return S.puntuar(producto, anunciantePorId('131533'), inv, null); };
  const uno = { url: 'https://a.example/p', dominio: 'a.example', precio: 149.9 }, dos = { url: 'https://b.example/p', dominio: 'b.example', precio: 159 };
  assert.equal(con([uno]).dimensiones.competitividad, 0);
  const p = con([uno, dos]);
  assert.equal(p.dimensiones.competitividad, 15);
  assert.equal(p.senales.find((s) => s.dimension === 'competitividad').naturaleza, 'observado');
  assert.equal(con([{ ...uno, precio: 100 }, { ...dos, precio: 105 }]).dimensiones.competitividad, 3, 'más caro que el mercado');
});

test('extractos: otro modelo de la marca no cuenta y se toma el precio menor', () => {
  const f = (titulo, extracto, d) => ({ titulo, extracto, url: `https://${d}.example/p`, fecha: null });
  const r = S.preciosObservados([f('Mibro Watch GS Explorer desde 70,99 €', '72,99 €', 'a'), f('Smartwatch Mibro GS Explorer S GPS', '159,99 €. Antes 189,99 €', 'b'), f('Los relojes Mibro', '120,00 €', 'c')], P, 'mibrofit.com');
  assert.deepEqual(r.map((x) => x.precio), [159.99]);
});

test('ciclo completo: con evidencia real suficiente el candidato se selecciona y publica; si el mercado es más barato, no', async () => {
  for (const [precioRival, publica] of [[159, 1], [100, 0]]) {
    for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
    fs.writeFileSync(path.join(DATOS, 'products.json'), '[]');
    fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify([...RAICES_APROBADAS.map((id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null })), { id: 'electronica-tecnologia--relojes-inteligentes', name: 'Relojes inteligentes', slug: 'electronica-tecnologia--relojes-inteligentes', icon: '·', keywords: [], parentId: 'electronica-tecnologia' }]));
    fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: { modo: 'auto' } }));
    const fila = { merchant_id: '131533', aw_product_id: '46000000009', merchant_product_id: '77', mpn: 'MI-S', ean: P.gtin, brand_name: 'Mibro', product_name: P.titulo, merchant_category: 'Smart Watch', search_price: '139.99', currency: 'EUR', in_stock: '1', description: 'Reloj inteligente deportivo con GPS, pantalla AMOLED y resistencia al agua para entrenar y para el uso diario según el fabricante. '.repeat(2), merchant_deep_link: 'https://www.mibrofit.com/products/mibro-gs-explorer-s', aw_deep_link: 'https://www.awin1.com/pclick.php?p=1&a=2&m=131533', merchant_image_url: 'https://x/a.jpg', large_image: 'https://x/b.jpg', aw_image_url: 'https://x/c.jpg' };
    const ficha = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: P.titulo, gtin13: P.gtin, sku: 'MI-S', image: ['a', 'b', 'c'], aggregateRating: { ratingValue: 4.6, reviewCount: 300 }, offers: { '@type': 'Offer', price: 139.99, priceCurrency: 'EUR', availability: 'https://schema.org/InStock' } })}</script>`;
    const fetchImpl = async (u) => { const url = new URL(String(u)); if (url.hostname.includes('trends.google')) return new Response('<rss></rss>'); if (url.pathname === '/robots.txt') return new Response(''); if (url.hostname.includes('mibrofit')) { const r = new Response(ficha); Object.defineProperty(r, 'url', { value: 'https://www.mibrofit.com/products/mibro-gs-explorer-s' }); return r; } return new Response(pagina('Mibro GS Explorer S', url.hostname === 'a.example' ? precioRival : precioRival + 2)); };
    const buscar = async (i) => ({ ok: true, results: /precio|comprar/.test(i.query) ? ['a', 'b'].map((x) => ({ title: 'Mibro GS Explorer S', url: `https://${x}.example/p`, snippet: '', date: null })) : ['uno', 'dos', 'tres', 'cuatro', 'cinco'].map((d) => ({ title: 'Relojes inteligentes más vendidos: Mibro en tendencia', url: `https://${d}.example/p`, snippet: 'relojes inteligentes mibro populares, tendencia y novedad', date: null })) });
    const r = await M.ejecutarCiclo({ filas: async () => [fila], fetchImpl, buscar, pausaMs: 0 });
    assert.equal(r.ejecucion.metricas.preciosDeCompetencia, 2, r.ejecucion.errores.join());
    assert.equal(r.ejecucion.metricas.publicados, publica, JSON.stringify([precioRival, Object.values(M.leerProductosComerciales())[0].puntuacion.dimensiones, r.ejecucion.errores]));
    assert.equal(JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8')).length, publica);
    const { subcategoriasDeAdministracion } = await import('../../src/lib/categoriasComerciales.ts');
    const { getCategories } = await import('../../src/lib/categories.ts');
    const publicados = JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'));
    // Si el título no permite deducir la subcategoría, la asigna después el mantenimiento diario: aquí se simula esa asignación.
    const asignados = publicados.map((p) => ({ ...p, subcategory_id: p.subcategory_id ?? 'electronica-tecnologia--relojes-inteligentes' }));
    const cubiertas = subcategoriasDeAdministracion(getCategories(), asignados).filter((s) => s.validos > 0);
    assert.equal(cubiertas.reduce((n, s) => n + s.validos, 0), publica, 'la importación válida actualiza la cobertura; la rechazada no');
    assert.ok(cubiertas.every((s) => !s.disponible), 'un solo producto no la deja disponible');
  }
});
