// Ventas y comisiones VERIFICADAS (importación segura de informes): parser CSV/TSV, mapeos por plataforma, validación de fechas,
// monedas, estados, importes y duplicados, coherencia del origen, reimportación idempotente, cambios de estado y devoluciones,
// solapamientos de informes agregados, y API de administración (auth + CSRF + límites + archivo dañado). Datos SINTÉTICOS.
// Ninguna prueba llama a APIs de afiliación: la red está simulada y cualquier fetch hace fallar la prueba.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, adminCookie, mockFetch, writeCatalog } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-ventas-imp-');
const restaurarFetch = mockFetch(() => { throw new Error('Prohibido salir a la red en estas pruebas'); });
const I = await import('../../src/lib/ventasAfiliados/importCsv.ts');
const S = await import('../../src/lib/ventasAfiliados/store.ts');
const importar = await import('../../src/pages/api/admin/ventas-afiliados/importar.ts');
const leer = await import('../../src/pages/api/admin/ventas-afiliados/index.ts');
const adminC = await adminCookie();
const AHORA = '2026-11-30T10:00:00.000Z';
const archivo = path.join(dir, 'ventas-afiliados.json');
test.after(() => restaurarFetch());

const TDR = [
  'Event Date,Update Date,eBay Checkout Transaction ID,Item ID,Item Name,Status,Event Type,Quantity,Sales,Earnings,Currency',
  '2026-11-02,2026-11-03,T-100,111,Altavoz Zeta,Pending,Winning Bid (Revenue),1,"100,50","3,10",EUR',
  '2026-11-04,2026-11-05,T-200,222,"Cable ""USB-C"", 2 m",Approved,Winning Bid (Revenue),2,20.00,0.80,EUR',
  '2026-11-06,2026-11-07,T-300,333,Mochila,Reversed,Return,1,-30.00,-1.20,EUR',
].join('\n');

const AMAZON = [
  'Informe de ganancias del 01-11-2026 al 30-11-2026',
  'Categoría\tNombre\tASIN\tID de seguimiento\tFecha de envío\tPrecio (€)\tArtículos enviados\tDevoluciones\tIngresos (€)\tTarifas de publicidad (€)',
  'Electrónica\tAuriculares sintéticos\tB0SINTETIC\ttreidilor-21\t2026-11-03\t49,99\t2\t0\t99,98\t2,99',
  'Electrónica\tAuriculares sintéticos\tB0SINTETIC\ttreidilor-21\t2026-11-03\t49,99\t2\t0\t99,98\t2,99',
  'Hogar\tLámpara sintética\tB0LAMPARA1\ttreidilor-21\t2026-11-05\t25,00\t1\t1\t25,00\t0,75',
].join('\r\n');

const opc = (over = {}) => ({ plataforma: 'ebay', presetId: 'ebay-tdr', ...over });

test('parser CSV: comillas, comillas escapadas, separadores (, ; tab), CRLF y BOM', () => {
  assert.deepEqual(I.parsearCsv('﻿a;b\r\n"x;1";"di ""hola"""\r\n'), [['a', 'b'], ['x;1', 'di "hola"']]);
  assert.equal(I.detectarSeparador('a\tb\tc'), '\t');
  assert.equal(I.detectarSeparador('a,b;c;d'), ';');
  assert.deepEqual(I.parsearCsv('a,b\n\n1,2\n'), [['a', 'b'], ['1', '2']], 'ignora líneas vacías');
});

test('fechas: ISO, d/m/a, m/d/a; ambigua = error salvo elegir formato; imposibles rechazadas', () => {
  assert.deepEqual(I.parsearFecha('2026-11-03 14:22:00'), { ok: true, valor: '2026-11-03' });
  assert.deepEqual(I.parsearFecha('25/11/2026'), { ok: true, valor: '2026-11-25' });
  assert.deepEqual(I.parsearFecha('11/25/2026'), { ok: true, valor: '2026-11-25' });
  assert.equal(I.parsearFecha('03/11/2026').ok, false, 'ambigua');
  assert.deepEqual(I.parsearFecha('03/11/2026', 'dmy'), { ok: true, valor: '2026-11-03' });
  assert.deepEqual(I.parsearFecha('03/11/2026', 'mdy'), { ok: true, valor: '2026-03-11' });
  assert.equal(I.parsearFecha('2026-02-30').ok, false);
  assert.equal(I.parsearFecha('ayer').ok, false);
});

test('importes: miles y decimales europeos/anglosajones, signo, paréntesis, símbolos; ambiguo = error salvo elegir', () => {
  const v = (t, s) => { const r = I.parsearImporte(t, s); return r.ok ? r.valor : r.error; };
  assert.deepEqual(v('1.234,56 €'), { valor: 1234.56, moneda: 'EUR' });
  assert.deepEqual(v('$1,234.56'), { valor: 1234.56, moneda: 'USD' });
  assert.deepEqual(v('-3,10'), { valor: -3.1, moneda: undefined });
  assert.deepEqual(v('(5.00)'), { valor: -5, moneda: undefined });
  assert.deepEqual(v('12 EUR'), { valor: 12, moneda: 'EUR' });
  assert.match(v('1,234'), /ambiguo/);
  assert.deepEqual(v('1,234', ','), { valor: 1.23, moneda: undefined });
  assert.deepEqual(v('1,234', '.'), { valor: 1234, moneda: undefined });
  assert.match(v('abc'), /no numérico/);
  assert.match(v('€ 5 USD'), /contradictoria/);
});

test('estados y tipos de las redes → normalizados; desconocido no se inventa', () => {
  assert.equal(I.normalizarEstado('Approved'), 'aprobada');
  assert.equal(I.normalizarEstado('Pending'), 'pendiente');
  assert.equal(I.normalizarEstado('Reversed'), 'devuelta');
  assert.equal(I.normalizarEstado('Payment Completed'), 'pendiente');
  assert.equal(I.normalizarEstado('Completed Settlement'), 'pagada');
  assert.equal(I.normalizarEstado('Invalid'), 'rechazada');
  assert.equal(I.normalizarEstado('algo raro'), null);
  assert.equal(I.normalizarTipo('Winning Bid (Revenue)'), 'venta');
  assert.equal(I.normalizarTipo('Return'), 'devolucion');
  assert.equal(I.normalizarTipo('Bonus'), 'bonificacion');
  assert.equal(I.normalizarTipo('Adjustment'), 'ajuste');
});

test('eBay TDR: mapeo automático (columnas de la guía oficial), devolución negativa y estados', () => {
  const a = I.analizarInforme(TDR, opc(), AHORA);
  assert.equal(a.ok, true, a.errorGeneral);
  assert.equal(a.operaciones.length, 3);
  assert.equal(a.rechazadas.length, 0);
  assert.equal(a.mapeo.transaccionId, 'eBay Checkout Transaction ID');
  const [v1, v2, dev] = a.operaciones;
  assert.deepEqual([v1.estado, v1.tipo, v1.importeVenta, v1.comision, v1.fechaPedido], ['pendiente', 'venta', 100.5, 3.1, '2026-11-02']);
  assert.equal(v2.tituloInforme, 'Cable "USB-C", 2 m');
  assert.equal(v2.unidades, 2);
  assert.deepEqual([dev.tipo, dev.estado, dev.comision], ['devolucion', 'devuelta', -1.2]);
  assert.deepEqual([a.periodoDesde, a.periodoHasta], ['2026-11-02', '2026-11-07']);
  assert.equal(Object.keys(v1).some((k) => /buyer|email|nombre|direcc/i.test(k)), false, 'sin datos del comprador');
});

test('Amazon (ganancias, TSV con título previo): cabecera localizada, precio × unidades del informe, filas idénticas distinguidas, aviso de formato no verificado', () => {
  const a = I.analizarInforme(AMAZON, opc({ plataforma: 'amazon', presetId: 'amazon-ganancias' }), AHORA);
  assert.equal(a.ok, true, a.errorGeneral);
  assert.equal(a.filaCabecera, 1);
  assert.equal(a.operaciones.length, 3, 'las dos filas idénticas son dos líneas del informe');
  assert.equal(new Set(a.operaciones.map((o) => o.clave)).size, 3);
  assert.equal(a.sinIdTransaccion, 3);
  const [o] = a.operaciones;
  assert.deepEqual([o.productoIdPlataforma, o.fechaConfirmacion, o.importeVenta, o.comision, o.unidades, o.moneda, o.estado], ['B0SINTETIC', '2026-11-03', 99.98, 2.99, 2, 'EUR', 'aprobada']);
  assert.equal(a.operaciones[2].unidadesDevueltas, 1);
  assert.ok(a.avisos.some((x) => /no verificado/i.test(x)));
  assert.ok(a.avisos.some((x) => /sin id de pedido/i.test(x)));
});

test('validación por fila: fecha, moneda, importes y estados; las filas malas se rechazan con su línea y motivo', () => {
  const csv = [
    'id_transaccion,fecha_pedido,moneda,importe_venta,comision,estado',
    'G1,2026-11-01,EUR,10,1,pendiente',
    'G2,31/02/2026,EUR,10,1,pendiente',
    'G3,2026-11-02,XYZ,10,1,pendiente',
    'G4,2026-11-02,EUR,diez,1,pendiente',
    'G5,2026-11-02,USD,10 €,1,pendiente',
    'G6,2026-11-03,EUR,10,1,estado inventado',
    'Total,,,,,',
  ].join('\n');
  const a = I.analizarInforme(csv, opc({ plataforma: 'temu', presetId: 'generico' }), AHORA);
  assert.equal(a.ok, true, a.errorGeneral);
  assert.deepEqual(a.operaciones.map((o) => o.transaccionId), ['G1', 'G6']);
  assert.deepEqual(a.rechazadas.map((r) => r.fila), [3, 4, 5, 6]);
  assert.match(a.rechazadas[1].error, /moneda no admitida/);
  assert.match(a.rechazadas[3].error, /distinta de la columna/);
  assert.equal(a.operaciones[1].estado, 'desconocido');
  assert.ok(a.avisos.some((x) => /Estados no reconocidos/.test(x)));
  assert.ok(a.avisos.some((x) => /totales/.test(x)));
  assert.equal(a.operaciones[0].plataforma, 'temu');
});

test('duplicados dentro del archivo: una operación por transacción, gana la actualización más reciente', () => {
  const csv = ['Event Date,Update Date,eBay Checkout Transaction ID,Item ID,Status,Sales,Earnings',
    '2026-11-02,2026-11-09,T1,1,Approved,10,1', '2026-11-02,2026-11-03,T1,1,Pending,10,1'].join('\n');
  const a = I.analizarInforme(csv, opc(), AHORA);
  assert.equal(a.operaciones.length, 1);
  assert.equal(a.operaciones[0].estado, 'aprobada');
  assert.equal(a.duplicadasEnArchivo, 1);
});

test('origen del informe: un TDR de eBay no entra como Amazon; un formato de otra red se rechaza; faltan columnas → error claro', () => {
  const a = I.analizarInforme(TDR, opc({ plataforma: 'amazon', presetId: 'amazon-ganancias' }), AHORA);
  assert.equal(a.ok, false);
  assert.equal(a.codigoError, 'origen_incoherente');
  assert.equal(I.analizarInforme(TDR, opc({ plataforma: 'aliexpress', presetId: 'ebay-tdr' }), AHORA).codigoError, 'origen_incoherente');
  const sinFecha = I.analizarInforme('a,b\n1,2\n', opc({ plataforma: 'otra', presetId: 'generico' }), AHORA);
  assert.equal(sinFecha.codigoError, 'faltan_columnas');
  assert.equal(I.analizarInforme('', opc(), AHORA).codigoError, 'archivo_vacio');
  // Mapeo manual: el usuario elige las columnas.
  const manual = I.analizarInforme('Cuando,Dinero,Id\n2026-11-01,5,X\n', opc({ plataforma: 'otra', presetId: 'generico', mapeo: { fechaPedido: 'Cuando', comision: 'Dinero', transaccionId: 'Id' }, monedaPorDefecto: 'EUR' }), AHORA);
  assert.equal(manual.ok, true, manual.errorGeneral);
  assert.equal(manual.operaciones[0].comision, 5);
});

test('planificar + reimportar: el mismo informe no duplica; un informe nuevo con cambio de estado actualiza la misma operación', () => {
  const vacio = { version: 1, operaciones: [], importaciones: [] };
  const p1 = S.planificarImportacion(vacio, TDR, opc(), { nombreArchivo: 'tdr.csv', usuario: 'tester' }, new Date(AHORA));
  assert.deepEqual([p1.nuevas, p1.actualizadas, p1.sinCambios], [3, 0, 0]);
  const a1 = p1.almacenResultante;
  const p2 = S.planificarImportacion(a1, TDR, opc(), { nombreArchivo: 'tdr.csv', usuario: 'tester' }, new Date(AHORA));
  assert.equal(p2.yaImportado, true);
  assert.deepEqual([p2.nuevas, p2.actualizadas, p2.sinCambios], [0, 0, 3]);
  assert.equal(p2.almacenResultante.importaciones.length, 1, 'no se registra otra importación idéntica');
  const tdr2 = TDR.replace('2026-11-03,T-100,111,Altavoz Zeta,Pending', '2026-11-20,T-100,111,Altavoz Zeta,Approved');
  const p3 = S.planificarImportacion(a1, tdr2, opc(), { nombreArchivo: 'tdr-dic.csv', usuario: 'tester' }, new Date(AHORA));
  assert.deepEqual([p3.nuevas, p3.actualizadas, p3.sinCambios], [0, 1, 2]);
  assert.equal(p3.almacenResultante.operaciones.length, 3);
  const t100 = p3.almacenResultante.operaciones.find((o) => o.transaccionId === 'T-100');
  assert.equal(t100.estado, 'aprobada');
  assert.equal(t100.historial[0].estadoAnterior, 'pendiente');
});

test('solapamiento de informes agregados sin ids: se detecta (riesgo de doble recuento)', () => {
  const vacio = { version: 1, operaciones: [], importaciones: [] };
  const o = opc({ plataforma: 'amazon', presetId: 'amazon-ganancias' });
  const p1 = S.planificarImportacion(vacio, AMAZON, o, { nombreArchivo: 'nov.txt', usuario: 't' }, new Date(AHORA));
  const otro = AMAZON.replace('Lámpara sintética', 'Lámpara sintética B');
  const p2 = S.planificarImportacion(p1.almacenResultante, otro, o, { nombreArchivo: 'nov-bis.txt', usuario: 't' }, new Date(AHORA));
  assert.equal(p2.solapes.length, 1);
  assert.equal(p2.solapes[0].nombreArchivo, 'nov.txt');
});

/* ───────────────────────────── API ───────────────────────────── */

const B = 'http://localhost/api/admin/ventas-afiliados';
const post = (payload, { cookie = adminC, headers = {}, raw } = {}) => importar.POST({
  request: new Request(`${B}/importar`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ventas-Import': '1', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: raw ?? JSON.stringify(payload) }),
});
const get = (qs = '', cookie = adminC) => leer.GET({ request: new Request(`${B}${qs}`, { headers: cookie ? { Cookie: cookie } : {} }) });
const cuerpo = (over = {}) => ({ accion: 'previsualizar', plataforma: 'ebay', preset: 'ebay-tdr', nombreArchivo: 'tdr.csv', contenido: TDR, ...over });

test('API importar: exige admin, mismo origen, cabecera propia, JSON y tamaño; métodos no permitidos 405', async () => {
  assert.equal((await post(cuerpo(), { cookie: null })).status, 401);
  assert.equal((await post(cuerpo(), { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await post(cuerpo(), { headers: { 'X-Ventas-Import': '0' } })).status, 403);
  assert.equal((await post(cuerpo(), { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await post(null, { raw: '{no json' })).status, 400);
  assert.equal((await post(cuerpo({ accion: 'borrar' }))).status, 400);
  assert.equal((await post(cuerpo({ plataforma: 'shein' }))).status, 400);
  assert.equal((await post(cuerpo({ mapeo: { __proto__x: 'a' } }))).status, 400);
  assert.equal((await post(cuerpo({ contenido: 'x'.repeat(5 * 1024 * 1024 + 1) }))).status, 413);
  assert.equal((await importar.ALL({ request: new Request(`${B}/importar`, { method: 'PUT', headers: { Cookie: adminC } }) })).status, 405);
  assert.equal(fs.existsSync(archivo), false, 'nada se escribe');
});

test('API importar: previsualizar nunca escribe; importar guarda; reimportar no duplica; el mismo origen se valida', async () => {
  const pv = await (await post(cuerpo())).json();
  assert.equal(pv.success, true);
  assert.equal(pv.guardado, false);
  assert.equal(pv.informe.validas, 3);
  assert.equal(pv.informe.muestra.length, 3);
  assert.equal(fs.existsSync(archivo), false, 'la vista previa no escribe');

  const imp = await (await post(cuerpo({ accion: 'importar' }))).json();
  assert.equal(imp.guardado, true);
  const guardado = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  assert.equal(guardado.operaciones.length, 3);
  assert.equal(guardado.importaciones.length, 1);
  assert.equal(fs.readdirSync(dir).some((f) => f.endsWith('.tmp')), false, 'escritura atómica sin restos');

  const otra = await (await post(cuerpo({ accion: 'importar' }))).json();
  assert.equal(otra.guardado, false);
  assert.equal(otra.sinCambios, true);
  assert.equal(JSON.parse(fs.readFileSync(archivo, 'utf8')).operaciones.length, 3, 'reimportar no duplica');

  const mal = await post(cuerpo({ plataforma: 'amazon', preset: 'amazon-ganancias', accion: 'importar' }));
  assert.equal(mal.status, 400);
  assert.equal((await mal.json()).code, 'origen_incoherente');
});

test('API importar: formato SIN VERIFICAR (Amazon/AliExpress) exige confirmar el mapeo (409); la vista previa lo señala', async () => {
  const prev = await (await post({ accion: 'previsualizar', plataforma: 'amazon', preset: 'amazon-ganancias', nombreArchivo: 'a.txt', contenido: AMAZON })).json();
  assert.equal(prev.informe.presetVerificado, false);
  assert.ok(prev.informe.avisos.some((x) => /no verificado/.test(x)));
  const sin = await post({ accion: 'importar', plataforma: 'amazon', preset: 'amazon-ganancias', nombreArchivo: 'a.txt', contenido: AMAZON });
  assert.equal(sin.status, 409);
  assert.equal((await sin.json()).code, 'mapeo_sin_verificar');
  const ali = await post({ accion: 'importar', plataforma: 'aliexpress', preset: 'aliexpress-pedidos', nombreArchivo: 'b.csv', contenido: 'Order Id,Order Time,Estimated Commission,Currency\nA1,2026-11-02,1.00,EUR' });
  assert.equal((await ali.json()).code, 'mapeo_sin_verificar', 'AliExpress tampoco se importa sin confirmar');
  // eBay TDR (verificado) no lo exige.
  const tdr = await (await post({ accion: 'previsualizar', plataforma: 'ebay', preset: 'ebay-tdr', nombreArchivo: 't.csv', contenido: TDR })).json();
  assert.equal(tdr.informe.presetVerificado, true);
  const ui = fs.readFileSync(new URL('../../src/components/admin/AffiliateSalesPanel.astro', import.meta.url), 'utf8');
  assert.match(ui, /\(sin verificar\)/);
  assert.match(ui, /data-va-confirmar-mapeo/);
});

test('API importar: solapamiento sin confirmar → 409; confirmado → se guarda (y deja copia .bak)', async () => {
  const amazon = (contenido, extra = {}) => post({ accion: 'importar', plataforma: 'amazon', preset: 'amazon-ganancias', nombreArchivo: 'a.txt', contenido, confirmarMapeo: true, ...extra });
  assert.equal((await (await amazon(AMAZON)).json()).guardado, true);
  const otro = AMAZON.replace('Lámpara sintética', 'Lámpara sintética B');
  const r = await amazon(otro);
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'solapamiento');
  const ok = await (await amazon(otro, { confirmarSolapamiento: true })).json();
  assert.equal(ok.guardado, true);
  assert.equal(fs.existsSync(`${archivo}.bak`), true);
});

test('API lectura: sólo admin; vista con 10 filas como máximo, por plataforma y CSV exportable; vinculación a ficha por ASIN', async () => {
  writeCatalog(dir, [{ id: 'ficha-auriculares', title: 'Auriculares de la ficha', description: 'd', price: 10, image: '/x.png', category: 'Sonido', merchant: 'Amazon', affiliateUrl: 'https://www.amazon.es/dp/B0SINTETIC', network: 'amazon', asin: 'B0SINTETIC', pros: [], cons: [] }]);
  assert.equal((await get('')).status === 200, true);
  assert.equal((await get('', null)).status, 401);
  const d = await (await get('?desde=2026-11-01&hasta=2026-11-30&pt=10')).json();
  assert.equal(d.success, true);
  assert.equal(d.almacen, 'ok');
  const v = d.vista;
  assert.ok(v.operaciones.filas.length <= 10);
  assert.ok(v.plataformas.find((p) => p.plataforma === 'ebay').estadoDatos === 'con_datos');
  assert.equal(v.plataformas.find((p) => p.plataforma === 'temu').estadoDatos, 'sin_datos');
  const fila = v.productos.filas.find((f) => f.productoIdPlataforma === 'B0SINTETIC');
  assert.equal(fila.productoId, 'ficha-auriculares', 'ASIN presente en una sola ficha → vinculada');
  assert.equal(fila.titulo, 'Auriculares de la ficha');
  assert.ok(v.productos.filas.some((f) => f.atribucion !== 'ficha'), 'el resto: «Sin atribución a ficha»');
  const csv = await get('?formato=csv&tabla=operaciones');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /attachment/);
  const bytes = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM UTF-8 para Excel');
  const texto = bytes.toString('utf8').replace(/^﻿/, '');
  assert.ok(texto.startsWith('Plataforma;Tipo;'));
  assert.equal(texto.trim().split('\r\n').length - 1, JSON.parse(fs.readFileSync(archivo, 'utf8')).operaciones.length);
  assert.equal((await leer.ALL({ request: new Request(B, { method: 'POST', headers: { Cookie: adminC } }) })).status, 405);
});

test('archivo de ventas dañado: no se sobrescribe (423) y la lectura lo indica', async () => {
  fs.writeFileSync(archivo, '{"version":1,"operaciones":[');
  const r = await post(cuerpo({ accion: 'importar' }));
  assert.equal(r.status, 423);
  assert.equal(fs.readFileSync(archivo, 'utf8'), '{"version":1,"operaciones":[', 'intacto');
  const d = await (await get('')).json();
  assert.equal(d.almacen, 'danado');
  assert.equal(d.vista.resumen.length, 0, 'sin cifras inventadas');
});
