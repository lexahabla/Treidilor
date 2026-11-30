// «Tráfico y ventas»: dos bloques principales plegables e independientes (A1 Tráfico de productos, A2 Ventas y comisiones),
// plegables internos, límite inicial de 10 filas con «Mostrar más / todas / menos», paginación de las tablas de ventas (nunca miles
// de filas en el DOM), marcado accesible (aria-expanded, aria-controls, aria-sort, aria-live), estados vacíos sin cifras de ejemplo y
// compatibilidad con el panel actual (las compras declaradas de Mi Radar siguen, separadas y rotuladas como estimación).
// La lógica de cliente se prueba con un DOM mínimo simulado (sin dependencias nuevas). Datos SINTÉTICOS.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const T = await import('../../src/lib/tablaLimitada.ts');
const R = await import('../../src/lib/ventasAfiliados/render.ts');
const C = await import('../../src/lib/ventasAfiliados/consulta.ts');
const M = await import('../../src/lib/ventasAfiliados/modelo.ts');

const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const AHORA = new Date('2026-11-30T10:00:00.000Z');
const peticion = (extra = {}) => ({
  filtros: { base: 'operacion' }, agrupacion: 'dia',
  productos: { pagina: 1, tam: 10, orden: 'comision', dir: 'desc' },
  operaciones: { pagina: 1, tam: 10, orden: 'fecha', dir: 'desc' }, ...extra,
});
const ops = (n) => Array.from({ length: n }, (_, i) => {
  const o = { plataforma: i % 2 ? 'ebay' : 'aliexpress', fuente: 'informe', origenInforme: 'generico', importacionId: 'i', transaccionId: `X${i}`, productoIdPlataforma: `P${i}`,
    tituloInforme: i === 0 ? '<img src=x onerror=alert(1)>' : `Producto ${i}`, atribucion: 'sin_atribucion', tipo: 'venta', estado: 'aprobada',
    fechaPedido: '2026-11-10', moneda: 'EUR', importeVenta: 10 + i, comision: 1 + i / 10, creadaEn: '2026-11-30', actualizadaEn: '2026-11-30' };
  o.clave = M.claveOperacion(o);
  return o;
});
const filasTbody = (html, tabla) => {
  const t = html.slice(html.indexOf(`data-va-tabla="${tabla}"`));
  const cuerpo = t.slice(t.indexOf('<tbody>'), t.indexOf('</tbody>'));
  return (cuerpo.match(/<tr>/g) || []).length;
};

/* ─────────────────────────── Lógica pura ─────────────────────────── */

test('límite de filas (puro): ≤10 sin controles; desde 11 «Mostrar 10 más», «Mostrar todas», «Mostrar menos»', () => {
  assert.equal(T.LIMITE_INICIAL, 10);
  assert.deepEqual(T.controlesLimite(10, 10), { mostrar: false, visibles: 10, total: 10, mas: false, todas: false, menos: false, texto: '' });
  const c = T.controlesLimite(11, 10);
  assert.deepEqual([c.mostrar, c.visibles, c.mas, c.todas, c.menos], [true, 10, true, true, false]);
  assert.equal(c.texto, 'Mostrando 10 de 11');
  assert.equal(T.siguienteLimite('mas', 10, 35), 20);
  assert.equal(T.siguienteLimite('mas', 30, 35), 35);
  assert.equal(T.siguienteLimite('todas', 10, 35), 35);
  assert.equal(T.siguienteLimite('menos', 35, 35), 10);
  const todas = T.controlesLimite(35, 35);
  assert.deepEqual([todas.mas, todas.todas, todas.menos], [false, false, true]);
  assert.equal(T.estadoInicialPlegable('0', true), false);
  assert.equal(T.estadoInicialPlegable(null, false), false);
  assert.equal(T.estadoInicialPlegable('1', false), true);
  assert.ok(T.esTeclaConmutar('Enter') && T.esTeclaConmutar(' ') && !T.esTeclaConmutar('a'));
});

/* ─────────────────────────── Marcado de ventas ─────────────────────────── */

test('tablas de ventas: 10 filas iniciales, paginación accesible y nunca miles de filas en el DOM (5 000 operaciones)', () => {
  const v = C.consultarPanel({ version: 1, operaciones: ops(5000), importaciones: [] }, peticion(), null, AHORA);
  const html = R.renderSecciones(v);
  assert.equal(filasTbody(html.operaciones, 'operaciones'), 10);
  assert.equal(filasTbody(html.productos, 'productos'), 10);
  assert.match(html.operaciones, /Mostrando 1–10 de 5\.?000 operaciones/);
  assert.match(html.operaciones, /aria-label="Paginación de operaciones"/);
  assert.match(html.operaciones, /data-va-pagina="operaciones:2"[^>]*>Mostrar más \(siguiente\)/);
  assert.match(html.operaciones, /aria-live="polite"/);
  assert.match(html.operaciones, /<select data-va-tam="operaciones">/);
  assert.match(html.productos, /aria-sort="descending"( class="va-num")?><button type="button" class="va-orden" data-va-orden="productos:comision">/);
  assert.ok(html.operaciones.length < 60_000, 'el HTML de una página es pequeño');
  // Página 3 de 25 por página.
  const v2 = C.consultarPanel({ version: 1, operaciones: ops(60), importaciones: [] }, peticion({ operaciones: { pagina: 3, tam: 25, orden: 'importeVenta', dir: 'asc' } }), null, AHORA);
  assert.equal(filasTbody(R.renderTablaOperaciones(v2.operaciones), 'operaciones'), 10, '60 − 50 = 10 filas en la última página');
  assert.match(R.renderTablaOperaciones(v2.operaciones), /aria-sort="ascending"/);
});

test('marcado de ventas: texto escapado, «Sin atribución a ficha», moneda es-ES y sin «facturación de Treidilor»', () => {
  const v = C.consultarPanel({ version: 1, operaciones: ops(3), importaciones: [] }, peticion(), null, AHORA);
  const html = Object.values(R.renderSecciones(v)).join('');
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /Sin atribución a ficha/);
  assert.match(html, /No es facturación de Treidilor/);
  assert.match(html, /No es beneficio fiscal ni contable/);
  assert.match(R.fmtDinero(1234.5, 'EUR'), /^1\.?234,50\s€$/);
  assert.match(R.fmtDinero(12345.5, 'EUR'), /^12\.345,50\s€$/);
  assert.match(R.fmtDinero(10, 'USD'), /US\$|\$/);
});

test('estados vacíos: sin informes → mensaje explícito; nunca cifras de ejemplo', () => {
  const v = C.consultarPanel({ version: 1, operaciones: [], importaciones: [] }, peticion({ filtros: { base: 'operacion', desde: '2026-11-01', hasta: '2026-11-30' } }), null, AHORA);
  const s = R.renderSecciones(v);
  assert.match(s.resumen, /Todavía no hay ventas verificadas/);
  assert.match(s.resumen, /nunca se muestran datos de ejemplo/);
  assert.doesNotMatch(s.resumen, /\d+,\d{2}\s?€/, 'ningún importe');
  assert.match(s.plataformas, /Sin datos: no se ha importado ningún informe/);
  assert.match(s.productos, /Sin productos con operaciones verificadas/);
  assert.match(s.operaciones, /Sin operaciones verificadas/);
  assert.match(s.serie, /Sin operaciones verificadas para dibujar/);
  assert.match(s.importaciones, /Todavía no se ha importado ningún informe/);
});

/* ─────────────────────────── Marcado de la página ─────────────────────────── */

test('página: dos bloques principales plegables e independientes (A1 tráfico, A2 ventas) y compras declaradas aparte', () => {
  const page = read('src/pages/upayp1b4/trafico-ventas/index.astro');
  assert.match(page, /<BloquePlegable\s+id="bloque-trafico"\s+nivel=\{2\}\s+variante="principal"[\s\S]*?titulo="Tráfico de productos"/);
  assert.match(page, /<BloquePlegable\s+id="bloque-ventas"\s+nivel=\{2\}\s+variante="principal"[\s\S]*?titulo="Ventas y comisiones"/);
  const trafico = page.slice(page.indexOf('id="bloque-trafico"'), page.indexOf('id="bloque-ventas"'));
  assert.match(trafico, /<TrafficSalesDashboard \/>/);
  assert.doesNotMatch(trafico, /AffiliateSalesPanel|FinancialHeaderCards/, 'el bloque de tráfico no lleva datos comerciales');
  const ventas = page.slice(page.indexOf('id="bloque-ventas"'));
  assert.match(ventas, /<AffiliateSalesPanel desde=\{rangoVentas\.desde\} hasta=\{rangoVentas\.hasta\} \/>/);
  assert.match(ventas, /id="ventas-declaradas"[\s\S]*?estimación, no verificada[\s\S]*?abierto=\{false\}/);
  for (const c of ['DateRangeFilter', 'FinancialHeaderCards', 'RevenueChart', 'SalesAITips', 'SalesHistoryTable']) assert.match(ventas, new RegExp(`<${c} `), `${c} sigue en el panel`);
  assert.match(page, /id="adminBackToTop" class="admin-back-to-top"/, 'el botón «Secciones» no cambia');
  assert.match(page, /id="ventas-registros-json"/, 'los datos embebidos de las compras declaradas siguen');
});

test('BloquePlegable: patrón acordeón accesible (botón nativo, aria-expanded, aria-controls, cuerpo con hidden), objetivo ≥44 px y foco visible', () => {
  const c = read('src/components/admin/BloquePlegable.astro');
  assert.match(c, /<button\s+type="button"\s+class="bp-boton"[\s\S]*?aria-expanded=\{abierto \? 'true' : 'false'\}[\s\S]*?aria-controls=\{idCuerpo\}[\s\S]*?data-plegable-boton=\{id\}/);
  assert.match(c, /<div class="bp-cuerpo" id=\{idCuerpo\} data-plegable-cuerpo=\{id\} hidden=\{!abierto\}>/);
  assert.match(c, /\.bp-boton \{[^}]*min-height: 44px/);
  assert.match(c, /\.bp-boton:focus-visible/);
  assert.match(c, /\.lf-boton \{[^}]*min-height: 44px/);
  assert.match(c, /prefers-reduced-motion/);
  assert.match(c, /iniciarPlegables\(\);\s*iniciarLimitadores\(\);/);
});

test('bloque de tráfico: plegables internos, «Rendimiento por producto» plegable propio y tablas/listas con límite de 10 filas', () => {
  const d = read('src/components/admin/TrafficSalesDashboard.astro');
  for (const id of ['trafico-evolucion', 'trafico-fuentes', 'trafico-historico']) assert.match(d, new RegExp(`<BloquePlegable id="${id}"`));
  assert.match(d, /id="productoMetricasToggle" role="button" aria-expanded="true" aria-controls="productoMetricasCuerpo" tabindex="0"/);
  assert.match(d, /<tbody data-limite-filas data-limite-etiqueta="meses">/);
  assert.match(d, /desdeFiltros\(e\)/, 'pulsar un filtro de la cabecera ya no pliega la tabla');
  assert.match(d, /chkEstadoEstable/, 'los productos «Estable» ya no quedan ocultos siempre');
  assert.match(read('src/components/admin/ProductMetricsTable.astro'), /<tbody data-filas data-limite-filas data-limite-etiqueta="productos">/);
  assert.match(read('src/components/admin/SimpleBarChart.astro'), /<ul class="mt-5 flex flex-col gap-3\.5" data-limite-filas/);
  assert.match(read('src/components/admin/SalesHistoryTable.astro'), /<tbody data-sales-history data-limite-filas/);
});

test('compras declaradas: rotuladas como estimación (no «comisión neta real» ni «facturación»)', () => {
  const f = read('src/components/admin/FinancialHeaderCards.astro');
  assert.doesNotMatch(f, /Comisión Neta Real|Facturación Total Bruta|Ingreso real percibido/);
  assert.match(f, /Importe declarado \(estimado\)/);
  assert.match(f, /Comisión estimada/);
  assert.match(read('src/components/admin/RevenueChart.astro'), /Importe declarado vs comisión estimada/);
  assert.doesNotMatch(read('src/lib/salesLedgerCore.ts'), /ventas confirmadas|facturación bruta confirmada/);
});

test('panel de ventas: filtros de fecha/plataforma/estado/producto/categoría/atribución, exportación CSV, importación con cabecera CSRF', () => {
  const p = read('src/components/admin/AffiliateSalesPanel.astro');
  for (const n of ['desde', 'hasta', 'base', 'plataforma', 'estado', 'atribucion', 'categoria', 'producto']) assert.match(p, new RegExp(`name="${n}"`));
  assert.match(p, /data-va-exportar="operaciones"/);
  assert.match(p, /data-va-exportar="productos"/);
  assert.match(p, /'X-Ventas-Import': '1'/);
  assert.match(p, /Previsualizar \(no guarda\)/);
  assert.match(p, /accept="\.csv,\.txt,\.tsv/);
  for (const id of ['va-resumen', 'va-plataformas', 'va-evolucion', 'va-productos', 'va-operaciones', 'va-importar', 'va-fuentes']) assert.match(p, new RegExp(`<BloquePlegable id="${id}"`));
  assert.doesNotMatch(p, /aliexpress\.affiliate\.order\.list['"]\s*,/, 'no hay conector automático a una API no verificada');
});

/* ─────────────────────────── Cliente con DOM simulado ─────────────────────────── */

const camel = (a) => a.replace(/^data-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
class El {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.parentElement = null; this.dataset = {}; this.attrs = {}; this.hidden = false; this.textContent = ''; this.className = ''; this.l = {}; this.cls = new Set(); const self = this; this.classList = { contains: (c) => self.cls.has(c), add: (c) => self.cls.add(c), remove: (c) => self.cls.delete(c) }; }
  append(...els) { for (const e of els) { e.parentElement = this; this.children.push(e); } }
  setAttribute(k, v) { if (k.startsWith('data-')) this.dataset[camel(k)] = String(v); else this.attrs[k] = String(v); }
  getAttribute(k) { return k.startsWith('data-') ? this.dataset[camel(k)] ?? null : this.attrs[k] ?? null; }
  matches(sel) {
    if (/^[a-z]+$/.test(sel)) return this.tagName === sel.toUpperCase();
    const m = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(sel);
    if (!m) return false;
    const v = this.getAttribute(m[1]);
    return m[2] === undefined ? v !== null : v === m[2];
  }
  closest(sel) { for (let e = this; e; e = e.parentElement) if (e.matches(sel)) return e; return null; }
  querySelectorAll(sel) { const out = []; const visit = (e) => { for (const c of e.children) { if (c.matches(sel)) out.push(c); visit(c); } }; visit(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  insertAdjacentElement(_pos, el) { const p = this.parentElement; el.parentElement = p; p.children.splice(p.children.indexOf(this) + 1, 0, el); }
  addEventListener(t, fn) { (this.l[t] ||= []).push(fn); }
  dispatchEvent(ev) { for (let e = this; e; e = e.parentElement) (e.l[ev.type] || []).forEach((fn) => fn(ev)); return true; }
  click() { this.dispatchEvent({ type: 'click', target: this }); }
  focus() { globalThis.__foco = this; }
}
const observadores = [];
globalThis.document = { createElement: (t) => new El(t) };
globalThis.MutationObserver = class { constructor(cb) { this.cb = cb; observadores.push(this); } observe() {} };
globalThis.requestAnimationFrame = (f) => f();
globalThis.CSS = { escape: (s) => s };
const almacenSesion = new Map();
globalThis.window = { sessionStorage: { getItem: (k) => almacenSesion.get(k) ?? null, setItem: (k, v) => almacenSesion.set(k, v) } };
const L = await import('../../src/utils/limitadorFilas.ts');
const P = await import('../../src/utils/plegables.ts');
const visibles = (tbody) => tbody.children.filter((f) => !f.hidden && !f.classList.contains('hidden')).length;

test('cliente: el limitador muestra 10 de 25, «Mostrar 10 más» → 20, «Mostrar todas» → 25, «Mostrar menos» → 10; respeta filtros externos', async () => {
  const raiz = new El('div');
  const tabla = new El('table');
  const tbody = new El('tbody');
  tbody.setAttribute('data-limite-filas', '');
  tbody.setAttribute('data-limite-etiqueta', 'productos');
  for (let i = 0; i < 25; i++) tbody.append(new El('tr'));
  tabla.append(tbody);
  raiz.append(tabla);
  L.iniciarLimitadores(raiz);
  const controles = raiz.children[1];
  assert.equal(controles.className, 'lf-controles', 'controles justo después de la tabla');
  assert.equal(controles.attrs.role, 'group');
  const [estado, mas, todas, menos] = controles.children;
  assert.equal(estado.attrs['aria-live'], 'polite');
  assert.equal(visibles(tbody), 10);
  assert.equal(estado.textContent, 'Mostrando 10 de 25 productos');
  assert.equal(menos.hidden, true);
  mas.click();
  assert.equal(visibles(tbody), 20);
  todas.click();
  assert.equal(visibles(tbody), 25);
  assert.equal(mas.hidden, true);
  assert.equal(globalThis.__foco, estado, 'si el botón desaparece, el foco pasa al recuento');
  menos.click();
  assert.equal(visibles(tbody), 10);
  // Un filtro externo (clase «hidden») deja 8 filas elegibles: sin controles, todas visibles.
  tbody.children.slice(0, 17).forEach((f) => f.classList.add('hidden'));
  observadores.at(-1).cb();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(visibles(tbody), 8);
  assert.equal(controles.hidden, true);
  // Idempotente: iniciar dos veces no duplica controles.
  L.iniciarLimitadores(raiz);
  assert.equal(raiz.children.filter((c) => c.className === 'lf-controles').length, 1);
});

test('cliente: plegables independientes (anidados), aria-expanded + hidden sincronizados, estado recordado en la sesión', () => {
  const crear = (id, abierto = true) => {
    const s = new El('section');
    s.id = id;
    s.setAttribute('data-plegable', id);
    s.setAttribute('data-abierto-defecto', abierto ? '1' : '0');
    const cab = new El('div');
    const h = new El('h2');
    const b = new El('button');
    b.setAttribute('data-plegable-boton', id);
    b.setAttribute('aria-expanded', abierto ? 'true' : 'false');
    const est = new El('span');
    est.setAttribute('data-plegable-estado', '');
    b.append(est);
    h.append(b);
    cab.append(h);
    const cuerpo = new El('div');
    cuerpo.setAttribute('data-plegable-cuerpo', id);
    s.append(cab, cuerpo);
    return { s, b, cuerpo, est };
  };
  const padre = crear('bloque-ventas');
  const hijo = crear('ventas-declaradas', false);
  padre.cuerpo.append(hijo.s);
  const raiz = new El('div');
  raiz.append(padre.s);
  P.iniciarPlegables(raiz);
  assert.equal(padre.b.getAttribute('aria-expanded'), 'true');
  assert.equal(hijo.b.getAttribute('aria-expanded'), 'false');
  assert.equal(hijo.cuerpo.hidden, true);
  hijo.b.click();
  assert.equal(hijo.cuerpo.hidden, false, 'abrir el interno no toca el padre');
  assert.equal(padre.cuerpo.hidden, false);
  padre.b.click();
  assert.equal(padre.b.getAttribute('aria-expanded'), 'false');
  assert.equal(padre.cuerpo.hidden, true);
  assert.equal(hijo.cuerpo.hidden, false, 'plegar el padre no cambia el estado del interno');
  assert.equal(padre.est.textContent, 'Mostrar');
  assert.equal(almacenSesion.get('treidilor:plegable:bloque-ventas'), '0');
  // Al volver a cargar, se recupera lo guardado.
  const otra = crear('bloque-ventas');
  const r2 = new El('div');
  r2.append(otra.s);
  P.iniciarPlegables(r2);
  assert.equal(otra.cuerpo.hidden, true);
});
