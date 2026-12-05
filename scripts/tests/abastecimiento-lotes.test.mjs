// Abastecimiento · política y lote diario: valores por defecto seguros, límite diario (piloto 5), interruptores,
// simulación sin escrituras, idempotencia por día, nunca productos de muestra, mercado conservado, reversión que
// respeta cambios posteriores, fallo sin escrituras parciales y ejecutor `importar_lote` (simulación).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, conVerificacion } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-abast-lotes-');
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const PRODUCTS = path.join(dir, 'products.json');

const lotes = await import('../../src/lib/abastecimiento/lotes.ts');
const pol = await import('../../src/lib/abastecimiento/politica.ts');
const reg = await import('../../src/lib/abastecimiento/registroLotes.ts');
const apply = await import('../../src/lib/automationApply.ts');
const proposals = await import('../../src/lib/automationProposals.ts');

const AHORA = new Date('2026-11-30T10:00:00Z');
const MANANA = new Date('2026-12-01T10:00:00Z');
const clasificar = () => ({ categoriaId: 'sonido', subcategoriaId: null, familiaId: null, confianza: 'probable', motivo: 'prueba' });
const TITULOS_ALIEXPRESS = [
  'Auriculares bluetooth deportivos para correr',
  'Diadema gamer con micrófono RGB',
  'Bocina Bluetooth portátil resistente al agua',
  'Auriculares inalámbricos con cancelación de ruido',
  'Carcasa protectora para iPhone 15',
  'Cargador rápido USB-C 65W GaN',
  'Batería externa 20000 mAh con carga rápida',
  'Soporte para móvil de coche con imán',
];
const ali = (n, over = {}) => {
  const id = String(1005002000000000 + n);
  return {
    network: 'aliexpress', externalId: id, affiliateUrl: `https://s.click.aliexpress.com/e/_k${n}`, directUrl: `https://es.aliexpress.com/item/${id}.html`,
    title: TITULOS_ALIEXPRESS[n - 1], description: 'Auriculares', price: 10 + n, originalPrice: 15 + n, currency: 'EUR',
    inStock: true, availability: 'in_stock', mainImage: `https://ae01.alicdn.com/kf/${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`,
    merchantId: `t${n}`, category: 'Audio', rating: 4.6, reviewCount: 30, syncedAt: '2026-11-29T00:00:00Z', firstSeenAt: '2026-11-20T00:00:00Z', ...over,
  };
};
const CACHE = [
  ...Array.from({ length: 8 }, (_, i) => ali(i + 1)),
  ali(50, { estimated: true, title: 'Auriculares bluetooth de MUESTRA' }),
  {
    network: 'ebay', externalId: 'v1|227266880001|0', affiliateUrl: 'https://www.ebay.de/itm/227266880001?mkmk=5339226984', directUrl: 'https://www.ebay.de/itm/227266880001',
    title: 'Kopfhörer Bluetooth Neu Modell', price: 20, originalPrice: 20, currency: 'EUR', inStock: true, availability: 'in_stock',
    mainImage: 'https://i.ebayimg.com/images/g/x/s-l500.jpg', extraImages: [], merchantName: 'haendler', merchantId: 'haendler', category: 'Kopfhörer',
    technicalSpecs: { Estado: 'Neu', 'Ubicación': 'DE' }, syncedAt: '2026-11-29T00:00:00Z', firstSeenAt: '2026-11-20T00:00:00Z',
  },
];
const CATEGORIAS = [{ id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: ['auriculares'], parentId: null }];

function reset() {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isFile()) { try { fs.chmodSync(p, 0o666); } catch { /* */ } fs.rmSync(p, { force: true }); }
    else fs.rmSync(p, { recursive: true, force: true });
  }
  fs.writeFileSync(PRODUCTS, '[]');
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify(CATEGORIAS));
  fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: '2026-11-29T00:00:00Z', products: (CACHE).map((p) => conVerificacion(p, '2026-11-30T09:00:00Z')) }));
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
}
const encendida = (over = {}) => ({ ...pol.politicaPorDefecto(), autoimportacion: true, autopublicacion: true, ...over });
// Política de prueba con controles de diversidad por lote desactivados (solo para aislar el límite diario del escalón en el test).
const politicaSinDiversidad = (over = {}) => ({
  ...pol.politicaPorDefecto(),
  autoimportacion: true,
  autopublicacion: true,
  calidad: { ...pol.politicaPorDefecto().calidad, porLote: { ...pol.politicaPorDefecto().calidad.porLote, maxPorModelo: 99, maxPorVendedor: 99, maxPorSubcategoria: 99 } },
  ...over,
});
const productos = () => JSON.parse(fs.readFileSync(PRODUCTS, 'utf8'));
const foto = () => Object.fromEntries(fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
const ctx = (over = {}) => ({ ahora: AHORA, clasificar, categorias: CATEGORIAS, ...over });

test('política por defecto: autoimportación y autopublicación APAGADAS, piloto 5/día, sólo ES', () => {
  reset();
  const { politica, existe, errores } = pol.cargarPolitica();
  assert.equal(existe, false);
  assert.deepEqual(errores, []);
  assert.equal(politica.autoimportacion, false);
  assert.equal(politica.autopublicacion, false);
  assert.equal(politica.limiteDiario, 5);
  assert.deepEqual(politica.mercados, ['ES']);
  assert.equal(politica.colaRevision, 'import-review.json');
  assert.equal(pol.autoimportacionGlobalActiva(), false);
});

test('validación de la política: sólo un `true` explícito enciende; valores no válidos se ignoran con error; gana lo más restrictivo', () => {
  const { politica, errores } = pol.validarPolitica({ autopublicacion: 'true', limiteDiario: -3, mercados: ['ESP'], porRed: { ebay: { permitido: false } }, porCategoria: { sonido: { confianzaMinima: 'segura' } } });
  assert.equal(politica.autopublicacion, false);
  assert.equal(politica.limiteDiario, 5);
  assert.deepEqual(politica.mercados, ['ES']);
  assert.equal(errores.length, 3);
  const r = pol.reglaEfectiva(politica, { red: 'aliexpress', mercado: 'ES', clasificacion: { categoriaId: 'sonido' } });
  assert.equal(r.confianzaMinima, 'segura', 'la categoría endurece la confianza');
  assert.equal(pol.reglaEfectiva(politica, { red: 'ebay', mercado: 'ES', clasificacion: null }).permitido, false);
  // Guardar con errores no escribe.
  assert.equal(pol.guardarPolitica({ limiteDiario: 'mucho' }).ok, false);
});

test('SIMULACIÓN: no escribe nada (ni catálogo, ni lotes, ni candidatos, ni revisión) y respeta el límite de 5', async () => {
  reset();
  const antes = foto();
  const plan = await lotes.ejecutarLote('simulacion', ctx({ politica: politicaSinDiversidad() }));
  assert.equal(plan.ejecutado, false);
  // Títulos distintos y sin controles de diversidad por lote: el límite diario (piloto 5/día, escalonMaximo: 1) es el que corta.
  assert.equal(plan.seleccion.length, 5, 'solo entran 5 por el límite diario del escalón piloto');
  assert.ok(plan.seleccion.every((s) => s.simulacion === 'created'), 'todos deben crearse en simulación');
  assert.equal(plan.excluidos.limite_diario, 3, 'los 3 restantes se excluyen por límite diario');
  // El interruptor global está apagado (reset lo borra), por eso la simulación no se ejecuta de verdad.
  assert.ok(plan.bloqueos.includes('interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED'));
  assert.deepEqual(foto(), antes, 'ningún archivo cambió');
});

test('producto de muestra y mercado DE: nunca entran en un lote del mercado ES', async () => {
  reset();
  // Sin controles de diversidad por lote (aíslan el límite diario); escalonMaximo: 1 fija el escalón piloto (5/día) aunque el archivo diga 50.
  const plan = await lotes.ejecutarLote('simulacion', ctx({ politica: politicaSinDiversidad(), categorias: CATEGORIAS, ahora: AHORA, clasificar }));
  const claves = plan.seleccion.map((s) => s.clave);
  assert.equal(claves.length, 5, 'el escalón piloto limita a 5 aunque el archivo pida 50');
  assert.equal(plan.excluidos.limite_diario, 3, 'los 3 restantes se excluyen por límite diario del escalón');
  assert.ok(!claves.some((c) => c.includes('1005002000000050')), 'la muestra no se selecciona');
  assert.ok(!claves.some((c) => c.startsWith('ebay:')), 'el anuncio de ebay.de (DE) no entra en ES');
  assert.equal(plan.excluidos.mercado_no_admitido, 1);
  assert.ok(plan.excluidos.estado_descartado >= 1);
});

test('REAL bloqueado: interruptor global apagado, o política con autopublicación apagada → nada escrito', async () => {
  reset();
  const antes = foto();
  let plan = await lotes.ejecutarLote('real', ctx({ politica: encendida() }));
  assert.equal(plan.ejecutado, false);
  assert.deepEqual(plan.bloqueos, ['interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED']);
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  plan = await lotes.ejecutarLote('real', ctx({ politica: encendida({ autopublicacion: false }) }));
  assert.equal(plan.ejecutado, false);
  assert.ok(plan.bloqueos.includes('autopublicacion_desactivada_en_politica'));
  plan = await lotes.ejecutarLote('real', ctx()); // política por defecto del archivo (inexistente)
  assert.equal(plan.ejecutado, false);
  assert.deepEqual(foto(), antes);
});

test('REAL con todo encendido: 5/día, idempotente el mismo día, nuevo cupo al día siguiente, sin duplicados ni muestras', async () => {
  reset();
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  const politica = politicaSinDiversidad();
  const p1 = await lotes.ejecutarLote('real', ctx({ politica }));
  assert.equal(p1.ejecutado, true, p1.mensaje);
  assert.equal(p1.lote.clave, 'abast-20261130');
  assert.equal(productos().length, 5);
  assert.equal(p1.lote.cambios.filter((c) => c.antes === null).length, 5);
  assert.ok(p1.lote.copias.length >= 0);
  const p2 = await lotes.ejecutarLote('real', ctx({ politica }));
  assert.equal(p2.ejecutado, false);
  assert.match(p2.mensaje, /ya se aplicó/);
  assert.equal(productos().length, 5, 'la repetición no importa nada');
  const p3 = await lotes.ejecutarLote('real', ctx({ politica, ahora: MANANA }));
  assert.equal(p3.ejecutado, true);
  const lista = productos();
  assert.equal(lista.length, 8, 'los 3 restantes al día siguiente');
  assert.equal(new Set(lista.map((p) => p.sourceId || p.id)).size, 8, 'sin duplicados');
  assert.ok(!JSON.stringify(lista).includes('MUESTRA'), 'ningún producto de muestra importado');
  assert.equal(lotes.importadosEnDia('2026-11-30'), 5);
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});

test('límite diario por ámbito (red): sólo 2 de AliExpress aunque el global sea 5', async () => {
  reset();
  const plan = await lotes.ejecutarLote('simulacion', ctx({ politica: politicaSinDiversidad({ porRed: { aliexpress: { limiteDiario: 2 } } }) }));
  assert.equal(plan.seleccion.length, 2, 'el ámbito red limita a 2 aunque el global sea 5');
  assert.equal(plan.excluidos.limite_diario_del_ambito, 6, 'los 6 restantes se excluyen por límite del ámbito red');
});

test('reversión del lote: retira lo intacto y CONSERVA la ficha cambiada después; no se reaplica ese día', async () => {
  reset();
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  const politica = politicaSinDiversidad();
  const p1 = await lotes.ejecutarLote('real', ctx({ politica }));
  const tocada = p1.lote.cambios[0].productId;
  const lista = productos();
  lista.find((p) => p.id === tocada).price = 99.99; // refresco legítimo posterior
  fs.writeFileSync(PRODUCTS, JSON.stringify(lista, null, 2));
  const rev = reg.revertirLote(p1.lote.clave, 'tester');
  assert.equal(rev.revertidos.length, 4);
  assert.deepEqual(rev.conservados.map((c) => c.productId), [tocada]);
  assert.deepEqual(productos().map((p) => p.id), [tocada]);
  const lote = reg.leerLote(p1.lote.clave);
  assert.equal(lote.estado, 'revertido_parcial');
  assert.ok(lote.auditoria.some((a) => a.accion === 'revertir'));
  const otra = await lotes.ejecutarLote('real', ctx({ politica }));
  assert.equal(otra.ejecutado, false);
  assert.ok(otra.bloqueos.includes('lote_del_dia_revertido_parcial'));
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});

test('revertirCampos: sólo vuelve atrás los campos que siguen valiendo lo que escribió el lote (también en `extra`)', () => {
  const antes = { id: 'a', price: 10, title: 'T', extra: { offers: [1], nota: 'x' } };
  const despues = { id: 'a', price: 12, title: 'T2', extra: { offers: [1, 2], nota: 'x' } };
  const actual = { id: 'a', price: 15, title: 'T2', extra: { offers: [1, 2], nota: 'y' }, nuevo: true };
  const r = reg.revertirCampos(antes, despues, actual);
  assert.deepEqual(r.ficha, { id: 'a', price: 15, title: 'T', extra: { offers: [1], nota: 'y' }, nuevo: true });
  assert.deepEqual(r.conservados, ['price']);
});

test('fallo al escribir: el lote queda «fallido» y el catálogo intacto (sin escrituras parciales)', async (t) => {
  reset();
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  fs.chmodSync(PRODUCTS, 0o444);
  const antes = fs.readFileSync(PRODUCTS, 'utf8');
  const plan = await lotes.ejecutarLote('real', ctx({ politica: encendida() }));
  fs.chmodSync(PRODUCTS, 0o666);
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
  if (plan.ejecutado) { t.skip('el sistema de archivos permite escribir sobre un archivo de sólo lectura'); return; }
  assert.equal(plan.lote.estado, 'fallido');
  assert.equal(fs.readFileSync(PRODUCTS, 'utf8'), antes);
});

test('ejecutor `importar_lote` (tipo importacion): sólo SIMULACIÓN, previsualiza altas y rechaza candidatos no válidos', async () => {
  reset();
  const info = apply.executorInfo('importacion');
  assert.equal(info.id, 'importar_lote');
  assert.equal(info.writes, false);
  assert.equal(info.permission, 'master');
  const { candidatos } = await lotes.calcularCandidatos(ctx());
  const valido = candidatos.find((c) => c.estado === 'valido');
  const descartado = candidatos.find((c) => c.estado === 'descartado');
  const crear = (claves, key) => {
    const r = proposals.createProposal('director', { agent: '03', type: 'importacion', title: 'Importar lote piloto', payload: { candidatos: claves }, risk: 'medio' }, { idempotencyKey: key });
    assert.equal(r.ok, true, r.message);
    assert.equal(proposals.decideProposal(r.proposal.id, 'aprobada', { id: 'owner', name: 'Owner' }, null).ok, true);
    return r.proposal.id;
  };
  const actor = { id: 'owner', name: 'Owner', master: true };
  const deps = { products: () => [], categories: () => CATEGORIAS, candidatos: () => candidatos };
  const prev = apply.previewProposal(crear([valido.clave], 'imp-lote-0001'), actor, deps);
  assert.equal(prev.ok, true, prev.message);
  assert.equal(prev.writes, false);
  assert.deepEqual(prev.changes.map((c) => c.campo), [`alta:${valido.clave}`]);
  const mal = apply.previewProposal(crear([descartado.clave], 'imp-lote-0002'), actor, deps);
  assert.equal(mal.ok, false);
  assert.equal(mal.code, 'datos_cambiaron');
  const noMaster = apply.previewProposal(crear([valido.clave], 'imp-lote-0003'), { ...actor, master: false }, deps);
  assert.equal(noMaster.code, 'permiso_insuficiente');
  assert.equal(productos().length, 0, 'el ejecutor no escribe en el catálogo');
});
