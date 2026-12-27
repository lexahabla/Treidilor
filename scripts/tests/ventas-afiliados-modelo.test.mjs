// Ventas y comisiones VERIFICADAS (modelo y cálculos): claves estables, cambios de estado sin duplicar, devoluciones, ajustes,
// comisiones negativas, monedas separadas (nunca sumadas como EUR), atribución inequívoca a fichas, estados de los datos
// (sin datos / cero confirmado / sin cobertura / desactualizado), filtros, orden, paginación, serie y rendimiento con 5 000 operaciones.
// Datos SINTÉTICOS sólo de prueba.
import test from 'node:test';
import assert from 'node:assert/strict';

const M = await import('../../src/lib/ventasAfiliados/modelo.ts');
const C = await import('../../src/lib/ventasAfiliados/consulta.ts');

const AHORA = '2026-11-30T10:00:00.000Z';
let n = 0;
const op = (over = {}) => {
  const base = {
    clave: '', plataforma: 'ebay', fuente: 'informe', origenInforme: 'ebay-tdr', importacionId: 'i0',
    transaccionId: `T${++n}`, productoIdPlataforma: 'ITEM1', tituloInforme: 'Altavoz sintético', atribucion: 'sin_atribucion',
    tipo: 'venta', estado: 'aprobada', fechaPedido: '2026-11-10', moneda: 'EUR', importeVenta: 100, unidades: 1, comision: 4,
    creadaEn: AHORA, actualizadaEn: AHORA, ...over,
  };
  for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k];
  base.clave = M.claveOperacion(base);
  return base;
};
const peticion = (filtros = {}, extra = {}) => ({
  filtros: { base: 'operacion', ...filtros },
  agrupacion: 'dia',
  productos: { pagina: 1, tam: 10, orden: 'comision', dir: 'desc' },
  operaciones: { pagina: 1, tam: 10, orden: 'fecha', dir: 'desc' },
  ...extra,
});
const almacen = (operaciones, importaciones = []) => ({ version: 1, operaciones, importaciones });

test('clave estable: misma transacción + línea + tipo = misma operación; tipos distintos (venta / devolución) no colisionan', () => {
  const a = op({ transaccionId: 'X-1', lineaId: 'L1' });
  const b = op({ transaccionId: 'x-1 ', lineaId: 'l1', estado: 'pagada', comision: 5 });
  assert.equal(a.clave, b.clave, 'mayúsculas y espacios no cambian la clave; el estado tampoco');
  const dev = op({ transaccionId: 'X-1', lineaId: 'L1', tipo: 'devolucion' });
  assert.notEqual(a.clave, dev.clave);
  const otraPlat = op({ transaccionId: 'X-1', lineaId: 'L1', plataforma: 'amazon' });
  assert.notEqual(a.clave, otraPlat.clave, 'la plataforma forma parte de la clave');
  const sinId1 = op({ transaccionId: undefined });
  const sinId2 = op({ transaccionId: undefined });
  assert.equal(M.claveOperacion(sinId1, 0), M.claveOperacion(sinId2, 0), 'sin id: misma fila = misma huella');
  assert.notEqual(M.claveOperacion(sinId1, 0), M.claveOperacion(sinId1, 1), 'la aparición dentro del informe distingue filas idénticas');
});

test('cambio de estado: ACTUALIZA la misma operación (con historial), no crea otra venta; reimportar igual = sin cambios', () => {
  const pend = op({ transaccionId: 'P1', estado: 'pendiente', fechaActualizacion: '2026-11-11' });
  const r1 = M.fusionarOperaciones([], [pend], 'imp1', AHORA);
  assert.equal(r1.nuevas, 1);
  const r2 = M.fusionarOperaciones(r1.operaciones, [pend], 'imp2', AHORA);
  assert.deepEqual([r2.nuevas, r2.actualizadas, r2.sinCambios], [0, 0, 1]);
  const aprob = op({ transaccionId: 'P1', estado: 'aprobada', fechaActualizacion: '2026-11-20' });
  const r3 = M.fusionarOperaciones(r2.operaciones, [aprob], 'imp3', '2026-11-21T00:00:00.000Z');
  assert.equal(r3.operaciones.length, 1, 'sigue habiendo UNA operación');
  assert.equal(r3.actualizadas, 1);
  assert.equal(r3.operaciones[0].estado, 'aprobada');
  assert.equal(r3.operaciones[0].historial.length, 1);
  assert.equal(r3.operaciones[0].historial[0].estadoAnterior, 'pendiente');
  assert.equal(r3.operaciones[0].creadaEn, AHORA, 'conserva la fecha de creación');
  // Un informe más antiguo no pisa la versión más reciente.
  const r4 = M.fusionarOperaciones(r3.operaciones, [pend], 'imp4', AHORA);
  assert.equal(r4.obsoletas, 1);
  assert.equal(r4.operaciones[0].estado, 'aprobada');
});

test('resumen: ventas brutas/netas, cancelaciones, devoluciones con importes negativos, ajustes, bonificaciones y estados de cobro', () => {
  const ops = [
    op({ transaccionId: 'A', importeVenta: 200, comision: 10, estado: 'pagada' }),
    op({ transaccionId: 'B', importeVenta: 50, comision: 2.5, estado: 'pendiente', unidades: 2 }),
    op({ transaccionId: 'C', importeVenta: 80, comision: 4, estado: 'cancelada' }),
    op({ transaccionId: 'A', tipo: 'devolucion', importeVenta: -40, comision: -2, estado: 'aprobada', unidades: undefined }),
    op({ transaccionId: 'AJ', tipo: 'ajuste', importeVenta: undefined, comision: -0.5, estado: 'aprobada', unidades: undefined }),
    op({ transaccionId: 'BO', tipo: 'bonificacion', importeVenta: undefined, comision: 3, estado: 'aprobada', unidades: undefined }),
  ];
  const [r] = C.resumirPorMoneda(ops);
  assert.equal(r.moneda, 'EUR');
  assert.equal(r.ventasBrutas, 330);
  assert.equal(r.ventasAnuladas, 80);
  assert.equal(r.devolucionesVentas, 40);
  assert.equal(r.ventasNetas, 210);
  assert.equal(r.comisionBruta, 16.5);
  assert.equal(r.comisionAnulada, 4);
  assert.equal(r.reversiones, -2);
  assert.equal(r.ajustes, -0.5);
  assert.equal(r.bonificaciones, 3);
  assert.equal(r.comisionNeta, 13, '16,5 − 4 − 2 − 0,5 + 3');
  assert.equal(r.pagada, 10);
  assert.equal(r.pendiente, 2.5);
  assert.equal(r.aprobada, 0.5, 'devolución −2, ajuste −0,5 y bonificación +3 aprobadas');
  assert.equal(r.cobrado, 10, 'sin líneas de pago, se usa lo pagado');
  assert.equal(r.pedidos, 3, 'A, B y C (la devolución no es otro pedido)');
  assert.equal(r.cancelaciones, 1);
  assert.equal(r.devoluciones, 1);
  assert.equal(r.unidades, 4);
  assert.equal(r.tasaEfectiva, Math.round((13 / 210) * 10000) / 100);
  // Líneas de pago (liquidaciones) mandan sobre «pagada» para lo cobrado.
  const [r2] = C.resumirPorMoneda([...ops, op({ transaccionId: 'PAY1', tipo: 'pago', comision: 9.5, importeVenta: undefined, estado: 'pagada' })]);
  assert.equal(r2.cobrado, 9.5);
  assert.equal(r2.cobradoDesdeLiquidaciones, true);
  assert.equal(r2.comisionNeta, 13, 'un pago no es comisión nueva');
});

test('monedas: nunca se suman como EUR; totales por moneda, EUR primero', () => {
  const r = C.resumirPorMoneda([op({ moneda: 'USD', importeVenta: 10, comision: 1 }), op({ importeVenta: 20, comision: 2 }), op({ moneda: 'GBP', importeVenta: 5, comision: 0.5 })]);
  assert.equal(r[0].moneda, 'EUR', 'EUR primero');
  assert.deepEqual(r.map((x) => x.moneda).sort(), ['EUR', 'GBP', 'USD']);
  assert.equal(r.find((x) => x.moneda === 'EUR').ventasBrutas, 20);
  assert.equal(r.find((x) => x.moneda === 'USD').ventasBrutas, 10);
  assert.equal(r.length, 3);
});

test('datos incompletos: sin id de pedido → pedidos «no disponible»; sin unidades → null; nunca se inventan', () => {
  const [r] = C.resumirPorMoneda([op({ transaccionId: undefined, unidades: undefined }), op({ transaccionId: undefined, unidades: undefined })]);
  assert.equal(r.pedidos, null);
  assert.equal(r.unidades, null);
  const [mix] = C.resumirPorMoneda([op({ transaccionId: undefined }), op({ transaccionId: 'Z' })]);
  assert.equal(mix.pedidos, 1);
  assert.equal(mix.pedidosParciales, true);
});

test('atribución: sólo con id inequívoco; un id presente en varias fichas → ambigua; sin id → «Sin atribución a ficha»', () => {
  const indice = {
    porIdPlataforma: new Map([['ebay:item1', new Set(['f1'])], ['ebay:item2', new Set(['f2', 'f3'])]]),
    fichas: new Map([['f1', { id: 'f1', titulo: 'Ficha 1', categoria: 'Audio' }], ['f2', { id: 'f2', titulo: 'F2', categoria: 'X' }], ['f9', { id: 'f9', titulo: 'F9', categoria: 'Y' }]]),
  };
  assert.equal(M.atribuirOperacion(op({ productoIdPlataforma: 'ITEM1' }), indice).productoId, 'f1');
  const amb = M.atribuirOperacion(op({ productoIdPlataforma: 'item2' }), indice);
  assert.equal(amb.atribucion, 'ambigua');
  assert.equal(amb.productoId, undefined);
  const sin = M.atribuirOperacion(op({ productoIdPlataforma: 'NADA' }), indice);
  assert.equal(sin.atribucion, 'sin_atribucion');
  assert.equal(M.atribuirOperacion(op({ productoIdPlataforma: 'NADA', idInterno: 'f9' }), indice).productoId, 'f9', 'el sub-id interno del enlace sí es inequívoco');
  assert.equal(M.atribuirOperacion(op({ productoIdPlataforma: 'ITEM1', plataforma: 'amazon' }), indice).atribucion, 'sin_atribucion', 'el id de otra plataforma no vale');
  // Las no atribuidas siguen en los totales y salen como fila propia.
  const v = C.consultarPanel(almacen([op({ productoIdPlataforma: 'ITEM1' }), op({ productoIdPlataforma: 'NADA', comision: 1 })]), peticion(), indice, new Date(AHORA));
  assert.equal(v.resumen[0].operaciones, 2);
  assert.ok(v.productos.filas.some((f) => f.atribucion === 'sin_atribucion' && f.productoId === null));
  assert.ok(v.productos.filas.some((f) => f.productoId === 'f1' && f.titulo === 'Ficha 1' && f.categoria === 'Audio'));
});

test('estado de los datos por plataforma: sin datos, cero confirmado, sin cobertura y desactualizado', () => {
  const imp = (over) => ({ id: 'x', plataforma: 'ebay', origenInforme: 'ebay-tdr', nombreArchivo: 'a.csv', huella: 'h', fecha: '2026-11-29T00:00:00.000Z', usuario: 't', filas: 1, nuevas: 1, actualizadas: 0, sinCambios: 0, obsoletas: 0, rechazadas: 0, duplicadasEnArchivo: 0, sinIdTransaccion: 0, periodoDesde: '2026-11-01', periodoHasta: '2026-11-30', ...over });
  const ahora = new Date(AHORA);
  const sinNada = C.resumirPorPlataforma([], [], { desde: '2026-11-05', hasta: '2026-11-06' }, ahora);
  assert.ok(sinNada.every((p) => p.estadoDatos === 'sin_datos'));
  assert.deepEqual(sinNada.map((p) => p.plataforma), ['amazon', 'aliexpress', 'ebay', 'temu']);
  const cero = C.resumirPorPlataforma([], [imp()], { desde: '2026-11-05', hasta: '2026-11-06' }, ahora).find((p) => p.plataforma === 'ebay');
  assert.equal(cero.estadoDatos, 'cero_confirmado');
  const fuera = C.resumirPorPlataforma([], [imp()], { desde: '2026-10-01', hasta: '2026-10-31' }, ahora).find((p) => p.plataforma === 'ebay');
  assert.equal(fuera.estadoDatos, 'sin_cobertura');
  const viejo = C.resumirPorPlataforma([op()], [imp({ fecha: '2026-11-01T00:00:00.000Z' })], {}, ahora).find((p) => p.plataforma === 'ebay');
  assert.equal(viejo.estadoDatos, 'con_datos');
  assert.equal(viejo.desactualizado, true);
});

test('filtros: fecha según base (pedido / confirmación / pago), plataforma, estado, producto, categoría y atribución', () => {
  const ops = [
    op({ transaccionId: 'a', fechaPedido: '2026-11-01', fechaPago: '2026-12-20', plataforma: 'amazon', tituloInforme: 'Cámara Ñandú' }),
    op({ transaccionId: 'b', fechaPedido: '2026-11-15', estado: 'pendiente', categoriaInforme: 'Audio' }),
    op({ transaccionId: 'c', fechaPedido: undefined, fechaConfirmacion: '2026-11-20' }),
  ];
  const f = (filtros) => C.filtrarPorFechas(C.filtrarSinFechas(ops, { base: 'operacion', ...filtros }), { base: 'operacion', ...filtros });
  assert.equal(f({ desde: '2026-11-10', hasta: '2026-11-30' }).incluidas.length, 2, 'operación = pedido o, si no hay, confirmación');
  const pago = C.filtrarPorFechas(ops, { base: 'pago', desde: '2026-12-01', hasta: '2026-12-31' });
  assert.equal(pago.incluidas.length, 1);
  assert.equal(pago.sinFecha, 2, 'las que no tienen fecha de pago se cuentan aparte');
  assert.equal(f({ plataforma: 'amazon' }).incluidas.length, 1);
  assert.equal(f({ estado: 'pendiente' }).incluidas.length, 1);
  assert.equal(f({ producto: 'camara nandu' }).incluidas.length, 1, 'búsqueda sin acentos');
  assert.equal(f({ categoria: 'audio' }).incluidas.length, 1);
  assert.equal(f({ atribucion: 'ficha' }).incluidas.length, 0);
});

test('periodo anterior, variación, semana ISO y serie temporal por día/semana/mes/año', () => {
  assert.deepEqual(C.periodoAnterior('2026-11-01', '2026-11-30'), { desde: '2026-10-02', hasta: '2026-10-31' });
  assert.equal(C.variacionPct(120, 100), 20);
  assert.equal(C.variacionPct(5, 0), null);
  assert.equal(C.semanaISO('2026-01-01'), '2026-W01');
  assert.equal(C.semanaISO('2027-01-01'), '2026-W53');
  const ops = [op({ fechaPedido: '2026-11-02' }), op({ fechaPedido: '2026-11-03' }), op({ fechaPedido: '2026-12-01', moneda: 'USD' })];
  assert.equal(C.serieTemporal(ops, 'operacion', 'dia', 'EUR').puntos.length, 2);
  assert.equal(C.serieTemporal(ops, 'operacion', 'mes', 'EUR').puntos.length, 1, 'el USD no entra en la serie EUR');
  assert.equal(C.serieTemporal(ops, 'operacion', 'anio', 'EUR').puntos[0].ventasNetas, 200);
  const v = C.consultarPanel(almacen([op({ fechaPedido: '2026-11-10' }), op({ fechaPedido: '2026-10-10', comision: 2 })]), peticion({ desde: '2026-11-01', hasta: '2026-11-30' }), null, new Date(AHORA));
  assert.equal(v.anterior.resumen[0].comisionNeta, 2, 'comparación con el periodo anterior de la misma duración');
});

test('orden y paginación: 10 filas iniciales, tamaños válidos, páginas fuera de rango acotadas, vacíos al final', () => {
  const filas = Array.from({ length: 23 }, (_, i) => ({ v: i % 5 === 0 ? null : i }));
  const p = C.paginar(C.ordenarPor(filas, 'v', 'desc'), 1, 10);
  assert.equal(p.filas.length, 10);
  assert.equal(p.paginas, 3);
  assert.equal(p.filas[0].v, 22);
  assert.equal(C.paginar(filas, 99, 10).pagina, 3);
  assert.equal(C.paginar(filas, 1, 7).tam, 10, 'tamaño no permitido → 10');
  assert.equal(C.ordenarPor(filas, 'v', 'asc').at(-1).v, null);
  const q = C.peticionDesdeParams(new URLSearchParams('desde=2026-11-01&hasta=nope&plataforma=evil&pt=25&po=__proto__&estado=pagada'));
  assert.equal(q.filtros.desde, '2026-11-01');
  assert.equal(q.filtros.hasta, undefined);
  assert.equal(q.filtros.plataforma, '');
  assert.equal(q.filtros.estado, 'pagada');
  const v = C.consultarPanel(almacen([op()]), q, null);
  assert.equal(v.productos.orden, 'comision', 'campo de orden no permitido → por defecto');
  assert.equal(v.productos.tam, 25);
});

test('rendimiento: 5 000 operaciones sintéticas → consulta completa rápida y sólo 10 filas por tabla', () => {
  const plats = ['amazon', 'aliexpress', 'ebay', 'temu'];
  const estados = ['pendiente', 'aprobada', 'pagada', 'cancelada'];
  const ops = Array.from({ length: 5000 }, (_, i) => op({
    transaccionId: `S${i}`, plataforma: plats[i % 4], estado: estados[i % 4], productoIdPlataforma: `P${i % 400}`,
    fechaPedido: `2026-${String(1 + (i % 11)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
    importeVenta: 10 + (i % 90), comision: Math.round((0.5 + (i % 30) / 10) * 100) / 100, moneda: i % 50 === 0 ? 'USD' : 'EUR',
  }));
  // Se exige el límite a la MEJOR de tres medidas: una pausa del equipo (otras pruebas en paralelo) no es lentitud del código; una regresión
  // real afecta a las tres.
  const mejorDeTres = (f) => { let ms = Infinity, r; for (let i = 0; i < 3; i++) { const t = performance.now(); r = f(); ms = Math.min(ms, performance.now() - t); } return { ms, r }; };
  const { ms, r: v } = mejorDeTres(() => C.consultarPanel(almacen(ops), peticion({}, { agrupacion: 'semana' }), null, new Date(AHORA)));
  assert.ok(ms < 1500, `consulta en ${Math.round(ms)} ms`);
  assert.equal(v.operacionesFiltradas, 5000);
  assert.equal(v.operaciones.filas.length, 10);
  assert.equal(v.operaciones.total, 5000);
  assert.equal(v.productos.filas.length, 10);
  assert.ok(v.productos.total >= 400);
  assert.deepEqual(v.resumen.map((r) => r.moneda), ['EUR', 'USD']);
  const totalOps = v.resumen.reduce((s, r) => s + r.operaciones, 0);
  assert.equal(totalOps, 5000);
  // Fusión de 5 000 con reimportación completa: idempotente y rápida.
  const { ms: msFusion, r } = mejorDeTres(() => M.fusionarOperaciones(ops, ops, 'imp', AHORA));
  assert.equal(r.sinCambios, 5000);
  assert.ok(msFusion < 1500, `fusión en ${Math.round(msFusion)} ms`);
});

test('exportación CSV: separador «;», decimales con coma, BOM y sin fórmulas inyectables', () => {
  const csv = C.exportarCsv([{ campo: 'a', titulo: 'Producto' }, { campo: 'b', titulo: 'Comisión' }], [{ a: '=HYPERLINK("x")', b: 1.5 }, { a: 'Texto; con "comillas"', b: -2 }]);
  assert.ok(csv.startsWith('﻿Producto;Comisión\r\n'));
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /;1,5\r\n/);
  assert.match(csv, /"Texto; con ""comillas"""/);
  assert.match(csv, /;-2\r\n/, 'los números negativos no se alteran');
});

test('periodo inicial compartido con el calendario de tráfico (dia, mes, anio, dias)', () => {
  const hoy = new Date('2026-11-30T12:00:00Z');
  assert.deepEqual(C.rangoDesdeParamsTrafico(new URLSearchParams('mes=2026-02'), hoy), { desde: '2026-02-01', hasta: '2026-02-28' });
  assert.deepEqual(C.rangoDesdeParamsTrafico(new URLSearchParams('dia=2026-11-03'), hoy), { desde: '2026-11-03', hasta: '2026-11-03' });
  assert.deepEqual(C.rangoDesdeParamsTrafico(new URLSearchParams('anio=2025'), hoy), { desde: '2025-01-01', hasta: '2025-12-31' });
  assert.deepEqual(C.rangoDesdeParamsTrafico(new URLSearchParams('dias=7'), hoy), { desde: '2026-11-24', hasta: '2026-11-30' });
  assert.deepEqual(C.rangoDesdeParamsTrafico(new URLSearchParams(''), hoy), { desde: '2026-11-01', hasta: '2026-11-30' });
});

test('nunca se calcula una venta con precio de catálogo × clics: el módulo no lee analítica ni precios del catálogo', async () => {
  const fs = await import('node:fs');
  for (const f of ['modelo.ts', 'consulta.ts', 'importCsv.ts', 'render.ts', 'store.ts']) {
    const src = fs.readFileSync(new URL(`../../src/lib/ventasAfiliados/${f}`, import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // sólo código, sin comentarios
    assert.doesNotMatch(src, /from '\.\.\/analytics|getAnalyticsEvents|salesLedger|commissionEstimate/, `${f} no mezcla tráfico ni estimaciones`);
    assert.doesNotMatch(src, /\bp\.price\b|\.price \*/, `${f} no usa el precio del catálogo`);
  }
});

test('eBay «Reversed» + línea negativa de la misma transacción: la comisión y la venta sólo se restan UNA vez', () => {
  // Venta T-R1 actualizada a «Reversed» (comisión 4 anulada) + línea de devolución −4 de la misma transacción/artículo.
  const venta = op({ transaccionId: 'T-R1', estado: 'devuelta', importeVenta: 100, comision: 4 });
  const dev = op({ transaccionId: 'T-R1', tipo: 'devolucion', estado: 'devuelta', importeVenta: -100, comision: -4, fechaActualizacion: '2026-11-12' });
  const [r] = C.resumirPorMoneda([venta, dev]);
  assert.equal(r.comisionBruta, 4);
  assert.equal(r.comisionAnulada, 4);
  assert.equal(r.reversiones, 0, 'la reversión ya está contada como comisión anulada');
  assert.equal(r.comisionNeta, 0, 'antes del arreglo daba −4 (doble resta)');
  assert.equal(r.ventasNetas, 0, 'antes del arreglo daba −100');
  assert.equal(r.devoluciones, 2, 'el recuento de líneas no cambia');
  // Reversión aprobada sin estado anulado en la venta: resta una sola vez (venta aprobada 4 − 4).
  const [r2] = C.resumirPorMoneda([op({ transaccionId: 'T-R2', comision: 4 }), op({ transaccionId: 'T-R2', tipo: 'devolucion', estado: 'aprobada', importeVenta: -100, comision: -4 })]);
  assert.deepEqual([r2.comisionNeta, r2.ventasNetas, r2.aprobada], [0, 0, 0]);
  // Venta «Reversed» + devolución también aprobada: el estado «aprobada» no queda en negativo.
  const [r3] = C.resumirPorMoneda([op({ transaccionId: 'T-R3', estado: 'devuelta', comision: 4 }), op({ transaccionId: 'T-R3', tipo: 'devolucion', estado: 'aprobada', importeVenta: -100, comision: -4 })]);
  assert.deepEqual([r3.comisionNeta, r3.aprobada], [0, 0]);
  // Sólo «Reversed» (sin línea negativa): resta una vez.
  const [r4] = C.resumirPorMoneda([op({ transaccionId: 'T-R4', estado: 'devuelta', comision: 4 })]);
  assert.equal(r4.comisionNeta, 0);
  // Sólo la línea negativa en un informe que no trae la venta original: cuenta íntegra (no hay nada que absorber).
  const [r5] = C.resumirPorMoneda([op({ transaccionId: 'T-R5', tipo: 'devolucion', estado: 'devuelta', importeVenta: -100, comision: -4 })]);
  assert.deepEqual([r5.reversiones, r5.comisionNeta], [-4, -4]);
});

test('reversión: sólo se absorbe hasta lo anulado; otra transacción, otro artículo u otra moneda no se casan', () => {
  // Reversión mayor que lo anulado (p. ej. ajuste extra): sólo el exceso cuenta como reversión.
  const [r] = C.resumirPorMoneda([op({ transaccionId: 'T-X', estado: 'devuelta', comision: 4 }), op({ transaccionId: 'T-X', tipo: 'devolucion', estado: 'devuelta', importeVenta: -100, comision: -5 })]);
  assert.deepEqual([r.reversiones, r.comisionNeta], [-1, -1]);
  // Dos líneas negativas: la primera (más antigua) se absorbe y la segunda cuenta.
  const [r2] = C.resumirPorMoneda([
    op({ transaccionId: 'T-Y', estado: 'devuelta', comision: 4 }),
    op({ transaccionId: 'T-Y', tipo: 'devolucion', estado: 'devuelta', comision: -4, importeVenta: -100, fechaActualizacion: '2026-11-11' }),
    op({ transaccionId: 'T-Y', tipo: 'ajuste', estado: 'aprobada', comision: -0.5, importeVenta: undefined }),
  ]);
  assert.deepEqual([r2.reversiones, r2.ajustes, r2.comisionNeta], [0, -0.5, -0.5]);
  // Otro artículo de la misma transacción (pedido con varias líneas): no se absorbe.
  const [r3] = C.resumirPorMoneda([op({ transaccionId: 'T-Z', productoIdPlataforma: 'A', estado: 'devuelta', comision: 4 }), op({ transaccionId: 'T-Z', productoIdPlataforma: 'B', tipo: 'devolucion', estado: 'devuelta', importeVenta: -50, comision: -2 })]);
  assert.equal(r3.comisionNeta, -2);
  // Otra moneda: no se casa.
  const res = C.resumirPorMoneda([op({ transaccionId: 'T-M', estado: 'devuelta', comision: 4 }), op({ transaccionId: 'T-M', moneda: 'GBP', tipo: 'devolucion', estado: 'devuelta', importeVenta: -80, comision: -3 })]);
  assert.equal(res.find((x) => x.moneda === 'GBP').comisionNeta, -3);
  // Sin id de transacción (informe agregado): nada que casar.
  const [r4] = C.resumirPorMoneda([op({ transaccionId: undefined, estado: 'devuelta', comision: 4 }), op({ transaccionId: undefined, tipo: 'devolucion', estado: 'devuelta', importeVenta: -100, comision: -4 })]);
  assert.equal(r4.comisionNeta, -4);
});

test('reversión en otro periodo: el panel casa venta y reversión antes de filtrar por fechas (no resta dos veces en ningún periodo)', () => {
  const venta = op({ transaccionId: 'T-P', estado: 'devuelta', comision: 4, fechaPedido: '2026-10-20' });
  const dev = op({ transaccionId: 'T-P', tipo: 'devolucion', estado: 'devuelta', importeVenta: -100, comision: -4, fechaPedido: '2026-11-05' });
  const almacen = { version: 1, operaciones: [venta, dev], importaciones: [] };
  const v = C.consultarPanel(almacen, peticion({ desde: '2026-11-01', hasta: '2026-11-30' }), null, new Date(AHORA));
  assert.equal(v.resumen[0].comisionNeta, 0, 'noviembre: la línea negativa ya está anulada en la venta de octubre');
  const v2 = C.consultarPanel(almacen, peticion({ desde: '2026-10-01', hasta: '2026-10-31' }), null, new Date(AHORA));
  assert.equal(v2.resumen[0].comisionNeta, 0, 'octubre: venta anulada');
  // Las operaciones guardadas no se modifican.
  assert.deepEqual([venta.comision, dev.comision], [4, -4]);
});
