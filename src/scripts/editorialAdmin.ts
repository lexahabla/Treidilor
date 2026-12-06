/** TREIDILOR — editor del módulo editorial (panel). DOM con textContent/value: nada de lo escrito se interpreta como HTML. */
type Any = Record<string, any>;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const msg = $('eda-msg');
let datos: Any = { articulos: [], propuestas: [], categorias: [], productos: [] };
let actual: Any | null = null;
let secs: Any[] = [];

async function api(accion: string, cuerpo: Any = {}): Promise<Any> {
  const r = await fetch('/api/admin/editorial', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Editorial': '1' }, body: JSON.stringify({ accion, ...cuerpo }) });
  return r.json().catch(() => ({ success: false, mensaje: 'Respuesta no válida.' }));
}
const dec = (m: string, ok = false) => { msg.textContent = m; msg.style.color = ok ? '#86efac' : '#fca5a5'; };
const el = (t: string, txt = '', cls = '') => { const e = document.createElement(t); if (txt) e.textContent = txt; if (cls) e.className = cls; return e; };

async function cargar() {
  const r = await fetch('/api/admin/editorial', { cache: 'no-store' }).then((x) => x.json());
  if (!r.success) return dec(r.mensaje || 'No se pudo cargar.');
  datos = r; pintarLista(); pintarPropuestas();
  const cat = $<HTMLSelectElement>('f-cat'); cat.replaceChildren(new Option('Sin categoría', ''));
  for (const c of datos.categorias) cat.append(new Option((c.parentId ? '— ' : '') + c.name, c.id));
  const dl = $('eda-prod-list'); dl.replaceChildren();
  for (const p of datos.productos.slice(0, 400)) { const o = document.createElement('option'); o.value = p.id; o.label = p.titulo; dl.append(o); }
}
function pintarLista() {
  const ul = $('eda-articulos'); ul.replaceChildren();
  for (const a of datos.articulos) {
    const li = el('li'); const b = el('button', a.titulo || '(sin título)'); b.type = 'button'; if (actual?.id === a.id) b.classList.add('sel');
    const s = el('span', `${a.tipo} · ${a.estado}${a.programadoPara ? ' · programado' : ''}${a.controles.errores.length ? ` · ${a.controles.errores.length} error(es)` : ''}`, 'eda-est'); b.append(s);
    b.addEventListener('click', () => abrir(a.id)); li.append(b); ul.append(li);
  }
}
function pintarPropuestas() {
  const box = $('eda-propuestas'); box.replaceChildren();
  for (const p of datos.propuestas) {
    const d = el('div', '', 'eda-prop'); d.append(el('strong', p.titulo), el('div', p.motivo));
    const a = el('button', 'Crear borrador', 'eda-btn'); a.type = 'button'; a.addEventListener('click', async () => { const r = await api('convertir_propuesta', { id: p.id }); if (!r.success) return dec(r.mensaje); await cargar(); mostrar(r.articulo); });
    const x = el('button', 'Descartar', 'eda-btn eda-sec'); x.type = 'button'; x.addEventListener('click', async () => { await api('descartar_propuesta', { id: p.id }); await cargar(); });
    d.append(a, x); box.append(d);
  }
}
async function abrir(id: string) { const r = await fetch(`/api/admin/editorial?id=${encodeURIComponent(id)}`, { cache: 'no-store' }).then((x) => x.json()); if (r.success) mostrar(r.articulo); else dec(r.mensaje); }

function pintarSecciones() {
  const c = $('f-secs'); c.replaceChildren();
  secs.forEach((s, i) => {
    const b = el('div', '', 'eda-sec-bloque');
    const t = el('input') as HTMLInputElement; t.value = s.titulo; t.placeholder = 'Título de la sección'; t.addEventListener('input', () => (s.titulo = t.value));
    const o = el('select') as HTMLSelectElement; for (const [v, l] of [['editorial', 'Análisis editorial'], ['fabricante', 'Información del fabricante o de la tienda'], ['datos', 'Datos comprobados del catálogo']]) o.append(new Option(l, v)); o.value = s.origen; o.addEventListener('change', () => (s.origen = o.value));
    const x = el('textarea') as HTMLTextAreaElement; x.rows = 6; x.value = s.texto; x.placeholder = 'Texto plano; separa párrafos con una línea en blanco'; x.addEventListener('input', () => (s.texto = x.value));
    const p = el('input') as HTMLInputElement; p.value = (s.productos ?? []).join(', '); p.placeholder = 'Productos (ids separados por coma)'; p.addEventListener('input', () => (s.productos = p.value.split(',').map((v) => v.trim()).filter(Boolean)));
    const q = el('button', 'Quitar sección', 'eda-btn eda-peligro'); q.type = 'button'; q.addEventListener('click', () => { secs.splice(i, 1); pintarSecciones(); });
    b.append(t, o, x, p, q); c.append(b);
  });
}
const comp = (): Any => ({ productos: $<HTMLInputElement>('c-prods').value.split(',').map((v) => v.trim()).filter(Boolean), caracteristicas: $<HTMLTextAreaElement>('c-cars').value.split('\n').map((v) => v.trim()).filter(Boolean), analisis });
let analisis: Any = {};
function pintarAnalisis() {
  const c = $('c-analisis'); c.replaceChildren();
  const ids = $<HTMLInputElement>('c-prods').value.split(',').map((v) => v.trim()).filter(Boolean);
  for (const id of ids) {
    analisis[id] ??= { limitaciones: '', paraQuien: '' };
    const nombre = datos.productos.find((p: Any) => p.id === id)?.titulo ?? id;
    const b = el('div', '', 'eda-sec-bloque'); b.append(el('strong', nombre));
    for (const [k, l] of [['limitaciones', 'Limitaciones'], ['paraQuien', 'Para quién es adecuado']] as const) { const t = el('textarea') as HTMLTextAreaElement; t.rows = 2; t.placeholder = l; t.value = analisis[id][k]; t.addEventListener('input', () => (analisis[id][k] = t.value)); b.append(t); }
    c.append(b);
  }
}
function mostrar(a: Any | null) {
  actual = a; $('eda-f').hidden = !a; $('eda-vacio').hidden = Boolean(a); const vista = $<HTMLIFrameElement>('eda-vista'); vista.hidden = !a;
  if (!a) return;
  const c = a.contenido;
  $<HTMLSelectElement>('f-tipo').value = c.tipo; $<HTMLSelectElement>('f-cat').value = c.categoriaId || ''; $<HTMLInputElement>('f-titulo').value = c.titulo; $<HTMLInputElement>('f-slug').value = a.slug; $<HTMLInputElement>('f-slug').disabled = Boolean(a.publicadoEn);
  $<HTMLInputElement>('f-seo').value = c.seoTitulo; $<HTMLTextAreaElement>('f-resumen').value = c.resumen; $<HTMLInputElement>('f-img').value = c.imagen; $<HTMLInputElement>('f-alt').value = c.imagenAlt;
  secs = JSON.parse(JSON.stringify(c.secciones)); pintarSecciones();
  analisis = c.comparativa?.analisis ?? {}; $<HTMLInputElement>('c-prods').value = (c.comparativa?.productos ?? []).join(', '); $<HTMLTextAreaElement>('c-cars').value = (c.comparativa?.caracteristicas ?? []).join('\n'); pintarAnalisis();
  $('f-comp').hidden = c.tipo !== 'comparativa'; $<HTMLInputElement>('f-prog').value = a.programadoPara ? a.programadoPara.slice(0, 16) : '';
  const ctr = $('f-controles'); ctr.replaceChildren(); ctr.append(el('strong', `Estado: ${a.estado}${a.publicadoEn ? ` · publicado ${a.publicadoEn.slice(0, 10)}` : ''}`));
  for (const m of a.avisos ?? []) ctr.append(el('div', `Revisión: ${m}`, 'av'));
  for (const m of a.controles.errores) ctr.append(el('div', `✗ ${m}`, 'err')); for (const m of a.controles.avisos) ctr.append(el('div', `! ${m}`, 'av'));
  if (a.controles.puedePublicar) ctr.append(el('div', '✓ Supera los controles de calidad.', 'ok'));
  const vv = $('f-versiones'); vv.replaceChildren(); vv.append(el('h3', 'Versiones'));
  for (const v of [...a.versiones].reverse()) { const b = el('button', `v${v.n} · ${v.guardadaEn.slice(0, 16).replace('T', ' ')} · ${v.autor} · ${v.estado} — restaurar`, 'eda-btn eda-sec'); b.type = 'button'; b.style.margin = '.15rem'; b.addEventListener('click', async () => { const r = await api('restaurar', { id: a.id, version: v.n }); if (!r.success) return dec(r.mensaje); dec('Versión restaurada (vuelve a revisión si estaba publicada).', true); await cargar(); mostrar(r.articulo); }); vv.append(b); }
  vista.src = `/upayp1b4/editorial-vista?id=${encodeURIComponent(a.id)}&t=${Date.now()}`; pintarLista();
}
const contenido = (): Any => ({
  tipo: $<HTMLSelectElement>('f-tipo').value, titulo: $<HTMLInputElement>('f-titulo').value, seoTitulo: $<HTMLInputElement>('f-seo').value, resumen: $<HTMLTextAreaElement>('f-resumen').value,
  categoriaId: $<HTMLSelectElement>('f-cat').value, imagen: $<HTMLInputElement>('f-img').value, imagenAlt: $<HTMLInputElement>('f-alt').value, secciones: secs, comparativa: $<HTMLSelectElement>('f-tipo').value === 'comparativa' ? comp() : undefined,
});
async function guardar(): Promise<Any | null> {
  const r = await api('guardar', { id: actual?.id, revision: actual?.revision, slug: $<HTMLInputElement>('f-slug').value || undefined, contenido: contenido() });
  if (!r.success) { dec(r.mensaje || 'No se pudo guardar.'); return null; }
  return r.articulo;
}
async function estado(a: string) {
  const guardado = !actual?.id || a === 'revision' || a === 'aprobado' || a === 'publicado' ? await guardar() : actual; if (!guardado) return;
  const prog = $<HTMLInputElement>('f-prog').value; const r = await api('estado', { id: guardado.id, a, programadoPara: a === 'publicado' && prog ? new Date(prog).toISOString() : undefined });
  if (!r.success) { dec(`${r.mensaje}${r.detalle?.errores?.length ? ' — ' + r.detalle.errores[0] : ''}`); await cargar(); return mostrar(guardado); }
  dec(a === 'publicado' && prog ? 'Programado: se publicará a su hora si sigue superando los controles.' : `Estado: ${r.articulo.estado}.`, true); await cargar(); mostrar(r.articulo);
}
$('eda-f').addEventListener('submit', async (e) => { e.preventDefault(); const a = await guardar(); if (a) { dec('Guardado.', true); await cargar(); mostrar(a); } });
$('eda-nuevo').addEventListener('click', () => { actual = null; mostrar({ id: '', slug: '', revision: undefined, estado: 'borrador', versiones: [], avisos: [], controles: { errores: [], avisos: [], puedePublicar: false }, contenido: { tipo: 'guia', titulo: '', seoTitulo: '', resumen: '', categoriaId: '', imagen: '', imagenAlt: '', secciones: [{ id: 's1', titulo: '', texto: '', origen: 'editorial', productos: [] }], comparativa: null } }); actual = null; $<HTMLIFrameElement>('eda-vista').hidden = true; });
$('eda-proponer').addEventListener('click', async () => { const r = await api('proponer'); dec(r.success ? `${r.nuevas} propuesta(s) nueva(s).` : r.mensaje, r.success); await cargar(); });
$('f-addsec').addEventListener('click', () => { secs.push({ id: `s${secs.length + 1}`, titulo: '', texto: '', origen: 'editorial', productos: [] }); pintarSecciones(); });
$('f-tipo').addEventListener('change', () => { $('f-comp').hidden = $<HTMLSelectElement>('f-tipo').value !== 'comparativa'; });
$('c-prods').addEventListener('change', pintarAnalisis);
$('b-rev').addEventListener('click', () => estado('revision')); $('b-apr').addEventListener('click', () => estado('aprobado')); $('b-pub').addEventListener('click', () => estado('publicado'));
$('b-arc').addEventListener('click', async () => { if (!actual?.id) return; const r = await api('estado', { id: actual.id, a: 'archivado' }); dec(r.success ? 'Archivado.' : r.mensaje, r.success); await cargar(); if (r.success) mostrar(r.articulo); });
$('b-bor').addEventListener('click', async () => { if (!actual?.id) return; const r = await api('estado', { id: actual.id, a: 'borrador' }); dec(r.success ? 'Vuelve a borrador.' : r.mensaje, r.success); await cargar(); if (r.success) mostrar(r.articulo); });
$('b-del').addEventListener('click', async () => { if (!actual?.id || !confirm('¿Eliminar este artículo? Solo es posible con borradores o archivados.')) return; const r = await api('eliminar', { id: actual.id }); dec(r.success ? 'Eliminado.' : r.mensaje, r.success); await cargar(); if (r.success) mostrar(null); });
void cargar();
