// Abastecimiento · ronda 2: PARADA AUTOMÁTICA (cortacircuitos) y verificación de integridad posterior al lote.
// Estado persistente (falla cerrada si está dañado), detección de cada disparador (integridad, duplicados, atribución,
// precio, moneda, exceso de revisión, error del motor, presupuesto de API), reversión automática del lote corrupto,
// rechazo mientras está parada y reanudación EXPRESA. Datos AISLADOS, sin red ni IA.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, conVerificacion } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-abast-parada-');
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const PRODUCTS = path.join(dir, 'products.json');

const est = await import('../../src/lib/abastecimiento/estado.ts');
const integ = await import('../../src/lib/abastecimiento/integridad.ts');
const circ = await import('../../src/lib/abastecimiento/circuito.ts');
const lotes = await import('../../src/lib/abastecimiento/lotes.ts');
const pol = await import('../../src/lib/abastecimiento/politica.ts');
const reg = await import('../../src/lib/abastecimiento/registroLotes.ts');

const D = (d) => new Date(`2026-12-0${d}T08:00:00Z`);
const CATEGORIAS = [{ id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: ['auriculares'], parentId: null }];
const clasificar = () => ({ categoriaId: 'sonido', subcategoriaId: null, familiaId: null, confianza: 'probable', motivo: 'prueba' });
const PALABRAS = ['rojo', 'azul', 'verde', 'negro', 'blanco', 'gris', 'rosa', 'morado', 'ocre', 'cian'];
const ali = (n) => {
  const id = String(1005005000000000 + n);
  return {
    network: 'aliexpress', externalId: id, affiliateUrl: `https://s.click.aliexpress.com/e/_p${n}`, directUrl: `https://es.aliexpress.com/item/${id}.html`,
    title: `Auriculares ${PALABRAS[n % 10]} modelo ${'abcdefghijklmnop'[n]}q`, price: 10 + n, originalPrice: 15 + n, currency: 'EUR', inStock: true, availability: 'in_stock',
    mainImage: `https://ae01.alicdn.com/kf/p${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`, merchantId: `t${n}`, category: 'Audio',
    syncedAt: '2026-11-29T00:00:00Z', firstSeenAt: '2026-11-20T00:00:00Z',
  };
};
const ORIGINAL = { id: 'original-1', title: 'Ficha original de antes', description: 'x', price: 30, image: 'https://img.example/o.jpg', category: 'Sonido', merchant: 'M', network: 'amazon', affiliateUrl: 'https://www.amazon.es/dp/B000000001?tag=t-21', sourceId: 'B000000001', pros: [], cons: [] };
const POLITICA_ARCHIVO = { version: 1, autoimportacion: true, autopublicacion: true, calidad: { porLote: { maxPorModelo: 99, maxPorVendedor: 99, maxPorSubcategoria: 99 } } };

function reset({ politica = true } = {}) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    try { fs.chmodSync(p, 0o666); } catch { /* */ }
    fs.rmSync(p, { recursive: true, force: true });
  }
  fs.writeFileSync(PRODUCTS, JSON.stringify([ORIGINAL], null, 2));
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify(CATEGORIAS));
  fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: '2026-11-29T00:00:00Z', products: (Array.from({ length: 12 }, (_, i) => ali(i + 1))).map((p) => conVerificacion(p, '2026-12-01T08:30:00Z')) }));
  if (politica) fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify(POLITICA_ARCHIVO));
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
}
const productos = () => JSON.parse(fs.readFileSync(PRODUCTS, 'utf8'));
const ctx = (d, over = {}) => ({ ahora: D(d), clasificar, categorias: CATEGORIAS, actor: 'tester', ...over });

test('estado: inicial sin parada (escalón piloto); archivo DAÑADO → se trata como PARADO (falla cerrada)', () => {
  reset();
  let l = est.leerEstado();
  assert.equal(l.existe, false);
  assert.equal(l.estado.parada.activa, false);
  assert.equal(l.estado.escalon.actual, 1);
  fs.writeFileSync(path.join(dir, est.ARCHIVO_ESTADO), '{ roto');
  fs.writeFileSync(path.join(dir, `${est.ARCHIVO_ESTADO}.bak`), JSON.stringify(est.estadoInicial()));
  l = est.leerEstado();
  assert.equal(l.legible, false);
  assert.equal(l.estado.parada.activa, true, 'no se usa la .bak (podría ser anterior a una parada)');
  assert.equal(l.estado.parada.motivos[0].codigo, 'estado_ilegible');
  assert.ok(circ.condicionesCircuito(D(1)).motivos.includes('estado_ilegible'));
});

test('ejecutarLote real con PARADA activa: bloqueado y sin escrituras, aunque todo lo demás esté encendido', async () => {
  reset();
  est.detener([{ codigo: 'manual', detalle: 'prueba' }]);
  const antes = fs.readFileSync(PRODUCTS, 'utf8');
  const plan = await lotes.ejecutarLote('real', ctx(1, { politica: { ...pol.politicaPorDefecto(), autoimportacion: true, autopublicacion: true } }));
  assert.equal(plan.ejecutado, false);
  assert.ok(plan.bloqueos.includes('parada_automatica_activa'));
  assert.equal(fs.readFileSync(PRODUCTS, 'utf8'), antes);
});

const base = () => ({
  antes: [ORIGINAL],
  despues: [ORIGINAL, { ...ORIGINAL, id: 'nueva-1', title: 'Auriculares nuevos', network: 'aliexpress', sourceId: 'AE-1005005000000001', affiliateUrl: 'https://s.click.aliexpress.com/e/_p1', price: 11, currency: 'EUR' }],
  lote: { clave: 'abast-x', origen: 'abastecimiento', estado: 'aplicado', creadoEn: '', actualizadoEn: '', dia: '', candidatos: [], copias: [], auditoria: [],
    cambios: [{ productId: 'nueva-1', antes: null, despues: {} }], resultados: [{ clave: 'aliexpress:1005005000000001:ES', resultado: 'created', productId: 'nueva-1', motivos: [] }] },
  politica: pol.politicaPorDefecto(),
  seleccion: [{ clave: 'aliexpress:1005005000000001:ES', mercado: 'ES', precio: 11, moneda: 'EUR' }],
});
const falla = (e) => integ.verificarIntegridad(e).comprobaciones.filter((c) => !c.ok).map((c) => c.id);

test('integridad: correcta en el caso normal y detecta cada disparador', () => {
  const ok = integ.verificarIntegridad(base());
  assert.equal(ok.ok, true, JSON.stringify(ok.comprobaciones));
  assert.deepEqual(ok.atribucion, { verificadas: 1, total: 1 });

  let e = base(); e.despues = e.despues.filter((p) => p.id !== 'original-1');
  assert.ok(falla(e).includes('ids_nuevos_del_lote'), 'original desaparecida');
  e = base(); e.despues[0] = { ...ORIGINAL, price: 1 };
  assert.deepEqual(falla(e), ['originales_intactos']);
  e = base(); e.despues.push({ ...e.despues[1] });
  assert.ok(falla(e).includes('ids_unicos'));
  e = base(); e.despues[1] = { ...e.despues[1], sourceId: 'B000000001', network: 'amazon' };
  assert.ok(falla(e).includes('sin_duplicados'), 'identidad repetida con una ficha anterior');
  e = base(); e.despues[1] = { ...e.despues[1], affiliateUrl: 'https://es.aliexpress.com/item/1.html' };
  assert.deepEqual(falla(e), ['atribucion_afiliada']);
  e = base(); e.despues[1] = { ...e.despues[1], image: '' };
  assert.deepEqual(falla(e), ['fichas_validas']);
  e = base(); e.despues[1] = { ...e.despues[1], price: 30 };
  assert.deepEqual(falla(e), ['precios'], 'variación > 50 % frente a la caché');
  e = base(); e.despues[1] = { ...e.despues[1], currency: 'USD' };
  assert.deepEqual(falla(e), ['precios'], 'moneda distinta de EUR en ES');
  e = base(); e.lote.resultados.push(...Array.from({ length: 4 }, (_, i) => ({ clave: `r${i}`, resultado: 'review', motivos: [] })));
  const r = integ.verificarIntegridad(e);
  assert.deepEqual(falla(e), ['revision']);
  assert.equal(r.requiereReversion, false, 'el exceso de revisión para, pero no revierte');
  assert.equal(r.motivosParada[0].codigo, 'exceso_revision');
});

test('circuito: lote OK → integridad registrada; FALLO inyectado → reversión automática + PARADA; parado se niega; reanudar', async () => {
  reset();
  let r = await circ.ejecutarCircuito(ctx(1));
  assert.equal(r.resultado, 'aplicado', r.mensaje);
  assert.equal(r.integridad.creados.length, 5);
  const trasDia1 = productos().length;
  assert.equal(trasDia1, 6);
  assert.equal(est.leerEstado().estado.integridad.at(-1).ok, true);

  const inyectado = () => ({ id: 'fallo_inyectado', ok: false, detalle: 'prueba', grave: true });
  r = await circ.ejecutarCircuito(ctx(2, { comprobacionesExtra: [inyectado] }));
  assert.equal(r.resultado, 'revertido');
  assert.equal(r.reversion.revertidos.length, 5);
  assert.equal(r.reversion.originalesIntactos, true);
  assert.equal(productos().length, trasDia1, 'el lote corrupto se retiró entero');
  const e = est.leerEstado().estado;
  assert.equal(e.parada.activa, true);
  assert.equal(e.integridad.at(-1).revertido, true);
  assert.equal(reg.leerLote('abast-20261202').estado, 'revertido');

  r = await circ.ejecutarCircuito(ctx(3));
  assert.equal(r.resultado, 'bloqueado');
  assert.ok(r.condiciones.motivos.includes('parada_automatica_activa'));
  assert.equal(productos().length, trasDia1);

  assert.equal(est.reanudar('tester', 'revisado').ok, true);
  assert.equal(est.reanudar('tester').ok, false, 'no hay nada que reanudar');
  assert.equal(est.leerEstado().estado.historialParadas.length, 1);
  r = await circ.ejecutarCircuito(ctx(3));
  assert.equal(r.resultado, 'aplicado');
  const ids = productos().map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'sin ids duplicados');
});

test('circuito: error del motor (lote fallido, compensado) → PARADA «error_motor»', async (t) => {
  reset();
  fs.chmodSync(PRODUCTS, 0o444);
  const r = await circ.ejecutarCircuito(ctx(1));
  fs.chmodSync(PRODUCTS, 0o666);
  if (r.resultado === 'aplicado') { t.skip('el sistema de archivos permite escribir sobre un archivo de sólo lectura'); return; }
  assert.equal(r.resultado, 'parada');
  assert.equal(est.leerEstado().estado.parada.motivos[0].codigo, 'error_motor');
  assert.deepEqual(productos(), [ORIGINAL]);
});

test('presupuesto de API: el circuito usa 0 llamadas; superar el presupuesto registrado PARA la automatización', async () => {
  reset();
  assert.equal(circ.LLAMADAS_API_POR_CIRCUITO, 0);
  assert.ok(!circ.condicionesCircuito(D(1)).motivos.includes('presupuesto_api_agotado'), 'presupuesto 0 y consumo 0: no bloquea');
  const r = est.registrarConsumoApi('ebay', 3, { global: 2 }, D(1));
  assert.equal(r.dentro, false);
  const e = est.leerEstado().estado;
  assert.equal(e.parada.activa, true);
  assert.equal(e.parada.motivos[0].codigo, 'presupuesto_api');
  const c = circ.condicionesCircuito(D(1));
  assert.ok(c.motivos.includes('presupuesto_api_agotado'));
  assert.ok(c.motivos.includes('parada_automatica_activa'));
  assert.equal(est.consumoApiDelDia(e, '2026-12-02').llamadas, 0, 'el consumo se reinicia cada día');
});

test('cerrojo: dos circuitos simultáneos → sólo uno escribe (el otro «en_curso» o bloqueado)', async () => {
  reset();
  const [a, b] = await Promise.all([circ.ejecutarCircuito(ctx(1)), circ.ejecutarCircuito(ctx(1))]);
  const resultados = [a.resultado, b.resultado].sort();
  assert.equal(resultados.filter((x) => x === 'aplicado').length, 1, JSON.stringify(resultados));
  assert.equal(productos().length, 6, 'un solo lote de 5');
  assert.ok(!fs.existsSync(path.join(dir, circ.ARCHIVO_CERROJO)), 'el cerrojo se libera');
  fs.writeFileSync(path.join(dir, circ.ARCHIVO_CERROJO), '{}');
  const c = await circ.ejecutarCircuito(ctx(2));
  assert.equal(c.resultado, 'en_curso', 'un cerrojo de otro proceso impide ejecutar');
  fs.rmSync(path.join(dir, circ.ARCHIVO_CERROJO));
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});
