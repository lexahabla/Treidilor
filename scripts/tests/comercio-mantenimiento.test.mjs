// Mantenimiento diario: salud, cobertura, portada, historias, vigilancia, doble ejecución, interrupción y coordinación. Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData, mockFetch } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-mantenimiento-');
Object.assign(process.env, { CATALOG_DISCOVERY_ENABLED: 'true' });
delete process.env.CATALOG_AUTOIMPORT_ENABLED;
let llamadasDeRed = 0;
const restaurar = mockFetch(async () => { llamadasDeRed++; throw new Error('el mantenimiento no debe usar la red'); });
test.after(restaurar);
const lib = (r) => import(`../../src/lib/${r}`);
const Mt = await lib('comercio/mantenimiento.ts');
const Mo = await lib('comercio/motor.ts');
const R = await lib('comercio/reverificacion.ts');
const A = await lib('abastecimiento/actividad.ts');
const Rel = await lib('abastecimiento/relevo.ts');
const { nodoPorId, RAICES_APROBADAS } = await lib('taxonomia/arbol.ts');

const AHORA = new Date('2026-12-06T05:10:00Z');
const hace = (dias) => new Date(AHORA.getTime() - dias * 86_400_000).toISOString();
const AFIL = 'https://s.click.aliexpress.com/e/_oAbC123';
const raiz = (id) => ({ id, name: nodoPorId(id).nombre, slug: id, icon: '·', keywords: [], parentId: null });
const producto = (n, extra = {}) => ({ id: `p-${n}`, title: `Producto de prueba número ${n} con nombre distinto ${'abcdefghijklmnopqrstuvwxyz'[n % 26]}${n}`, price: 20 + n, image: `https://ae-pic-a1.aliexpress-media.com/kf/img${n}.jpg`, description: 'Descripción suficiente del producto de prueba, con más de cuarenta caracteres.', category_id: 'electronica-tecnologia', affiliateUrl: AFIL, link_status: 'active', network: 'aliexpress', sourceId: `AE-${1005000000000 + n}`, inStock: true, specs: { Marca: 'X' }, lastPriceSync: hace(1), ...extra });

function sembrar({ productos = [], categorias = RAICES_APROBADAS.map(raiz), historias = null, portada = null, politica = { modo: 'auto', portada: false } } = {}) {
  for (const f of fs.readdirSync(DATOS)) fs.rmSync(path.join(DATOS, f), { recursive: true, force: true });
  fs.writeFileSync(path.join(DATOS, 'products.json'), JSON.stringify(productos));
  fs.writeFileSync(path.join(DATOS, 'categories.json'), JSON.stringify(categorias));
  fs.writeFileSync(path.join(DATOS, 'abastecimiento-politica.json'), JSON.stringify({ presupuestoApiDiario: 100, comercio: politica }));
  if (historias) fs.writeFileSync(path.join(DATOS, 'home-stories.json'), JSON.stringify({ schemaVersion: 1, draft: { stories: historias, updatedAt: hace(30) } }));
  if (portada) fs.writeFileSync(path.join(DATOS, 'comercio-portada.json'), JSON.stringify(portada));
}
const tarea = (e, id) => e.tareas.find((t) => t.id === id);
const hallazgos = (e, tipo) => e.tareas.flatMap((t) => t.hallazgos).filter((h) => h.tipo === tipo);
const historia = (id, textos, link = { type: 'campaign', target: '/catalogo' }) => ({ id, name: id, status: 'publicada', screens: textos.map((t, i) => ({ id: `${id}-${i}`, image: 'https://ae-pic-a1.aliexpress-media.com/kf/s.jpg', title: id, duration: 7, text: t, buttonLabel: 'Ver', link })) });

test('catálogo sin subcategorías ni cobertura: lo detecta y lo clasifica sin tocar nada', async () => {
  sembrar({ productos: [producto(1), producto(2, { image: '', description: 'corta', specs: {} }), producto(3, { affiliateUrl: 'https://example.com/x' })] });
  const antes = fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8');
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  assert.equal(e.estado, 'completa');
  const s = tarea(e, 'salud_catalogo').datos;
  assert.equal(s.total, 3); assert.equal(s.sinImagen, 1); assert.equal(s.descripcionCorta, 1); assert.equal(s.sinEspecificaciones, 1); assert.equal(s.sinSubcategoria, 3); assert.equal(s.enlaceSinAfiliacion, 1);
  assert.equal(hallazgos(e, 'enlace_sin_afiliacion')[0].clase, 'humano');
  assert.equal(hallazgos(e, 'sin_imagen')[0].clase, 'investigar');
  assert.equal(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8'), antes, 'el catálogo no se modifica');
  assert.equal(hallazgos(e, 'raiz_con_cobertura_insuficiente').length, 7, 'ninguna de las siete raíces llega al mínimo');
  assert.equal(llamadasDeRed, 0, 'no sale a la red');
});

test('subcategorías: las vacías no se ven; las débiles quedan como candidatas; una vacía visible es incidencia', async () => {
  const sub = (id, padre) => ({ id, name: id, slug: id, icon: '·', keywords: [], parentId: padre });
  const categorias = [...RAICES_APROBADAS.map(raiz), sub('electronica-tecnologia--audio', 'electronica-tecnologia'), sub('electronica-tecnologia--relojes', 'electronica-tecnologia'), sub('electronica-tecnologia--vacia', 'electronica-tecnologia')];
  const productos = [1, 2, 3].map((n) => producto(n, { subcategory_id: 'electronica-tecnologia--audio' })).concat([producto(4, { subcategory_id: 'electronica-tecnologia--relojes' })]);
  sembrar({ productos, categorias });
  const c = tarea(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' }), 'cobertura');
  assert.equal(c.datos.conFichas, 2); assert.equal(c.datos.debiles, 1); assert.equal(c.datos.vacias, 1);
  assert.equal(c.datos.vacíasVisibles, 0, 'una subcategoría sin fichas no se muestra');
  assert.deepEqual(c.hallazgos.filter((h) => h.tipo === 'subcategoria_debil').map((h) => h.objeto), ['electronica-tecnologia--relojes']);
});

test('productos obsoletos y duplicados: precios caducados, sin verificar y agotados quedan contados; los duplicados van a una persona', async () => {
  const dup = { title: 'Auriculares inalámbricos bluetooth con estuche de carga negros', sourceId: 'AE-1005009999999' };
  sembrar({ productos: [producto(1, { lastPriceSync: hace(40) }), producto(2, { lastPriceSync: undefined }), producto(3, { inStock: false }), producto(4, dup), producto(5, { ...dup, id: 'p-5b' })] });
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  const s = tarea(e, 'salud_catalogo').datos;
  assert.equal(s.precioCaducado, 1); assert.equal(s.precioNuncaVerificado, 1, 'sin ninguna fecha de lectura'); assert.equal(s.agotados, 1);
  assert.ok(s.gruposDuplicados >= 1);
  assert.ok(hallazgos(e, 'posible_duplicado').every((h) => h.clase === 'humano'));
});

test('precios: las fichas de AliExpress se dan de alta en la vigilancia en lotes y con plazo de gracia; Amazon y eBay se informan', async () => {
  const ae = Array.from({ length: 30 }, (_, i) => producto(i + 1, { lastPriceSync: hace(30), ...(i % 2 ? { sourceId: String(1005000000000 + i + 1) } : {}) }));
  sembrar({ productos: [...ae, producto(100, { network: 'amazon', sourceId: 'B0ABCDEFGH', lastPriceSync: hace(30) }), producto(101, { network: 'ebay', sourceId: '123456789012', lastPriceSync: hace(30) })] });
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  const p = tarea(e, 'precios').datos;
  assert.equal(p.altasHoy, Mt.ALTAS_DIARIAS_VIGILANCIA);
  assert.equal(p.pendientesDeAlta, 30 - Mt.ALTAS_DIARIAS_VIGILANCIA);
  const v = Object.values(R.leerVigilados());
  assert.equal(v.length, 25); assert.ok(v.every((x) => x.red === 'aliexpress' && x.verificadoEn === null && x.inscritoEn));
  assert.deepEqual([hallazgos(e, 'precios_amazon_sin_fuente').length, hallazgos(e, 'precios_ebay_sin_fuente').length], [1, 1]);
  const otra = await Mt.ejecutarMantenimiento({ ahora: new Date(AHORA.getTime() + 86_400_000), actor: 'prueba' });
  assert.equal(tarea(otra, 'precios').datos.altasHoy, 5, 'al día siguiente entra el resto, sin repetir');
  assert.equal(Object.keys(R.leerVigilados()).length, 30);
});

test('precios: una ficha sin campo de red entra en vigilancia sólo si su enlace de afiliado es de AliExpress, sin darla por verificada ni repetirla', async () => {
  const sinRed = (n, extra) => { const p = producto(n, { sourceId: String(1005000000000 + n), affiliateUrl: AFIL, ...extra }); delete p.network; delete p.lastPriceSync; return p; };
  sembrar({ productos: [
    sinRed(1),
    sinRed(2, { affiliateUrl: 'https://www.amazon.es/dp/B0ABCDEFGH?tag=x-21', merchant: 'aliexpress' }),
    sinRed(3, { sourceId: 'B0ABCDEFGH' }),
    sinRed(4, { affiliateUrl: 'https://s.click.aliexpress.com.example.com/e/_x' }),
    producto(5, { network: 'awin', sourceId: '1005000000005', affiliateUrl: AFIL }),
  ] });
  const antes = fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8');
  await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  assert.deepEqual(Object.keys(R.leerVigilados()), ['p-1']);
  assert.equal(R.leerVigilados()['p-1'].verificadoEn, null);
  const p1 = JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8')).find((p) => p.id === 'p-1');
  assert.equal(p1.lastPriceSync, undefined);
  assert.equal(p1.price, JSON.parse(antes)[0].price);
  const otra = await Mt.ejecutarMantenimiento({ ahora: new Date(AHORA.getTime() + 86_400_000), actor: 'prueba' });
  assert.equal(tarea(otra, 'precios').datos.altasHoy, 0);
});

test('reverificación: un alta nueva que falla no se retira de inmediato; una variación enorme de precio no se aplica; una retirada masiva se aplaza', async () => {
  const ahora = AHORA;
  const productos = Array.from({ length: 12 }, (_, i) => producto(i + 1, { price: 50 }));
  sembrar({ productos });
  for (const p of productos) R.vigilar({ productId: p.id, red: 'aliexpress', sourceId: p.sourceId.slice(3), verificadoEn: null, inscritoEn: hace(0.5), precio: 50 });
  const politica = (await lib('abastecimiento/politica.ts')).cargarPolitica().politica;
  const detalle = (mapa) => async () => new Map(Object.entries(mapa));
  const ok = (precio) => ({ price: precio, currency: 'EUR', skuId: 'S1', hostAfiliado: 's.click.aliexpress.com' });
  // 12 fichas: la API no devuelve ninguna salvo una con precio absurdo → fallo de la fuente, no retirada
  let r = await R.reverificar({ ahora, politica, pausaMs: 0, detalleAliExpress: detalle({ [productos[0].sourceId.slice(3)]: ok(500) }) });
  assert.equal(r.retiradas, 0);
  assert.ok(r.errores.some((x) => /variacion_de_precio_sospechosa/.test(x)));
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8')).find((p) => p.id === 'p-1').price, 50, 'el precio dudoso no se aplica');
  // dos días después y sin respuesta de once: sería una retirada masiva
  const tarde = new Date(ahora.getTime() + 4 * 86_400_000);
  r = await R.reverificar({ ahora: tarde, politica, pausaMs: 0, detalleAliExpress: detalle({ [productos[0].sourceId.slice(3)]: ok(51) }) });
  assert.equal(r.retiradas, 0, 'no se retira en bloque');
  assert.ok(r.errores.some((x) => /retirada_masiva_aplazada/.test(x)));
  assert.ok(JSON.parse(fs.readFileSync(path.join(DATOS, 'products.json'), 'utf8')).every((p) => !p.retirado));
  // una sola ficha que desaparece: el primer día, confirmado preguntando sólo por ella, se oculta el precio; el segundo se retira (reversible)
  const solo = productos.slice(0, 2);
  sembrar({ productos: solo });
  for (const p of solo) R.vigilar({ productId: p.id, red: 'aliexpress', sourceId: p.sourceId.slice(3), verificadoEn: hace(5), precio: 50 });
  r = await R.reverificar({ ahora, politica, pausaMs: 0, detalleAliExpress: detalle({ [solo[0].sourceId.slice(3)]: ok(50) }) });
  assert.deepEqual([r.retiradas, r.ocultadas, r.confirmaciones], [0, 1, 1]);
  r = await R.reverificar({ ahora: new Date(ahora.getTime() + 86_400_000), politica, pausaMs: 0, detalleAliExpress: detalle({ [solo[0].sourceId.slice(3)]: ok(50) }) });
  assert.equal(r.retiradas, 1);
});

test('fuentes: Amazon desactivada a propósito no se informa como fuente sin datos; con el descubrimiento abierto, sí; las demás, siempre', async () => {
  const variables = ['AMAZON_CREATORS_DESCUBRIMIENTO', 'AMAZON_CREATORS_CATALOGO', 'AMAZON_CREATORS_APROBACION_ESCRITA'];
  const avisadas = async () => {
    sembrar();
    fs.writeFileSync(path.join(DATOS, 'comercio-fuentes.json'), JSON.stringify({ observaciones: { amazon: { estado: 'SIN_SERVICIO', incidencia: 'x', en: hace(1) }, awin: { estado: 'SIN_SERVICIO', incidencia: 'y', en: hace(1) } }, descubiertas: {} }));
    return hallazgos(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' }), 'fuente_sin_datos_utiles').map((h) => h.objeto).sort();
  };
  for (const k of variables) delete process.env[k];
  assert.deepEqual(await avisadas(), ['awin']);
  for (const k of variables) process.env[k] = 'true';
  try { assert.deepEqual(await avisadas(), ['amazon', 'awin']); } finally { for (const k of variables) delete process.env[k]; }
});

test('historias: las caducadas se regeneran o vuelven a borrador con copia; las vigentes y las rotas no se tocan', async () => {
  const productos = [1, 2, 3, 4].map((n) => producto(n, { originalPrice: 40 + n, price: 20 + n }));
  const caducada = historia('vieja', ['Cable por 0,99 € · precio del 11/11/2026']);
  const vigente = historia('reciente', [`Cable por 0,99 € · precio del ${AHORA.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })}`]);
  const sinFecha = historia('sinfecha', ['Una historia sin cifras fechadas']);
  const rota = historia('rota', ['Producto ya inexistente · precio del 11/11/2026'], { type: 'product', target: 'no-existe' });
  sembrar({ productos, historias: [caducada, vigente, sinFecha, rota] });
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  const h = tarea(e, 'historias');
  assert.equal(h.datos.caducadas, 1);
  assert.equal(h.datos.vueltasABorrador + h.datos.actualizadas, 1);
  const guardado = JSON.parse(fs.readFileSync(path.join(DATOS, 'home-stories.json'), 'utf8')).draft.stories;
  assert.notEqual(guardado.find((s) => s.id === 'vieja').status, 'publicada', 'la caducada ya no se publica tal cual');
  assert.equal(guardado.find((s) => s.id === 'reciente').status, 'publicada');
  assert.equal(guardado.find((s) => s.id === 'sinfecha').status, 'publicada');
  assert.equal(guardado.find((s) => s.id === 'rota').status, 'publicada', 'la rota ya la oculta la web: no se reescribe');
  assert.ok(hallazgos(e, 'historia_con_enlaces_rotos').some((x) => x.objeto === 'rota'));
  const hist = JSON.parse(fs.readFileSync(path.join(DATOS, 'comercio-historias-historial.json'), 'utf8'));
  assert.equal(hist.versiones[0].historias[0].id, 'vieja', 'se conserva la versión anterior');
  assert.ok(fs.existsSync(path.join(DATOS, 'home-stories.json.bak')));
  // segunda pasada: nada que hacer
  assert.equal(tarea(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba2' }), 'historias').datos.caducadas, 0);
  assert.equal(Mt.historiaCaducada(vigente, AHORA, 14), false);
  assert.equal(Mt.historiaCaducada(sinFecha, AHORA, 14), false);
});

test('portada: una versión del motor con productos retirados, agotados o sin reverificar se marca; sin publicación automática sólo se informa', async () => {
  const productos = [producto(1), producto(2, { retirado: { motivo: 'sin_existencias', en: hace(1) } }), producto(3, { inStock: false }), producto(4)];
  const firma = JSON.stringify(['navidad', 'x', [['motor-hero', []], ['motor-destacados', ['p-1', 'p-2', 'p-3', 'p-4', 'p-9']], ['motor-categorias', ['electronica-tecnologia']]]]);
  sembrar({ productos, portada: { ultimaVersion: 8, versionPrevia: 4, firma, publicadaEn: hace(1), mensaje: 'x' } });
  R.vigilar({ productId: 'p-1', red: 'aliexpress', sourceId: '1005000000001', verificadoEn: hace(0.2), precio: 21 });
  R.vigilar({ productId: 'p-4', red: 'aliexpress', sourceId: '1005000000004', verificadoEn: hace(10), precio: 24 });
  const p = tarea(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' }), 'portada');
  assert.equal(p.datos.productos, 5); assert.equal(p.datos.noElegibles, 4, 'retirado, agotado, sin reverificar e inexistente');
  assert.match(p.datos.accion, /publicación automática de portada no está activa/);
  assert.equal(p.hallazgos.find((h) => h.objeto === 'p-9').detalle, 'ya no existe');
});

test('doble ejecución del programador el mismo día: la segunda no repite; antes de la hora no corre', async () => {
  sembrar({ productos: [producto(1)] });
  assert.equal((await Mt.tickMantenimiento(new Date('2026-12-06T03:00:00Z'))).motivo, 'antes_de_hora');
  const a = await Mt.tickMantenimiento(AHORA);
  assert.equal(a.ejecutado, true, a.mensaje);
  const b = await Mt.tickMantenimiento(new Date(AHORA.getTime() + 3_600_000));
  assert.deepEqual([b.ejecutado, b.motivo], [false, 'ya_hecho']);
  assert.equal(Mt.leerEjecucionesMantenimiento().filter((e) => e.clave === 'mant-20261206').length, 1);
  const manana = await Mt.tickMantenimiento(new Date(AHORA.getTime() + 86_400_000));
  assert.equal(manana.ejecutado, true);
  assert.deepEqual(Mt.leerEjecucionesMantenimiento().map((e) => e.clave), ['mant-20261206', 'mant-20261207']);
});

test('interrupción: una ejecución abierta sin trabajo vivo se cierra como interrumpida y se reintenta, con tope diario', async () => {
  sembrar({ productos: [producto(1)] });
  fs.writeFileSync(path.join(DATOS, 'comercio-mantenimiento.json'), JSON.stringify({ ejecuciones: [{ clave: 'mant-20261206', empezada: hace(0.01), terminada: null, actor: 'programador', estado: 'en_curso', tareas: [], totales: { detectado: 0, correccion_segura: 0, investigar: 0, humano: 0 } }] }));
  assert.equal(Mt.recuperarMantenimiento(AHORA), 1);
  assert.equal(Mt.leerEjecucionesMantenimiento()[0].estado, 'interrumpida');
  const r = await Mt.tickMantenimiento(AHORA);
  assert.equal(r.ejecutado, true);
  assert.deepEqual(Mt.leerEjecucionesMantenimiento().map((e) => e.estado), ['interrumpida', 'completa']);
  const tres = Array.from({ length: 3 }, (_, i) => ({ clave: 'mant-20261208', empezada: hace(0.5 - i / 100), terminada: hace(0.4), actor: 'programador', estado: 'interrumpida', tareas: [], totales: { detectado: 0, correccion_segura: 0, investigar: 0, humano: 0 } }));
  fs.writeFileSync(path.join(DATOS, 'comercio-mantenimiento.json'), JSON.stringify({ ejecuciones: tres }));
  assert.equal((await Mt.tickMantenimiento(new Date('2026-12-08T06:00:00Z'))).motivo, 'demasiados_intentos');
});

test('coordinación: se aparta ante un despliegue o un ciclo vivo, el motor espera al mantenimiento y un fallo de una tarea no detiene el resto', async () => {
  sembrar({ productos: [producto(1)] });
  const motor = A.iniciarTrabajo('motor', 'com-20261206');
  assert.match((await Mt.ejecutarMantenimiento({ ahora: AHORA })).motivo, /ciclo_en_curso:motor/);
  assert.equal((await Mt.tickMantenimiento(AHORA)).motivo, 'ciclo_en_curso:motor');
  motor.terminar();
  const mant = A.iniciarTrabajo('mantenimiento', 'mant-20261206');
  assert.ok(Mo.condicionesMotor().motivos.includes('mantenimiento_en_curso'), 'el ciclo comercial espera, no se pisan');
  mant.terminar();
  assert.ok(!Mo.condicionesMotor().motivos.includes('mantenimiento_en_curso'));
  assert.ok(Rel.hayRelevo === undefined || typeof Rel.hayRelevo === 'function');
  fs.writeFileSync(path.join(DATOS, 'home-stories.json'), '{ no es json');
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  assert.equal(e.tareas.length, 10, 'todas las tareas se intentan');
  assert.equal(tarea(e, 'historias').estado, 'omitida');
  assert.equal(llamadasDeRed, 0, 'ningún consumo de proveedores');
});

test('el panel y la API leen el resultado: próxima ejecución, última y lo que necesita a una persona', async () => {
  sembrar({ productos: [producto(1, { affiliateUrl: 'https://example.com/x' })] });
  await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  const v = Mt.vistaMantenimiento(AHORA);
  assert.equal(v.ultima.clave, 'mant-20261206');
  assert.equal(v.hechoHoy, true);
  assert.equal(v.proxima, '2026-12-07T05:00:00.000Z');
  assert.ok(v.paraUnaPersona.some((h) => h.tipo === 'enlace_sin_afiliacion'));
  assert.equal(v.recientes[0].clave, 'mant-20261206');
});

test('enlaces: el de Amazon se evalúa con la etiqueta que se le añade al salir; uno sin afiliación posible va a una persona', async () => {
  sembrar({ productos: [producto(1, { network: 'amazon', sourceId: 'B0ABCDEFGH', affiliateUrl: 'https://www.amazon.es/dp/B0ABCDEFGH?language=es' }), producto(2, { network: 'temu', affiliateUrl: 'https://www.temu.com/x.html' })] });
  const e = await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' });
  const sin = hallazgos(e, 'enlace_sin_afiliacion').map((h) => h.objeto);
  assert.ok(sin.includes('p-2'), 'Temu no tiene afiliación');
  assert.ok(!sin.includes('p-1'), 'Amazon siempre sale con la etiqueta de afiliado que se le añade');
});

test('categorías: la raíz de electrónica de producción (id anterior) y las subcategorías «raíz--sub» cuentan en su raíz aprobada', async () => {
  const C = await lib('categoriasComerciales.ts');
  assert.equal(C.resolverRaizComercial('electronica-y-tecnologia'), 'electronica-tecnologia');
  assert.equal(C.resolverRaizComercial('electronica-y-tecnologia--audio-y-sonido'), 'electronica-tecnologia');
  assert.equal(C.resolverRaizComercial('hogar-cocina--iluminacion'), 'hogar-cocina');
  assert.equal(C.resolverRaizComercial('informatica'), 'electronica-tecnologia', 'las antiguas siguen igual');
  assert.equal(C.resolverRaizComercial('categoria-inventada'), null);
  assert.equal(C.resolverRaizAprobada('electronica-y-tecnologia'), null, 'la navegación de cabecera conserva su resolutor');
  const sub = (id, padre) => ({ id, name: id, slug: id, icon: '·', keywords: [], parentId: padre });
  const categorias = [...RAICES_APROBADAS.filter((r) => r !== 'electronica-tecnologia').map(raiz), { ...raiz('hogar-cocina'), id: 'electronica-y-tecnologia', slug: 'electronica-y-tecnologia', name: 'Electrónica y tecnología' }, sub('electronica-y-tecnologia--audio-y-sonido', 'electronica-y-tecnologia')];
  sembrar({ productos: [1, 2, 3].map((n) => producto(n, { category_id: 'electronica-y-tecnologia', subcategory_id: 'electronica-y-tecnologia--audio-y-sonido' })), categorias });
  assert.equal(C.conteosPorRaiz().get('electronica-tecnologia'), 3);
  assert.equal(C.slugRealDeRaiz('electronica-tecnologia', categorias), 'electronica-y-tecnologia');
  assert.equal(C.slugRealDeRaiz('hogar-cocina', categorias), 'hogar-cocina');
  const cobertura = tarea(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' }), 'cobertura');
  assert.equal(cobertura.datos.porRaiz['electronica-tecnologia'], 3);
});

test('historias: sólo se regeneran con fichas de precio reciente; si el resultado seguiría caducado, vuelve a borrador', async () => {
  const hoy = AHORA.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Madrid' });
  const viejaDescubre = historia('descubre', ['Antes: precio del 11/11/2026']);
  // sin fichas frescas: nada que contar → borrador
  sembrar({ productos: [1, 2, 3, 4, 5, 6].map((n) => producto(n, { lastPriceSync: hace(40) })), historias: [viejaDescubre] });
  let h = tarea(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' }), 'historias');
  assert.deepEqual([h.datos.actualizadas, h.datos.vueltasABorrador], [0, 1]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATOS, 'home-stories.json'), 'utf8')).draft.stories[0].status, 'borrador');
  // con fichas frescas: se regenera con datos de hoy
  sembrar({ productos: [1, 2, 3, 4, 5, 6].map((n) => producto(n, { lastPriceSync: hace(1) })), historias: [viejaDescubre] });
  h = tarea(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' }), 'historias');
  const guardada = JSON.parse(fs.readFileSync(path.join(DATOS, 'home-stories.json'), 'utf8')).draft.stories[0];
  if (h.datos.actualizadas) { assert.equal(guardada.status, 'publicada'); assert.ok(!Mt.historiaCaducada(guardada, AHORA, 14)); assert.ok(guardada.screens.some((x) => (x.text ?? '').includes(hoy))); }
  else assert.equal(guardada.status, 'borrador', 'sin material presentable no se publica');
});

test('historias: las regeneradas nunca citan una ficha de Amazon, aunque su lectura sea de hoy', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: AHORA }); // el catálogo público caduca precios con el reloj real
  // Son las más baratas a propósito: el generador elegiría la primera como «el más económico del catálogo».
  const amazon = [1, 2, 3, 4].map((n) => producto(n, { id: `amazon-b0prueba0${n}`, network: 'amazon', affiliateUrl: `https://www.amazon.es/dp/B0PRUEBA0${n}`, price: 1 + n / 100, lastPriceSync: hace(0) }));
  const otras = [5, 6, 7, 8, 9, 10].map((n) => producto(n, { lastPriceSync: hace(0) }));
  sembrar({ productos: [...amazon, ...otras], historias: [historia('descubre', ['Antes: precio del 11/11/2026'])] });
  const h = tarea(await Mt.ejecutarMantenimiento({ ahora: AHORA, actor: 'prueba' }), 'historias');
  assert.ok(h.datos.actualizadas >= 1, 'se regenera con las demás tiendas');
  const guardado = fs.readFileSync(path.join(DATOS, 'home-stories.json'), 'utf8');
  assert.ok(!/amazon-b0prueba/.test(guardado), 'ninguna pantalla enlaza una ficha de Amazon');
  assert.ok(!/1,0[1-4]/.test(guardado), 'ningún texto lleva su importe');
});
