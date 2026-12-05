// Abastecimiento · ronda 2: PROGRAMADOR diario apagado por defecto. Sin interruptor global no crea temporizadores;
// con política ausente o inválida NUNCA ejecuta; respeta la hora, una vez al día, la parada y «Construir catálogo».
// También: supervisión de productos incorporados (sólo lectura) y retroalimentación SÓLO con ventas verificadas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, conVerificacion } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-abast-programador-');
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
const PRODUCTS = path.join(dir, 'products.json');

const prog = await import('../../src/lib/abastecimiento/programador.ts');
const est = await import('../../src/lib/abastecimiento/estado.ts');
const sup = await import('../../src/lib/abastecimiento/supervision.ts');
const retro = await import('../../src/lib/abastecimiento/retroalimentacion.ts');
const vista = await import('../../src/lib/abastecimiento/vistaAutomatizacion.ts');

const H = (d, h) => new Date(`2026-12-0${d}T${String(h).padStart(2, '0')}:00:00Z`);
const CATEGORIAS = [
  { id: 'electronica-tecnologia', name: 'Electrónica y tecnología', slug: 'electronica-tecnologia', icon: '🎧', keywords: ['auriculares'], parentId: null },
  { id: 'hogar', name: 'Hogar', slug: 'hogar', icon: '🏠', keywords: ['lampara'], parentId: null },
  { id: 'hogar--luz', name: 'Luz', slug: 'luz', icon: '💡', keywords: ['lampara'], parentId: 'hogar' },
];
const ali = (n) => {
  const id = String(1005006000000000 + n);
  return {
    network: 'aliexpress', externalId: id, affiliateUrl: `https://s.click.aliexpress.com/e/_r${n}`, directUrl: `https://es.aliexpress.com/item/${id}.html`,
    title: `Auriculares serie ${'abcdefgh'[n]}z${n}`, price: 10 + n, currency: 'EUR', inStock: true, availability: 'in_stock',
    mainImage: `https://ae01.alicdn.com/kf/r${n}.jpg`, extraImages: [], merchantName: `Tienda ${n}`, merchantId: `t${n}`, category: 'Audio', syncedAt: '2026-11-29T00:00:00Z',
  };
};
function reset() {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  fs.writeFileSync(PRODUCTS, '[]');
  fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify(CATEGORIAS));
  fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify({ syncedAt: '2026-11-29T00:00:00Z', products: ([1, 2, 3].map(ali)).map((p) => conVerificacion(p, '2026-11-30T20:00:00Z')) }));
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
}
const ficheros = () => fs.readdirSync(dir).sort();
const politica = (over = {}) => fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), JSON.stringify({ autoimportacion: true, autopublicacion: true, calidad: { porLote: { maxPorSubcategoria: 99 } }, ...over }));

test('sin CATALOG_AUTOIMPORT_ENABLED: el programador no arranca y el tick no escribe nada', async () => {
  reset();
  prog.startAbastecimientoScheduler();
  assert.equal(prog.programadorIniciado(), false);
  politica();
  const antes = ficheros();
  const r = await prog.tickProgramador(H(1, 10));
  assert.equal(r.ejecutado, false);
  assert.match(r.mensaje, /interruptor_global_apagado/);
  assert.deepEqual(ficheros(), antes, 'ni lotes ni estado');
  const e = prog.estadoProgramador(H(1, 10));
  assert.equal(e.activo, false);
  assert.ok(e.motivos.includes('interruptor_global_apagado:CATALOG_AUTOIMPORT_ENABLED'));
});

test('con el interruptor global pero política AUSENTE o INVÁLIDA o apagada: nunca ejecuta', async () => {
  reset();
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  let r = await prog.tickProgramador(H(1, 10));
  assert.match(r.mensaje, /politica_inexistente/);
  for (const malo of ['{ roto', JSON.stringify({ autoimportacion: true, autopublicacion: true, escalonMaximo: 'todo' }), JSON.stringify({ autoimportacion: 'true', autopublicacion: true }), JSON.stringify({ autoimportacion: true })]) {
    fs.writeFileSync(path.join(dir, 'abastecimiento-politica.json'), malo);
    r = await prog.tickProgramador(H(1, 10));
    assert.equal(r.ejecutado, false, malo);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(PRODUCTS, 'utf8')), []);
  assert.ok(!fs.existsSync(path.join(dir, 'abastecimiento-lotes.json')));
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});

test('todo encendido: espera a la hora, ejecuta UNA vez al día, se arranca con temporizadores unref', async () => {
  reset();
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  politica();
  let r = await prog.tickProgramador(H(1, 5));
  assert.equal(r.ejecutado, false);
  assert.match(r.mensaje, /Antes de las 6:00 UTC/);
  r = await prog.tickProgramador(H(1, 7));
  assert.equal(r.resultado, 'aplicado', r.mensaje);
  assert.equal(JSON.parse(fs.readFileSync(PRODUCTS, 'utf8')).length, 3);
  r = await prog.tickProgramador(H(1, 9));
  assert.equal(r.ejecutado, false);
  assert.match(r.mensaje, /lote_del_dia_ya_existe/);
  assert.equal(prog.estadoProgramador(H(1, 9)).importadosHoy, 3);
  prog.startAbastecimientoScheduler();
  assert.equal(prog.programadorIniciado(), true);
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});

test('respeta «Construir catálogo» en marcha (otra instancia con latido reciente) y la parada', async () => {
  reset();
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  politica();
  fs.writeFileSync(path.join(dir, 'build-catalog-job.json'), JSON.stringify({ id: 'otro', owner: 'otra-instancia', status: 'running', heartbeatAt: new Date().toISOString(), startedAt: new Date().toISOString(), crossMerchantGroups: 10, processed: 1 }));
  let r = await prog.tickProgramador(H(2, 10));
  assert.match(r.mensaje, /otro_proceso_de_catalogo_en_marcha/);
  fs.rmSync(path.join(dir, 'build-catalog-job.json'));
  est.detener([{ codigo: 'manual', detalle: 'prueba' }]);
  r = await prog.tickProgramador(H(2, 10));
  assert.match(r.mensaje, /parada_automatica_activa/);
  assert.deepEqual(JSON.parse(fs.readFileSync(PRODUCTS, 'utf8')), []);
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});

test('supervisión: alertas de fichas incorporadas (precio caducado, sin stock, incompleta, retirada) sin tocar el catálogo', async () => {
  reset();
  process.env.CATALOG_AUTOIMPORT_ENABLED = 'true';
  politica();
  const r = await prog.tickProgramador(H(1, 10));
  assert.equal(r.resultado, 'aplicado');
  const [a, b, c] = r.integridad.creados;
  const lista = JSON.parse(fs.readFileSync(PRODUCTS, 'utf8'));
  lista.find((p) => p.id === b).image = '';
  fs.writeFileSync(PRODUCTS, JSON.stringify(lista.filter((p) => p.id !== c), null, 2));
  const cache = JSON.parse(fs.readFileSync(path.join(dir, 'affiliate-catalog.json'), 'utf8'));
  // El orden de creación no coincide con el índice del array del caché: marcar toda
  // la caché como sin stock para que al menos el producto `a` active oferta_no_disponible.
  for (const p of cache.products) { p.inStock = false; p.availability = 'out_of_stock'; }
  fs.writeFileSync(path.join(dir, 'affiliate-catalog.json'), JSON.stringify(cache));
  const antes = fs.readFileSync(PRODUCTS, 'utf8');
  const res = sup.supervisarIncorporados(new Date('2026-12-30T10:00:00Z'));
  assert.equal(fs.readFileSync(PRODUCTS, 'utf8'), antes, 'la supervisión nunca modifica ni borra');
  const tipos = (id) => res.alertas.filter((x) => x.productId === id).map((x) => x.tipo).sort();
  assert.equal(res.revisados, 3);
  assert.ok(tipos(a).includes('precio_caducado'));
  assert.ok(res.alertas.some((x) => x.tipo === 'oferta_no_disponible'));
  assert.ok(tipos(b).includes('ficha_incompleta'));
  assert.deepEqual(tipos(c), ['retirada_del_catalogo']);
  assert.equal(est.leerEstado().estado.supervision.alertas.length, res.alertas.length);
  delete process.env.CATALOG_AUTOIMPORT_ENABLED;
});

test('retroalimentación: SÓLO ventas verificadas (aprobadas/pagadas y atribuidas); sin ellas, pesos neutros', () => {
  const productos = [{ id: 'p1', category_id: 'hogar', subcategory_id: 'hogar--luz' }, { id: 'p2', category_id: 'sonido' }];
  assert.equal(retro.calcularPesos([], productos, CATEGORIAS).fuente, 'neutro');
  const noValen = [
    { tipo: 'venta', estado: 'pendiente', atribucion: 'ficha', productoId: 'p1' },
    { tipo: 'venta', estado: 'rechazada', atribucion: 'ficha', productoId: 'p1' },
    { tipo: 'venta', estado: 'aprobada', atribucion: 'sin_atribucion' },
    { tipo: 'devolucion', estado: 'aprobada', atribucion: 'ficha', productoId: 'p1' },
    { tipo: 'clic', estado: 'aprobada', atribucion: 'ficha', productoId: 'p1' },
  ];
  assert.equal(retro.calcularPesos(noValen, productos, CATEGORIAS).fuente, 'neutro', 'clics, pendientes, anuladas y sin atribuir no cuentan');
  const p = retro.calcularPesos([...noValen, { tipo: 'venta', estado: 'pagada', atribucion: 'ficha', productoId: 'p1', unidades: 2 }, { tipo: 'venta', estado: 'aprobada', atribucion: 'ficha', productoId: 'p2' }], productos, CATEGORIAS);
  assert.equal(p.fuente, 'ventas_verificadas');
  assert.deepEqual(p.pesos, { hogar: 2, sonido: 1.5 });
  const prioridad = retro.prioridadPorVentas(p, CATEGORIAS);
  assert.equal(prioridad({ clasificacion: { categoriaId: 'hogar--luz' } }), 2);
  assert.equal(prioridad({ clasificacion: { categoriaId: 'otra' } }), 1);
  reset();
  assert.equal(retro.pesosComerciales().fuente, 'neutro', 'sin ventas-afiliados.json');
});

test('vista del panel: todo APAGADO por defecto, autopublicación DESACTIVADA y motivos explícitos; no escribe', () => {
  reset();
  const antes = ficheros();
  const v = vista.vistaAutomatizacion(H(1, 10));
  assert.deepEqual(ficheros(), antes);
  assert.equal(v.programador.activo, false);
  assert.equal(v.autopublicacion, 'DESACTIVADA');
  assert.equal(v.parada.activa, false);
  assert.equal(v.promocion.escalonActual.id, 'piloto');
  assert.equal(v.limites.limiteEfectivo, 5);
  assert.equal(v.presupuestoApi.presupuesto, 0);
  assert.ok(v.programador.motivos.includes('politica_inexistente'));
  assert.deepEqual(v.lotes, []);
  assert.equal(v.supervision.en, null);
  politica({ escalones: 'mal' });
  const v2 = vista.vistaAutomatizacion(H(1, 10));
  assert.equal(v2.autopublicacion, 'DESACTIVADA', 'una política con errores no autopublica aunque diga true');
  assert.ok(v2.politica.errores.length > 0);
});
