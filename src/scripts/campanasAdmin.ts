/** TREIDILOR — gestor de campañas (panel). DOM con textContent/value: lo escrito nunca se interpreta como HTML. */
type Any = Record<string, any>;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let datos: Any = { campanas: [], propuestas: [], categorias: [], productos: [], guias: [] };
let actual: Any | null = null;
const el = (t: string, txt = '', cls = '') => { const e = document.createElement(t); if (txt) e.textContent = txt; if (cls) e.className = cls; return e; };
const dec = (m: string, ok = false) => { const n = $('cm-msg'); n.textContent = m; n.style.color = ok ? '#86efac' : '#fca5a5'; };
async function api(accion: string, cuerpo: Any = {}): Promise<Any> {
  const r = await fetch('/api/admin/campanas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Campanas': '1' }, body: JSON.stringify({ accion, ...cuerpo }) });
  return r.json().catch(() => ({ success: false, mensaje: 'Respuesta no válida.' }));
}
const opciones = (sel: HTMLSelectElement, items: Array<[string, string]>) => { sel.replaceChildren(); for (const [v, l] of items) sel.append(new Option(l, v)); };
const local = (iso?: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const aIso = (v: string) => (v ? new Date(v).toISOString() : undefined);

function destinos() {
  const t = $<HTMLSelectElement>('m-dtipo').value; const sel = $<HTMLSelectElement>('m-did');
  $('m-ruta-l').hidden = t !== 'ruta'; sel.hidden = t === 'ruta'; (sel.parentElement as HTMLElement).hidden = t === 'ruta';
  opciones(sel, t === 'producto' ? datos.productos.map((p: Any) => [p.id, p.titulo]) : t === 'categoria' ? datos.categorias.map((c: Any) => [c.id, c.name]) : t === 'guia' ? datos.guias.map((g: Any) => [g.slug, g.titulo]) : []);
}
async function cargar() {
  const r = await fetch('/api/admin/campanas', { cache: 'no-store' }).then((x) => x.json()); if (!r.success) return dec(r.mensaje || 'No se pudo cargar.');
  datos = r;
  opciones($<HTMLSelectElement>('m-iprod'), datos.productos.map((p: Any) => [p.id, p.titulo])); opciones($<HTMLSelectElement>('m-cat'), [['', 'Sin categoría'], ...datos.categorias.map((c: Any): [string, string] => [c.id, c.name])]);
  const ul = $('cm-lista'); ul.replaceChildren();
  for (const c of datos.campanas) { const li = el('li'); const b = el('button', c.nombre); b.type = 'button'; if (actual?.id === c.id) b.classList.add('sel'); b.append(el('span', `${c.efectivo}${c.estado !== c.efectivo ? ` (${c.estado})` : ''} · ${c.ubicacion}${c.controles.errores.length ? ` · ${c.controles.errores.length} error(es)` : ''}`, 'eda-est')); b.addEventListener('click', () => abrir(c.id)); li.append(b); ul.append(li); }
  const pr = $('cm-props'); pr.replaceChildren();
  for (const p of datos.propuestas) { const d = el('div', '', 'eda-prop'); d.append(el('strong', p.titular), el('div', p.subtitulo)); const b = el('button', 'Usar como borrador', 'eda-btn'); b.type = 'button'; b.addEventListener('click', () => mostrar({ id: '', revision: undefined, estado: 'borrador', efectivo: 'borrador', versiones: [], controles: { errores: [], avisos: [] }, contenido: p })); d.append(b); pr.append(d); }
  const rd = await fetch('/api/admin/campanas?rendimiento=1&dias=30', { cache: 'no-store' }).then((x) => x.json()).catch(() => null);
  const box = $('cm-rend'); box.replaceChildren();
  if (rd?.success) { const f = rd.rendimiento.fichas; box.append(el('div', `Fichas: ${f.visitas} visitas · ${f.clicsAfiliados} clics afiliados · CTR ${f.ctr ?? '—'} %`)); for (const c of rd.rendimiento.campanas) box.append(el('div', `Banner ${c.id}: ${c.impresiones} impresiones · ${c.clics} clics · CTR ${c.ctr ?? '—'} %`)); box.append(el('div', rd.rendimiento.conversiones.nota)); }
}
async function abrir(id: string) { const r = await fetch(`/api/admin/campanas?id=${encodeURIComponent(id)}`, { cache: 'no-store' }).then((x) => x.json()); if (r.success) mostrar(r.campana); else dec(r.mensaje); }
function mostrar(c: Any | null) {
  actual = c?.id ? c : c ? { ...c, id: '' } : null; $('cm-f').hidden = !c; $('cm-vacio').hidden = Boolean(c); $('cm-vistas').hidden = !c?.id; if (!c) return;
  const k = c.contenido; const v = (id: string, val: any) => ((document.getElementById(id) as HTMLInputElement).value = val ?? '');
  v('m-nombre', k.nombre); v('m-plantilla', k.plantilla); v('m-ubic', k.ubicacion); v('m-titular', k.titular); v('m-sub', k.subtitulo); v('m-btn', k.boton.texto); v('m-dtipo', k.boton.destino.tipo); destinos();
  if (k.boton.destino.tipo === 'ruta') v('m-ruta', k.boton.destino.id); else v('m-did', k.boton.destino.id);
  v('m-iorig', k.imagen.origen); v('m-iprod', k.imagen.productoId ?? ''); v('m-iurl', k.imagen.url ?? ''); v('m-ialt', k.imagen.alt ?? ''); v('m-fondo', k.fondo); v('m-cat', k.categoriaId ?? '');
  v('m-dal', k.escritorio.alineacion); v('m-dim', k.escritorio.imagen); v('m-mal', k.movil.alineacion); v('m-mim', k.movil.imagen); v('m-ini', local(k.inicio)); v('m-fin', local(k.fin));
  const ctr = $('m-ctrl'); ctr.replaceChildren(); ctr.append(el('strong', `Estado: ${c.efectivo ?? c.estado}`)); for (const m of c.controles?.errores ?? []) ctr.append(el('div', `✗ ${m}`, 'err')); for (const m of c.controles?.avisos ?? []) ctr.append(el('div', `! ${m}`, 'av')); if (c.controles?.puedeActivar) ctr.append(el('div', '✓ Supera los controles.', 'ok'));
  const vv = $('m-vers'); vv.replaceChildren(); if (c.versiones?.length) vv.append(el('h3', 'Versiones')); for (const x of [...(c.versiones ?? [])].reverse()) { const b = el('button', `v${x.n} · ${x.guardadaEn.slice(0, 16).replace('T', ' ')} · ${x.autor} — restaurar`, 'eda-btn eda-sec'); b.type = 'button'; b.style.margin = '.15rem'; b.addEventListener('click', async () => { const r = await api('restaurar', { id: c.id, version: x.n }); if (!r.success) return dec(r.mensaje); dec('Versión restaurada como borrador.', true); await cargar(); mostrar(r.campana); }); vv.append(b); }
  if (c.id) { const u = `/upayp1b4/campanas-vista?id=${encodeURIComponent(c.id)}&t=${Date.now()}`; ($('cm-v-d') as HTMLIFrameElement).src = u; ($('cm-v-m') as HTMLIFrameElement).src = u; }
}
const contenido = (): Any => {
  const g = (id: string) => (document.getElementById(id) as HTMLInputElement).value; const tipo = g('m-dtipo');
  return { nombre: g('m-nombre'), plantilla: g('m-plantilla'), ubicacion: g('m-ubic'), titular: g('m-titular'), subtitulo: g('m-sub'), boton: { texto: g('m-btn'), destino: { tipo, id: tipo === 'ruta' ? g('m-ruta') : g('m-did') } }, imagen: { origen: g('m-iorig'), productoId: g('m-iprod'), url: g('m-iurl'), alt: g('m-ialt') }, fondo: g('m-fondo'), categoriaId: g('m-cat'), escritorio: { alineacion: g('m-dal'), imagen: g('m-dim') }, movil: { alineacion: g('m-mal'), imagen: g('m-mim') }, inicio: aIso(g('m-ini')), fin: aIso(g('m-fin')), productos: actual?.contenido?.productos ?? [] };
};
async function guardar() { const r = await api('guardar', { id: actual?.id || undefined, revision: actual?.revision, contenido: contenido() }); if (!r.success) { dec(r.mensaje || 'No se pudo guardar.'); return null; } return r.campana; }
async function estado(a: string) { const g = !actual?.id || a === 'activa' ? await guardar() : actual; if (!g) return; const r = await api('estado', { id: g.id, a }); if (!r.success) { dec(`${r.mensaje}${r.detalle?.errores?.length ? ' — ' + r.detalle.errores[0] : ''}`); await cargar(); return mostrar(g); } dec(`Estado: ${r.campana.estado}.`, true); await cargar(); mostrar(r.campana); }
$('cm-f').addEventListener('submit', async (e) => { e.preventDefault(); const c = await guardar(); if (c) { dec('Guardado.', true); await cargar(); mostrar(c); } });
$('cm-nueva').addEventListener('click', () => mostrar({ id: '', estado: 'borrador', efectivo: 'borrador', versiones: [], controles: { errores: [], avisos: [] }, contenido: { nombre: '', plantilla: 'producto', ubicacion: 'portada-principal', titular: '', subtitulo: '', boton: { texto: 'Ver la ficha', destino: { tipo: 'producto', id: '' } }, imagen: { origen: 'producto', alt: '' }, fondo: 'oscuro', escritorio: { alineacion: 'izquierda', imagen: 'derecha' }, movil: { alineacion: 'izquierda', imagen: 'arriba' } } }));
$('m-dtipo').addEventListener('change', destinos);
$('mb-act').addEventListener('click', () => estado('activa')); $('mb-pau').addEventListener('click', () => estado('pausada')); $('mb-arc').addEventListener('click', () => estado('archivada')); $('mb-bor').addEventListener('click', () => estado('borrador'));
$('mb-del').addEventListener('click', async () => { if (!actual?.id || !confirm('¿Eliminar la campaña? Solo borradores o archivadas.')) return; const r = await api('eliminar', { id: actual.id }); dec(r.success ? 'Eliminada.' : r.mensaje, r.success); await cargar(); if (r.success) mostrar(null); });
void cargar();
