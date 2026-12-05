// XSS en el panel: ningún dato de producto, de proveedor o de un visitante puede convertirse en HTML ejecutable.
// Ejecuta las plantillas REALES de la página (extraídas con el compilador de TypeScript) y revisa el HTML que producen. Sin red ni navegador.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { setupIsolatedData } from './_helpers.mjs';
import { inventarioHtml } from './_inventario-html.mjs';

setupIsolatedData('treidilor-panel-xss-');

const RAIZ = path.join(import.meta.dirname, '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const PANEL = leer('src/pages/upayp1b4.astro');

/* ── Ejecución de fragmentos reales del script principal del panel ── */
const SCRIPT = [...PANEL.matchAll(/<script is:inline>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((c) => c.includes('function renderTableRows('));
const ARBOL = ts.createSourceFile('panel.js', SCRIPT, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const DECLARADAS = new Map();
const ASIGNADAS = new Map();
(function visitar(n) {
  if (ts.isFunctionDeclaration(n) && n.name) DECLARADAS.set(n.name.text, n.getText(ARBOL));
  if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && !DECLARADAS.has(n.name.text)
    && (ts.isArrowFunction(n.initializer) || ts.isObjectLiteralExpression(n.initializer) || ts.isRegularExpressionLiteral(n.initializer) || ts.isArrayLiteralExpression(n.initializer))) {
    DECLARADAS.set(n.name.text, n.initializer.getText(ARBOL));
  }
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'innerHTML') {
    const destino = n.left.expression.getText(ARBOL);
    if (!ASIGNADAS.has(destino)) ASIGNADAS.set(destino, []);
    ASIGNADAS.get(destino).push(n.right.getText(ARBOL));
  }
  ts.forEachChild(n, visitar);
})(ARBOL);

/** Ámbito en el que las funciones de la página son las reales y el resto (DOM, estado) lo aporta la prueba. */
function ambito(valores) {
  const base = { window: { location: { origin: 'https://treidilor.com' } }, ...valores };
  const proxy = new Proxy(base, {
    has: (t, k) => typeof k === 'string' && (k in t || DECLARADAS.has(k)),
    get: (t, k) => {
      if (k === Symbol.unscopables) return undefined;
      if (!(k in t) && DECLARADAS.has(k)) t[k] = evaluar(DECLARADAS.get(k), proxy);
      return t[k];
    },
  });
  return proxy;
}
function evaluar(codigo, scope) {
  return new Function('__ambito', `with (__ambito) { return (${codigo}\n); }`)(scope);
}

function filasDelCatalogo(productos) {
  const cuerpo = { innerHTML: '' };
  const scope = ambito({
    productsTableBody: cuerpo, filteredProducts: [], currentPage: 1, PRODUCTS_PER_PAGE: 50, categoriesCache: [],
    updatePaginationControls: () => {}, attachRowActions: () => {}, updateSelectionUI: () => {}, updateBulkBar: () => {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
  });
  evaluar(DECLARADAS.get('renderTableRows'), scope)(productos);
  return cuerpo.innerHTML;
}
function modalDeVariantes(productos) {
  const [plantilla] = ASIGNADAS.get('variantGroupItemsList');
  return evaluar(plantilla, ambito({ products: productos }));
}

/* ── Lectura de etiquetas respetando comillas ── */
const ETIQUETA = /<([a-zA-Z][^\s/>]*)((?:[\s/]+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`]+))?)*)[\s/]*>/g;
const ATRIBUTO = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;
const descodificar = (v) => v.replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
function etiquetas(html) {
  return [...html.matchAll(ETIQUETA)].map((m) => ({
    nombre: m[1].toLowerCase(),
    atributos: Object.fromEntries([...m[2].matchAll(ATRIBUTO)].map((a) => [a[1].toLowerCase(), descodificar(a[2] ?? a[3] ?? a[4] ?? '')])),
  }));
}
const MANEJADOR_PROPIO = /class="thumb-img"[^\n]*\bonerror="([^"]*)"/.exec(PANEL)[1];

function exigirInerte(html) {
  const lista = etiquetas(html);
  assert.ok(lista.length > 0, 'la plantilla debe producir etiquetas');
  for (const { nombre, atributos } of lista) {
    assert.ok(!['script', 'iframe', 'object', 'embed'].includes(nombre), `etiqueta inyectada <${nombre}>`);
    assert.ok(!('data-pwn' in atributos), `atributo inyectado en <${nombre}>`);
    for (const [clave, valor] of Object.entries(atributos)) {
      if (clave.startsWith('on')) {
        assert.equal(clave, 'onerror', `manejador inyectado ${clave} en <${nombre}>`);
        assert.equal(valor, MANEJADOR_PROPIO, 'el único manejador admitido es el de la miniatura');
      }
      if (clave === 'href' || clave === 'action') assert.doesNotMatch(valor, /^[\s\u0000-\u001f]*(javascript|data|vbscript)\s*:/i, `enlace peligroso: ${valor.slice(0, 40)}`);
    }
  }
  return lista;
}

const CARGA = `x" data-pwn="1" onload="__p()" onerror="__p()" y='"><img src=x data-pwn="1" onerror="__p()"></script><script>__p()</script>`;
const ENLACE = 'javascript:__p()';
function productoHostil(texto = CARGA, enlace = ENLACE) {
  const t = texto;
  return {
    id: t, slug: t, title: t, image: t, badge: t, category: t, merchant: t, network_label: t, network: t, brand: t, condition: t, currency: t,
    description: t, verdict: t, techSheet: t, shippingInfo: t, shippingDays: t, reviewsCount: t, rating: 4, price: 5, originalPrice: 9, fulfillmentProvider: t,
    ia_status: t, link_status: t, is_duplicate: true, duplicate_of: t, duplicate_reason: t, variantGroup: t, variantFeature: t,
    affiliateUrl: enlace, buyNowUrl: enlace, gallery: [t, enlace], normalized_tags: [t], pros: [t], cons: [t], specs: { [t]: t }, extra: { [t]: t },
  };
}

test('XSS-miniatura-y-fila: etiquetas, comillas y manejadores en cualquier campo quedan inertes', () => {
  const lista = exigirInerte(filasDelCatalogo([productoHostil()]));
  const miniatura = lista.find((e) => e.nombre === 'img' && e.atributos.class === 'thumb-img');
  assert.equal(miniatura.atributos.src, CARGA, 'la URL manipulada se queda entera dentro de src');
  assert.equal(miniatura.atributos.alt, CARGA, 'el título se queda entero dentro de alt');
});

test('XSS-variantes-de-carga: comillas simples, dobles y sin comillas', () => {
  for (const carga of [`' onmouseover='__p()`, `" autofocus onfocus="__p()`, '<svg onload=__p()>', '<SCRIPT >__p()</SCRIPT >', '</td></tr></table><img src=x onerror=__p()>', '&quot; onload=&quot;__p()']) {
    exigirInerte(filasDelCatalogo([productoHostil(carga)]));
    exigirInerte(modalDeVariantes([productoHostil(carga)]));
  }
});

test('XSS-enlaces: javascript:, data: y variantes con espacios o mayúsculas no llegan a ningún href', () => {
  for (const enlace of ['javascript:__p()', ' JaVaScRiPt:__p()', 'java\tscript:__p()', 'data:text/html,<script>__p()</script>', 'vbscript:x']) {
    exigirInerte(filasDelCatalogo([productoHostil('texto', enlace)]));
  }
});

test('XSS-modal-de-variantes: imagen, título, comercio y característica quedan inertes', () => {
  const lista = exigirInerte(modalDeVariantes([productoHostil()]));
  assert.equal(lista.find((e) => e.nombre === 'img').atributos.src, CARGA);
  assert.equal(lista.find((e) => e.nombre === 'input').atributos.value, CARGA);
});

test('XSS-galeria: la URL de cada imagen no rompe el atributo ni enlaza a javascript:', () => {
  const lista = exigirInerte(filasDelCatalogo([{ id: 'a', title: 't', price: 1, gallery: [CARGA, ENLACE, 'https://img.example/a.jpg?x=1&y=2'] }]));
  const imagenes = lista.filter((e) => e.nombre === 'img' && e.atributos.class !== 'thumb-img').map((e) => e.atributos.src);
  assert.deepEqual(imagenes, [CARGA, ENLACE, 'https://img.example/a.jpg?x=1&y=2']);
  assert.ok(lista.some((e) => e.nombre === 'a' && e.atributos.href === 'https://img.example/a.jpg?x=1&y=2'));
});

test('XSS-textos-legitimos: comillas, pulgadas y símbolos se conservan tal cual', () => {
  const titulo = `Portátil 15,6" i5 'Pro' & Mac <2 kg> — 99 % ñ €`;
  const producto = { id: 'amazon-1', slug: 'portatil-15', title: titulo, image: 'https://img.example/p.jpg?w=1&h=2', price: 499, affiliateUrl: 'https://www.amazon.es/dp/B0?tag=x&ref=y', category: 'Informática', badge: 'Oferta "top"', specs: { Pantalla: '15,6"' } };
  const html = filasDelCatalogo([producto]);
  const lista = exigirInerte(html);
  const miniatura = lista.find((e) => e.nombre === 'img' && e.atributos.class === 'thumb-img');
  assert.equal(miniatura.atributos.alt, titulo);
  assert.equal(miniatura.atributos.src, producto.image);
  assert.ok(lista.some((e) => e.nombre === 'a' && e.atributos.href === producto.affiliateUrl), 'el enlace legítimo se conserva');
  assert.ok(descodificar(html).includes(titulo));
  assert.ok(html.includes('15,6&quot;'));
  assert.doesNotMatch(html, /&amp;quot;|&amp;#39;/, 'no debe haber doble escapado');
  assert.ok(descodificar(modalDeVariantes([producto])).includes(titulo));
});

test('XSS-visitante-anonimo: una «venta» con código no puede cerrar el bloque <script> de Tráfico y ventas', async () => {
  const { POST } = await import('../../src/pages/api/analytics/event.ts');
  const { getRegistrosVentas } = await import('../../src/lib/salesLedger.ts');
  const { jsonLd } = await import('../../src/lib/jsonLd.ts');
  const carga = '</script><img src=x onerror=__p()>';
  const request = new Request('http://localhost/api/analytics/event', {
    method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36' },
    body: JSON.stringify({ type: 'purchase', productId: carga, amount: 10, path: '/x' }),
  });
  assert.equal((await POST({ request })).status, 202);
  const registros = getRegistrosVentas();
  assert.equal(registros[0]?.productoNombre, carga, 'el dato llega al libro de ventas sin autenticación');
  const incrustado = jsonLd(registros);
  assert.ok(!incrustado.includes('<'));
  assert.equal(JSON.parse(incrustado)[0].productoNombre, carga);
  const pagina = leer('src/pages/upayp1b4/trafico-ventas/index.astro');
  assert.doesNotMatch(pagina, /set:html=\{JSON\.stringify/);
  assert.equal(pagina.match(/set:html=\{jsonLd\(/g)?.length, 2);
});

test('XSS-utilidades: escape y esquema de URL', async () => {
  const { escapeHtml, urlHttp } = await import('../../src/lib/htmlSeguro.ts');
  assert.equal(escapeHtml(`<a b="c" d='e'>&`), '&lt;a b=&quot;c&quot; d=&#39;e&#39;&gt;&amp;');
  assert.equal(escapeHtml(null), '');
  for (const mala of ['javascript:x', ' JAVASCRIPT:x', 'java\nscript:x', 'data:text/html,x', 'vbscript:x', '']) assert.equal(urlHttp(mala), '', mala);
  for (const buena of ['https://a.example/p?x=1&y=2', 'http://a.example', '/producto/uno', 'images/a.jpg']) assert.equal(urlHttp(buena), buena);
});

test('XSS-inventario: en el panel no entra ningún dato en HTML sin escapar ni un href sin comprobar', () => {
  const carpeta = (rel) => fs.readdirSync(path.join(RAIZ, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? carpeta(`${rel}/${e.name}`) : [`${rel}/${e.name}`]));
  const archivos = ['src/pages/upayp1b4.astro', 'src/layouts/Layout.astro', 'src/components/AdminNav.astro', 'src/components/AdminUserMenu.astro',
    ...carpeta('src/pages/upayp1b4'), ...carpeta('src/components/admin'), ...carpeta('src/scripts')].filter((f) => /\.(astro|ts)$/.test(f));
  // Admitidos tras revisión: no son datos externos (selectores CSS, fechas generadas y estilos de tablas constantes).
  const ADMITIDOS = {
    'src/pages/upayp1b4.astro': ['s', 'previous', 'persona', 'persona'],
    'src/components/admin/PeriodPicker.astro': ['iso', 'iso', 'MESES[m].slice(0, 3)'],
    'src/components/admin/SalesAITips.astro': ['s.borde', 's.icono', 's.badge', 'etiqueta[consejo.tipo]'],
    'src/components/admin/SalesHistoryTable.astro': ['badges[v.tipo]'],
  };
  assert.ok(archivos.length > 30);
  for (const archivo of archivos) {
    const encontrados = inventarioHtml(path.join(RAIZ, archivo));
    assert.deepEqual(encontrados.map((h) => h.texto), ADMITIDOS[archivo] ?? [], `${archivo}: ${JSON.stringify(encontrados)}`);
  }
});
