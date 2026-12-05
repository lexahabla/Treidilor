// Abastecimiento · ronda 2: política con ESCALONES (piloto 5 → 10 → 25 → 50), criterios de promoción verificables,
// falla cerrada ante configuración inválida, `porDefecto` que sólo endurece, controles de calidad del integrador
// (precio mínimo, marcas premium y «original» en eBay, diversidad por lote) y atribución eBay con NUESTRA campaña.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, conVerificacion } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-abast-escalones-');
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
delete process.env.EBAY_CAMPAIGN_ID;

const pol = await import('../../src/lib/abastecimiento/politica.ts');
const lotes = await import('../../src/lib/abastecimiento/lotes.ts');
const esc = await import('../../src/lib/abastecimiento/escalones.ts');
const est = await import('../../src/lib/abastecimiento/estado.ts');

const AHORA = new Date('2026-11-30T10:00:00Z');
const CATEGORIAS = [
  { id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: ['auriculares'], parentId: null },
  { id: 'sonido--auriculares', name: 'Auriculares', slug: 'auriculares', icon: '🎧', keywords: ['auriculares'], parentId: 'sonido' },
  { id: 'sonido--altavoces', name: 'Altavoces', slug: 'altavoces', icon: '🔊', keywords: ['altavoz'], parentId: 'sonido' },
];
const clasificar = (p) => ({ categoriaId: 'sonido', subcategoriaId: /altavoz/i.test(p.titulo) ? 'sonido--altavoces' : 'sonido--auriculares', familiaId: null, confianza: 'probable', motivo: 'prueba' });
const ali = (n, over = {}) => {
  const id = String(1005004000000000 + n);
  return {
    network: 'aliexpress', externalId: id, affiliateUrl: `https://s.click.aliexpress.com/e/_q${n}`, directUrl: `https://es.aliexpress.com/item/${id}.html`,
    title: `Producto ${n}`, price: 20 + n, originalPrice: 30 + n, currency: 'EUR', inStock: true, availability: 'in_stock',
    mainImage: `https://ae01.alicdn.com/kf/q${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`, merchantId: `t${n}`, category: 'Audio',
    syncedAt: '2026-11-29T00:00:00Z', firstSeenAt: '2026-11-20T00:00:00Z', ...over,
  };
};
const COLORES = ['rojo', 'azul', 'verde', 'negro', 'blanco', 'gris', 'rosa', 'morado'];
function preparar(cache) {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(dir, 'products.json'), '[]');
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify(CATEGORIAS));
  fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: '2026-11-29T00:00:00Z', products: (cache).map((p) => conVerificacion(p)) }));
}
const ctx = (politica) => ({ ahora: AHORA, clasificar, categorias: CATEGORIAS, politica });
const encendida = (over = {}) => ({ ...pol.politicaPorDefecto(), autoimportacion: true, autopublicacion: true, ...over });
const libre = { maxPorModelo: 99, maxPorVendedor: 99, maxPorSubcategoria: 99 };

test('valores por defecto: escalones 5/10/25/50, sólo piloto permitido, promoción manual, todo APAGADO', () => {
  const p = pol.politicaPorDefecto();
  assert.deepEqual(p.escalones.map((e) => e.limiteDiario), [5, 10, 25, 50]);
  assert.equal(p.escalonMaximo, 1);
  assert.equal(p.promocionAutomatica, false);
  assert.equal(p.autoimportacion, false);
  assert.equal(p.autopublicacion, false);
  assert.equal(p.presupuestoApiDiario, 0);
  assert.equal(p.calidad.precioMinimo, 5);
  assert.deepEqual(p.calidad.porLote, { maxPorModelo: 1, maxPorVendedor: 1, maxPorSubcategoria: 2 });
  assert.ok(p.calidad.marcasPremium.includes('airpods') && p.calidad.marcasPremium.includes('galaxy'));
  assert.deepEqual(p.criteriosPromocion, { ventanaLotes: 5, diasEstabilidad: 7, tasaErrorMaxima: 0, duplicadosMaximos: 0, lotesRevertidosMaximos: 0, atribucionMinima: 1, integridadObligatoria: true });
});

test('escalones inválidos (no crecientes, vacíos, ids repetidos) → error y se conservan los seguros', () => {
  for (const malo of [[], [{ id: 'a', limiteDiario: 10 }, { id: 'b', limiteDiario: 5 }], [{ id: 'a', limiteDiario: 5 }, { id: 'a', limiteDiario: 9 }], [{ id: 'A!', limiteDiario: 5 }], 'x']) {
    const { politica, errores } = pol.validarPolitica({ escalones: malo });
    assert.ok(errores.length >= 1, JSON.stringify(malo));
    assert.deepEqual(politica.escalones.map((e) => e.limiteDiario), [5, 10, 25, 50]);
  }
  assert.ok(pol.validarPolitica({ escalonMaximo: 9 }).errores.length === 1);
  assert.ok(pol.validarPolitica({ criteriosPromocion: { atribucionMinima: 2 } }).errores.length === 1);
  assert.ok(pol.validarPolitica({ calidad: { porLote: { maxPorVendedor: 0 } } }).errores.length === 1);
  assert.ok(pol.validarPolitica({ promocionAutomatica: 'si' }).errores.length === 1);
});

test('falla cerrada: una política del ARCHIVO con errores bloquea la escritura real aunque los interruptores digan true', async () => {
  preparar([ali(1)]);
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ autoimportacion: true, autopublicacion: true, escalones: [{ id: 'x', limiteDiario: 50 }, { id: 'y', limiteDiario: 10 }] }));
  const plan = await lotes.ejecutarLote('real', { ahora: AHORA, clasificar, categorias: CATEGORIAS });
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
  assert.equal(plan.ejecutado, false);
  assert.ok(plan.bloqueos.includes('politica_con_errores'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'products.json'), 'utf8')).length, 0);
});

test('porDefecto del archivo sólo ENDURECE: relajar exigencias, confianza o antigüedad se ignora con error (bloquea)', () => {
  const { politica, errores } = pol.validarPolitica({ porDefecto: { exigirEnlaceAfiliado: false, exigirIdentificador: false, confianzaMinima: 'dudosa', maxDiasSincronizacion: 90 } });
  assert.equal(errores.length, 4);
  assert.equal(politica.porDefecto.exigirEnlaceAfiliado, true);
  assert.equal(politica.porDefecto.exigirIdentificador, true);
  assert.equal(politica.porDefecto.confianzaMinima, 'probable');
  assert.equal(politica.porDefecto.maxDiasSincronizacion, 14);
  const duro = pol.validarPolitica({ porDefecto: { confianzaMinima: 'segura', maxDiasSincronizacion: 7 } });
  assert.deepEqual(duro.errores, []);
  assert.equal(duro.politica.porDefecto.confianzaMinima, 'segura');
  assert.equal(duro.politica.porDefecto.maxDiasSincronizacion, 7);
});

test('atribución eBay: sólo con NUESTRA campaña (EBAY_CAMPAIGN_ID válida); un campid ajeno nunca se verifica', () => {
  const ajeno = { red: 'ebay', enlaceAfiliado: 'https://www.ebay.es/itm/123456789012?campid=9999999999&mkcid=1' };
  const sinCampid = { red: 'ebay', enlaceAfiliado: 'https://www.ebay.es/itm/123456789012' };
  delete process.env.EBAY_CAMPAIGN_ID;
  assert.equal(pol.atribucionVerificada(ajeno), false, 'sin campaña configurada, ni siquiera con campid');
  process.env.EBAY_CAMPAIGN_ID = 'no-valida';
  assert.equal(pol.atribucionVerificada(ajeno), false, 'campaña inválida → rechazado');
  process.env.EBAY_CAMPAIGN_ID = '5338000000';
  assert.equal(pol.atribucionVerificada(ajeno), false, 'campid de otra campaña → rechazado');
  assert.equal(pol.atribucionVerificada(sinCampid), true, 'la salida añade nuestra campaña');
  assert.equal(pol.atribucionVerificada({ red: 'ebay', enlaceAfiliado: 'https://www.ebay.es/itm/1?campid=5338000000' }), true);
  delete process.env.EBAY_CAMPAIGN_ID;
  assert.equal(pol.atribucionVerificada({ red: 'aliexpress', enlaceAfiliado: 'https://s.click.aliexpress.com/e/_x' }), true);
});

test('calidad: precio mínimo 5 €, marca premium y «original/oficial/genuino» en eBay → fuera del lote (revisión)', () => {
  const p = pol.politicaPorDefecto();
  const m = (c) => pol.motivosCalidad(p, { red: 'aliexpress', titulo: 'Correa', precio: 10, moneda: 'EUR', ...c });
  assert.deepEqual(m({ precio: 4.99 }), ['precio_bajo_minimo']);
  assert.deepEqual(m({ precio: 0.77 }), ['precio_bajo_minimo']);
  assert.deepEqual(m({ precio: 5 }), []);
  assert.deepEqual(m({ moneda: 'USD' }), ['precio_minimo_no_comparable_sin_eur']);
  assert.deepEqual(m({ red: 'ebay', titulo: 'Apple AirPods 4 nuevos', precio: 60 }), ['revision_marca_premium:apple']);
  assert.deepEqual(m({ red: 'ebay', titulo: 'Samsung Galaxy Watch8 44mm', precio: 80 }), ['revision_marca_premium:samsung']);
  assert.deepEqual(m({ red: 'ebay', titulo: 'Cargador ORIGINAL rápido 20W', precio: 15 }), ['revision_afirma_original']);
  assert.deepEqual(m({ red: 'ebay', titulo: 'Funda oficial genuina', precio: 15 }), ['revision_afirma_original']);
  assert.deepEqual(m({ titulo: 'Apple AirPods compatibles', precio: 15 }), [], 'AliExpress no está en las redes de riesgo por defecto');
  assert.deepEqual(m({ red: 'ebay', titulo: 'Samsonite maleta', precio: 50 }), [], 'palabra completa: «samsonite» no es «samsung»');
  const conf = pol.validarPolitica({ calidad: { marcasPremium: ['xiaomi'], redesMarcaPremiumRevision: ['ebay', 'aliexpress'] } }).politica;
  assert.deepEqual(pol.motivosCalidad(conf, { red: 'aliexpress', titulo: 'Xiaomi Redmi Buds', precio: 20, moneda: 'EUR' }), ['revision_marca_premium:xiaomi']);
  assert.equal(pol.reglaEfectiva(pol.validarPolitica({ porRed: { ebay: { precioMinimo: 15 } }, porDefecto: { precioMinimo: 1 } }).politica, { red: 'ebay', mercado: 'ES' }).precioMinimo, 15, 'gana el mayor; un ámbito no puede bajarlo');
});

test('lote: el precio mínimo y la marca premium excluyen candidatos con su motivo', async () => {
  preparar([ali(1, { price: 3.5, title: 'Correa reloj azul' }), ali(2, { title: 'Auriculares deportivos verdes' })]);
  const plan = await lotes.ejecutarLote('simulacion', ctx(encendida({ calidad: { ...pol.politicaPorDefecto().calidad, porLote: libre } })));
  assert.deepEqual(plan.seleccion.map((s) => s.titulo), ['Auriculares deportivos verdes']);
  assert.equal(plan.excluidos.precio_bajo_minimo, 1);
});

test('diversidad por lote: 1 por modelo o título casi idéntico, 1 por vendedor, 2 por subcategoría', async () => {
  preparar([
    ali(1, { title: 'Auriculares bluetooth deportivos TX500 rojo' }),
    ali(2, { title: 'Auriculares bluetooth deportivos TX500 azul' }), // mismo modelo
    ali(3, { title: 'Auriculares bluetooth deportivos para correr' }),
    ali(4, { title: 'Auriculares bluetooth deportivos para correr!' }), // título casi idéntico
    ali(5, { title: 'Cascos inalámbricos plegables', merchantId: 't1', merchantName: 'Tienda 1' }), // mismo vendedor que el 1
    ali(6, { title: 'Auriculares de botón con cable' }), // tercera de la subcategoría
    ali(7, { title: 'Altavoz portátil resistente al agua' }),
  ]);
  const plan = await lotes.ejecutarLote('simulacion', ctx(encendida()));
  assert.deepEqual(plan.seleccion.map((s) => s.titulo), ['Auriculares bluetooth deportivos TX500 rojo', 'Auriculares bluetooth deportivos para correr', 'Altavoz portátil resistente al agua']);
  assert.equal(plan.excluidos.lote_mismo_modelo_o_titulo, 2);
  assert.equal(plan.excluidos.lote_mismo_vendedor, 1);
  assert.equal(plan.excluidos.lote_maximo_por_subcategoria, 1);
  assert.ok(pol.titulosCasiIdenticos('Lámpara LED de mesa con pinza', 'Lampara led de mesa con pinza'));
  assert.ok(!pol.titulosCasiIdenticos('Lámpara LED de mesa', 'Auriculares bluetooth'));
  assert.deepEqual(pol.modelosDeTitulo('Sony WH-1000XM5 negro'), ['1000xm5']);
});

test('el límite efectivo es min(política, escalón): piloto 5 aunque la política diga 50; escalón 2 sólo si se permite', async () => {
  preparar(Array.from({ length: 12 }, (_, i) => ali(i + 1, { title: `Producto ${COLORES[i % 8]} serie ${'abcdefghijkl'[i]}x` , merchantId: `m${i}` })));
  const politica = encendida({ limiteDiario: 50, calidad: { ...pol.politicaPorDefecto().calidad, porLote: libre } });
  let plan = await lotes.ejecutarLote('simulacion', ctx(politica));
  assert.equal(plan.limiteEfectivo, 5);
  assert.equal(plan.escalon.id, 'piloto');
  assert.equal(plan.seleccion.length, 5);
  est.actualizarEstado((e) => { e.escalon.actual = 2; });
  plan = await lotes.ejecutarLote('simulacion', ctx(politica));
  assert.equal(plan.limiteEfectivo, 5, 'escalonMaximo 1: el estado no puede saltarse la política');
  plan = await lotes.ejecutarLote('simulacion', ctx({ ...politica, escalonMaximo: 2 }));
  assert.equal(plan.limiteEfectivo, 10);
  assert.equal(plan.seleccion.length, 10);
});

const lote = (clave, creadoEn, estado = 'aplicado') => ({ clave, origen: 'abastecimiento', estado, creadoEn, actualizadoEn: creadoEn, dia: creadoEn.slice(0, 10), candidatos: [], resultados: [], cambios: [], copias: [], auditoria: [] });
const registroOk = (l) => ({ lote: l, en: '2026-12-01T00:00:00Z', ok: true, creados: 5, duplicadosCreados: 0, atribucion: { verificadas: 5, total: 5 }, comprobaciones: [], revertido: false });

test('criterios de promoción: ventana, errores, duplicados, integridad, atribución, revertidos, estabilidad y parada', () => {
  const p = pol.politicaPorDefecto();
  const e = est.estadoInicial();
  const dias = ['01', '02', '03', '04', '05'];
  const ls = dias.map((d) => lote(`abast-202612${d}`, `2026-12-${d}T06:00:00Z`));
  e.integridad = ls.map((l) => registroOk(l.clave));
  let ev = esc.evaluarPromocion(p, e, ls, new Date('2026-12-09T00:00:00Z'));
  assert.ok(ev.criterios.every((c) => c.ok), JSON.stringify(ev.criterios));
  assert.equal(ev.criteriosCumplidos, true);
  assert.equal(ev.permitidoPorConfiguracion, false, 'escalonMaximo 1 → sólo propuesta');
  assert.equal(ev.promocionPosible, false);
  ev = esc.evaluarPromocion(p, e, ls, new Date('2026-12-05T00:00:00Z'));
  assert.equal(ev.criterios.find((c) => c.id === 'estabilidad').ok, false, 'menos de 7 días');
  ev = esc.evaluarPromocion(p, e, ls.slice(0, 4), new Date('2026-12-09T00:00:00Z'));
  assert.equal(ev.criterios.find((c) => c.id === 'lotes').ok, false);
  const conFallo = [...ls.slice(0, 4), lote('abast-20261205', '2026-12-05T06:00:00Z', 'revertido')];
  ev = esc.evaluarPromocion(p, e, conFallo, new Date('2026-12-09T00:00:00Z'));
  assert.equal(ev.criterios.find((c) => c.id === 'revertidos').ok, false);
  const e2 = structuredClone(e); e2.integridad[0].duplicadosCreados = 1; e2.integridad[1].atribucion = { verificadas: 4, total: 5 };
  ev = esc.evaluarPromocion(p, e2, ls, new Date('2026-12-09T00:00:00Z'));
  assert.equal(ev.criterios.find((c) => c.id === 'duplicados').ok, false);
  assert.equal(ev.criterios.find((c) => c.id === 'atribucion').ok, false);
  const e3 = structuredClone(e); e3.integridad = e3.integridad.slice(1);
  ev = esc.evaluarPromocion(p, e3, ls, new Date('2026-12-09T00:00:00Z'));
  assert.equal(ev.criterios.find((c) => c.id === 'integridad').ok, false, 'un lote sin verificación (p. ej. el V4) no cuenta como verificado');
  const e4 = structuredClone(e); e4.parada.activa = true;
  assert.equal(esc.evaluarPromocion(p, e4, ls, new Date('2026-12-09T00:00:00Z')).criterios.find((c) => c.id === 'parada').ok, false);
  const e5 = structuredClone(e); e5.historialParadas.push({ desde: '2026-12-06T00:00:00Z', hasta: '2026-12-07T00:00:00Z', motivos: [], reanudadaPor: 'x', nota: '' });
  assert.equal(esc.evaluarPromocion(p, e5, ls, new Date('2026-12-09T00:00:00Z')).criterios.find((c) => c.id === 'estabilidad').ok, false, 'una parada reciente reinicia la estabilidad');
});

test('promoverEscalon: propuesta sin permiso; sube UN escalón con permiso y criterios; nunca sin criterios', () => {
  preparar([]);
  const dias = ['01', '02', '03', '04', '05'];
  const ls = dias.map((d) => lote(`abast-202612${d}`, `2026-12-${d}T06:00:00Z`));
  fs.writeFileSync(path.join(dir, 'abastecimiento-lotes.json'), JSON.stringify(ls));
  est.actualizarEstado((e) => { e.integridad = ls.map((l) => registroOk(l.clave)); });
  const ahora = new Date('2026-12-09T00:00:00Z');
  let r = esc.promoverEscalon('tester', ahora, pol.politicaPorDefecto());
  assert.equal(r.ok, false);
  assert.match(r.mensaje, /PROPUESTA/);
  assert.equal(est.leerEstado().estado.escalon.actual, 1);
  r = esc.promoverEscalon('tester', ahora, { ...pol.politicaPorDefecto(), escalonMaximo: 4 });
  assert.equal(r.ok, true, r.mensaje);
  assert.equal(est.leerEstado().estado.escalon.actual, 2);
  r = esc.promoverEscalon('tester', ahora, { ...pol.politicaPorDefecto(), escalonMaximo: 4 });
  assert.equal(r.ok, false, 'tras subir, la ventana del nuevo escalón empieza vacía');
  assert.equal(est.leerEstado().estado.escalon.actual, 2);
});
