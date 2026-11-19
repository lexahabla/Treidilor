// Aplicación SEGURA de propuestas (solo ejecutores de SIMULACIÓN): segunda acción explícita, interruptor apagado por defecto, permisos por tipo, previsualización con token ligado a la
// versión de los datos, ventana de aplicación, idempotencia, duplicados, tipos sin ejecutor, detención ante incertidumbre y AUSENCIA TOTAL de escrituras sobre datos comerciales.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-aplicacion-');
for (const k of ['AUTOMATION_API_ENABLED', 'AUTOMATION_PROPOSALS_ENABLED', 'AUTOMATION_APPLY_ENABLED']) delete process.env[k];
const prod = (id, price, over = {}) => ({ id, slug: id, title: `Producto ${id}`, price, category: 'Sonido', category_id: 'sonido', merchant: 'Tienda', currency: 'EUR', inStock: true, affiliateUrl: 'https://a.example/x', image: '/i.jpg', description: 'd', brand: 'Marca', ...over });
const PRODUCTOS = [prod('p001', 40), prod('p002', 100), prod('p003', 10, { category: 'Hogar', category_id: 'hogar' })];
const CATS = [
  { id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: ['auriculares'] }, { id: 'hogar', name: 'Hogar', slug: 'hogar', icon: '🏠', keywords: ['casa'] },
  { id: 'auriculares', name: 'Auriculares', slug: 'auriculares', icon: '', keywords: [], parentId: 'sonido' },
];
const escribirDatos = () => { fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(PRODUCTOS)); fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify(CATS)); fs.writeFileSync(path.join(dir, 'sections.json'), '[]'); fs.writeFileSync(path.join(dir, 'deleted-product-ids.json'), '[]'); };
escribirDatos();
const Cat = await import('../../src/lib/catalog.ts');
const A = await import('../../src/lib/automationApi.ts');
const P = await import('../../src/lib/automationProposals.ts');
const Ap = await import('../../src/lib/automationApply.ts');
const Auth = await import('../../src/lib/adminAuth.ts');
const Users = await import('../../src/lib/userStore.ts');
const admin = await import('../../src/pages/api/admin/automation-proposals.ts');
const B = 'http://localhost';
const sha = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null);
const DATOS = ['products.json', 'categories.json', 'sections.json', 'deleted-product-ids.json'];
const huella = () => DATOS.map((n) => sha(path.join(dir, n))).join('|');
const ANTES = huella();

const maestro = Users.toPublicUser(Auth.authenticateUser('tester', 'Test-pass-123'));
Users.createUser({ username: 'segundo', name: 'Segundo Admin', password: 'Otra-clave-123', role: 'admin' }, maestro);
const cookieDe = (u, p) => Auth.createAdminSession(Auth.authenticateUser(u, p)).split(';')[0];
const CM = await adminCookie(); const CA = cookieDe('segundo', 'Otra-clave-123');
const H = { 'Content-Type': 'application/json', 'X-Automation-Admin': '1' };
const post = (body, cookie = CM) => admin.POST({ request: new Request(`${B}/api/admin/automation-proposals`, { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify(body) }) });
const get = (q, cookie = CM) => admin.GET({ request: new Request(`${B}/api/admin/automation-proposals${q}`, { headers: { Cookie: cookie } }) });
let n = 0;
const nueva = (tipo, payload, aprobar = true, cookie = CM) => { n += 1; const r = P.createProposal('c1', { agent: '05', type: tipo, title: `Propuesta de aplicación ${n}`, payload, evidence: [{ kind: 'texto', value: 'dos lecturas verificadas' }], risk: 'medio' }, { idempotencyKey: `clave-apl-${String(n).padStart(4, '0')}` }); assert.equal(r.ok, true, r.message); if (aprobar) assert.equal(P.decideProposal(r.proposal.id, 'aprobada', { id: 'u1', name: 'Revisor' }, null).ok, true); return r.proposal; };
const previsualizar = async (id, cookie = CM) => { const r = await post({ action: 'preview', id }, cookie); return { status: r.status, ...(await r.json()) }; };
const aplicar = async (id, previewToken, extra = {}, cookie = CM) => { const r = await post({ action: 'apply', id, previewToken, confirm: true, ...extra }, cookie); return { status: r.status, ...(await r.json()) }; };

test('APAGADO POR DEFECTO · con la cola activa pero sin interruptor de aplicación, previsualizar y aplicar responden 403 y el detalle lo indica', async () => {
  process.env.AUTOMATION_API_ENABLED = 'true'; process.env.AUTOMATION_PROPOSALS_ENABLED = 'true';
  const p = nueva('precio', { productId: 'p001', antes: 40, despues: 35 });
  assert.equal(A.featureEnabled('apply'), false);
  for (const acc of [{ action: 'preview', id: p.id }, { action: 'apply', id: p.id, previewToken: 'a'.repeat(64), confirm: true }]) { const r = await post(acc); assert.equal(r.status, 403); assert.equal((await r.json()).code, 'aplicacion_desactivada'); }
  const d = await (await get(`?id=${p.id}`)).json(); assert.equal(d.applyEnabled, false); assert.equal(d.executor.id, 'precio-simulado'); assert.equal(d.executor.simulation, true); assert.equal(d.executor.writes, false);
  for (const v of ['1', 'TRUE', ' true']) { process.env.AUTOMATION_APPLY_ENABLED = v; assert.equal(A.featureEnabled('apply'), false, v); }
  process.env.AUTOMATION_APPLY_ENABLED = 'true'; assert.equal(A.featureEnabled('apply'), true);
});

test('SEGUNDA ACCIÓN · una aprobación no aplica; hace falta propuesta aprobada, previsualización, token y confirmación explícita', async () => {
  const pendiente = nueva('precio', { productId: 'p001', antes: 40, despues: 36 }, false);
  assert.equal((await previsualizar(pendiente.id)).code, 'no_aprobada');
  const rech = nueva('precio', { productId: 'p001', antes: 40, despues: 37 }, false); P.decideProposal(rech.id, 'rechazada', { id: 'u1', name: 'Revisor' }, null); assert.equal((await previsualizar(rech.id)).code, 'no_aprobada');
  const p = nueva('precio', { productId: 'p001', antes: 40, despues: 38 });
  assert.equal(P.getProposalAdmin(p.id).proposal.application, null, 'aprobada ≠ aplicada');
  const pv = await previsualizar(p.id); assert.equal(pv.status, 200); assert.equal(pv.simulation, true); assert.equal(pv.writes, false); assert.deepEqual(pv.changes, [{ campo: 'price', antes: 40, despues: 38 }]); assert.deepEqual(pv.inverse, [{ campo: 'price', antes: 38, despues: 40 }]); assert.match(pv.previewToken, /^[0-9a-f]{64}$/);
  assert.equal((await previsualizar(p.id)).previewToken, pv.previewToken, 'el token es determinista');
  assert.equal((await post({ action: 'apply', id: p.id, previewToken: pv.previewToken })).status, 400, 'sin confirm');
  assert.equal((await post({ action: 'apply', id: p.id, previewToken: pv.previewToken, confirm: 'si' })).status, 400, 'confirm debe ser true');
  assert.equal((await post({ action: 'apply', id: p.id, confirm: true })).status, 400, 'sin token');
  assert.equal((await aplicar(p.id, 'f'.repeat(64))).code, 'vista_previa_obsoleta');
  assert.equal(P.getProposalAdmin(p.id).proposal.application, null, 'las peticiones rechazadas no registran nada');
});

test('APLICACIÓN SIMULADA · registra la aplicación, su inverso e historial; es idempotente; no modifica ningún dato comercial', async () => {
  const p = nueva('precio', { productId: 'p002', antes: 100, despues: 90 });
  const pv = await previsualizar(p.id); const a = await aplicar(p.id, pv.previewToken);
  assert.equal(a.status, 200); assert.equal(a.applied, true); assert.equal(a.simulated, true); assert.equal(a.wroteData, false); assert.match(a.notice, /SIMULADA/);
  assert.equal(a.proposal.application.mode, 'simulada'); assert.equal(a.proposal.application.by.id, maestro.id); assert.deepEqual(a.proposal.application.inverse, [{ campo: 'price', antes: 90, despues: 100 }]); assert.equal(a.proposal.applied, false);
  assert.deepEqual(a.proposal.history.map((h) => h.event), ['creada', 'aprobada', 'aplicacion_simulada']);
  const rep = await aplicar(p.id, pv.previewToken); assert.equal(rep.status, 200); assert.equal(rep.applied, false, 'repetir no vuelve a aplicar'); assert.equal(P.getProposalAdmin(p.id).proposal.history.length, 3);
  assert.equal((await aplicar(p.id, 'e'.repeat(64))).code, 'ya_aplicada');
  assert.equal(huella(), ANTES, 'catálogo, categorías, secciones y eliminados intactos');
  const d = await (await get(`?id=${p.id}`)).json(); assert.equal(d.proposal.application.mode, 'simulada');
});

test('DATOS CAMBIADOS · si el precio actual ya no es el que vio el agente, o cambia tras la previsualización, se detiene sin modificar nada', async () => {
  const p = nueva('precio', { productId: 'p003', antes: 10, despues: 9 }); const pv = await previsualizar(p.id); assert.equal(pv.status, 200);
  const cambiados = PRODUCTOS.map((x) => (x.id === 'p003' ? { ...x, price: 12 } : x)); fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(cambiados)); Cat.invalidateCatalogCache();
  const ap = await aplicar(p.id, pv.previewToken); assert.equal(ap.status, 409); assert.equal(ap.code, 'datos_cambiaron');
  assert.equal((await previsualizar(p.id)).code, 'datos_cambiaron'); assert.equal(P.getProposalAdmin(p.id).proposal.application, null);
  escribirDatos(); Cat.invalidateCatalogCache();
  const q = nueva('precio', { productId: 'p003', antes: 10, despues: 9.5 }); const pq = await previsualizar(q.id);
  const cambiados2 = PRODUCTOS.map((x) => (x.id === 'p003' ? { ...x, price: 10.004 } : x)); fs.writeFileSync(path.join(dir, 'products.json'), JSON.stringify(cambiados2)); Cat.invalidateCatalogCache();
  assert.equal((await previsualizar(q.id)).status, 200, 'una diferencia de 0,004 € no invalida (tolerancia de redondeo)');
  escribirDatos(); Cat.invalidateCatalogCache();
  const gone = nueva('precio', { productId: 'no-existe', antes: 1, despues: 2 }); assert.equal((await previsualizar(gone.id)).code, 'producto_no_encontrado');
  assert.equal(pq.status, 200); assert.equal(huella(), ANTES);
});

test('PERMISOS POR TIPO · precio y corrección exigen administrador principal; categoría basta con administrador; un administrador normal no aplica precios', async () => {
  const pr = nueva('precio', { productId: 'p001', antes: 40, despues: 39 }); const r1 = await previsualizar(pr.id, CA); assert.equal(r1.status, 403); assert.equal(r1.code, 'permiso_insuficiente'); assert.equal((await previsualizar(pr.id, CM)).status, 200);
  const ca = nueva('categoria', { productId: 'p003', categoryId: 'sonido', subcategoryId: 'auriculares' }); const r2 = await previsualizar(ca.id, CA); assert.equal(r2.status, 200);
  assert.deepEqual(r2.changes.map((c) => c.campo).sort(), ['category_id', 'subcategory_id']); assert.equal(r2.executor.permission, 'admin');
  const ap = await aplicar(ca.id, r2.previewToken, {}, CA); assert.equal(ap.status, 200); assert.equal(ap.proposal.application.by.id !== maestro.id, true);
  const co = nueva('correccion_catalogo', { productId: 'p001', campo: 'brand', antes: 'Marca', despues: 'Marca Corregida' }); assert.equal((await previsualizar(co.id, CA)).status, 403); const rc = await previsualizar(co.id, CM); assert.equal(rc.status, 200); assert.deepEqual(rc.changes, [{ campo: 'brand', antes: 'Marca', despues: 'Marca Corregida' }]);
  assert.equal(huella(), ANTES);
});

test('TIPOS Y CONTENIDOS · sin ejecutor autorizado se rechaza; categorías inexistentes, cambios sospechosos o sin efecto detienen la aplicación', async () => {
  for (const tipo of ['portada', 'campana', 'importacion', 'borrador_ficha', 'investigacion', 'otro']) { const p = nueva(tipo, { x: 1 }); const r = await previsualizar(p.id); assert.equal(r.status, 422, tipo); assert.equal(r.code, 'tipo_sin_ejecutor'); }
  assert.deepEqual([...Ap.EXECUTOR_TYPES].sort(), ['categoria', 'correccion_catalogo', 'precio']);
  assert.equal((await previsualizar(nueva('categoria', { productId: 'p001', categoryId: 'inventada' }).id)).code, 'categoria_no_valida');
  assert.equal((await previsualizar(nueva('categoria', { productId: 'p001', categoryId: 'hogar', subcategoryId: 'auriculares' }).id)).code, 'categoria_no_valida', 'subcategoría de otra categoría');
  assert.equal((await previsualizar(nueva('categoria', { productId: 'p001', categoryId: 'sonido' }).id)).code, 'sin_cambio');
  assert.equal((await previsualizar(nueva('precio', { productId: 'p002', antes: 100, despues: 20 }).id)).code, 'cambio_sospechoso');
  assert.equal((await previsualizar(nueva('precio', { productId: 'p002', antes: 100, despues: -5 }).id)).code, 'payload_no_valido');
  assert.equal((await previsualizar(nueva('correccion_catalogo', { productId: 'p001', campo: 'price', antes: 1, despues: 'x' }).id)).code, 'payload_no_valido', 'solo title, brand o merchant');
  assert.equal(huella(), ANTES);
});

test('VENTANA Y DUPLICADOS · pasados 7 días desde la aprobación no se aplica; el mismo cambio sobre el mismo objetivo no se aplica dos veces', async () => {
  const vieja = nueva('categoria', { productId: 'p001', categoryId: 'hogar' });
  const store = JSON.parse(fs.readFileSync(path.join(dir, 'automation-proposals.json'), 'utf8')); store.proposals.find((x) => x.id === vieja.id).decision.at = new Date(Date.now() - 8 * 86_400_000).toISOString(); fs.writeFileSync(path.join(dir, 'automation-proposals.json'), JSON.stringify(store));
  assert.equal((await previsualizar(vieja.id)).code, 'ventana_vencida');
  const a = nueva('categoria', { productId: 'p002', categoryId: 'hogar' }); const pa = await previsualizar(a.id); assert.equal((await aplicar(a.id, pa.previewToken)).status, 200);
  const b = nueva('categoria', { productId: 'p002', categoryId: 'hogar' }); const pb = await previsualizar(b.id); const dup = await aplicar(b.id, pb.previewToken); assert.equal(dup.status, 409); assert.equal(dup.code, 'objetivo_ya_aplicado'); assert.equal(P.getProposalAdmin(b.id).proposal.application, null);
});

test('LISTA Y AUDITORÍA · todo queda auditado sin cargas ni secretos; no hay aplicación real; ninguna propuesta pasa a `applied:true`', () => {
  const lineas = fs.readFileSync(path.join(dir, 'automation-audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const apl = lineas.filter((l) => l.event === 'aplicacion_propuesta'); const prev = lineas.filter((l) => l.event === 'previsualizacion_propuesta');
  assert.ok(apl.length >= 3 && prev.length >= 5); for (const l of [...apl, ...prev]) { assert.equal(l.scope, 'panel'); assert.match(l.detail, /^propuesta=pr_[0-9a-f]{16} usuario=/); }
  assert.ok(apl.some((l) => /aplicada_simulada/.test(l.detail)) && apl.some((l) => /repetida/.test(l.detail)) && apl.some((l) => /rechazada=/.test(l.detail)));
  const crudo = fs.readFileSync(path.join(dir, 'automation-audit.jsonl'), 'utf8'); for (const s of ['Marca Corregida', 'dos lecturas verificadas', 'previewToken']) assert.ok(!crudo.includes(s), `la auditoría contiene «${s}»`);
  const guardado = JSON.parse(fs.readFileSync(path.join(dir, 'automation-proposals.json'), 'utf8')); assert.ok(guardado.proposals.every((x) => x.applied === false)); assert.ok(guardado.proposals.some((x) => x.application && x.application.mode === 'simulada'));
  assert.equal(huella(), ANTES);
});

test('ESTÁTICO · la aplicación solo LEE catálogo y categorías; la única escritura es la del almacén de propuestas; la ruta y el panel no usan escritura directa', () => {
  const raiz = new URL('../../', import.meta.url);
  const apl = fs.readFileSync(new URL('src/lib/automationApply.ts', raiz), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(apl, /productStore|writeProducts|upsert|catalogStore|offerRefresh|homeLayout|writeCategories|saveCatalog|writeFileSync|appendFileSync|renameSync/i);
  assert.deepEqual([...apl.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort(), ['./automationProposals', './catalog', './categories', 'node:crypto']);
  const ruta = fs.readFileSync(new URL('src/pages/api/admin/automation-proposals.ts', raiz), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(ruta, /productStore|writeProducts|upsert|catalogStore|offerRefresh|homeLayout|categories['"]|writeFileSync|appendFileSync/i);
  const pag = fs.readFileSync(new URL('src/pages/upayp1b4/propuestas.astro', raiz), 'utf8'); assert.match(pag, /SIMULACIÓN/); assert.doesNotMatch(pag, /innerHTML|insertAdjacentHTML|set:html/);
});
