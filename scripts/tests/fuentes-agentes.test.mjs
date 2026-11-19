// Entrada de datos de los agentes 02, 09 y 11 (`automation/fuentes/`): lectura acotada de CSV/JSON aportados por una persona y adaptación a lo que cada agente ya valida.
// Pruebas de ida y vuelta con los datos sintéticos de los propios agentes: el resultado del agente con la entrada adaptada debe ser IGUAL que con la original.
// Todo sintético; sin red; sin escrituras; sin tocar el paquete del Director.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const E = await import('../../automation/fuentes/entrada.mjs');
const AF = await import('../../automation/fuentes/afiliacion.mjs');
const CO = await import('../../automation/fuentes/competencia.mjs');
const NI = await import('../../automation/fuentes/nichos.mjs');
const afiliacion = await import('../../automation/director/agentes/afiliacion/afiliacion.mjs');
const competencia = await import('../../automation/director/agentes/competencia/competencia.mjs');
const nichosAg = await import('../../automation/director/agentes/nichos/nichos.mjs');
const fxComp = await import('../../automation/director/agentes/competencia/fixtures.mjs');
const fxNich = await import('../../automation/director/agentes/nichos/fixtures.mjs');

const celda = (v) => { const t = v === undefined || v === null ? '' : String(v); return /[",;\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const csv = (cabecera, filas) => `${cabecera.join(',')}\n${filas.map((f) => cabecera.map((c) => celda(f[c])).join(',')).join('\n')}\n`;

test('CSV · BOM, «;» o «,», comillas con separadores y saltos, CRLF y filas vacías; errores claros con límites y cabeceras inválidas', () => {
  const t = E.leerCsv('﻿a;b;c\r\n1;"x;y";"línea\ncorrida"\r\n\r\n2;3;4\r\n');
  assert.deepEqual(t.cabecera, ['a', 'b', 'c']); assert.equal(t.filas.length, 2); assert.equal(t.filas[0].b, 'x;y'); assert.equal(t.filas[0].c, 'línea\ncorrida');
  assert.deepEqual(E.leerCsv('a,b\n"he said ""hi""",2').filas[0], { a: 'he said "hi"', b: '2' });
  const malos = [['a,b\n1,2\u0000'], ['a,a\n1,2'], ['a b,c\n1,2'], ['a,b\n1,2,3'], ['a,b\n"1,2'], [''], ['a\n' + 'x'.repeat(601)], [`a\n${Array.from({ length: 502 }, (_, i) => i).join('\n')}`], [`${Array.from({ length: 41 }, (_, i) => `c${i}`).join(',')}\n`]];
  for (const [m] of malos) assert.throws(() => E.leerCsv(m), E.ErrorEntrada, m.slice(0, 20));
  assert.throws(() => E.leerCsv('a\n' + 'x'.repeat(300 * 1024)), /supera/); assert.throws(() => E.leerCsv(12), E.ErrorEntrada);
  assert.throws(() => E.leerJson('{no'), /no es válido/); assert.throws(() => E.leerJson(JSON.stringify({ k: 'Bearer abcdefghijklmnop1234567890' })), /credencial/);
});

test('AFILIACIÓN (02) · el CSV de ida y vuelta del conjunto simulado da el MISMO resultado que el original; lo vacío es «no disponible» y nada se eleva', () => {
  const ds = afiliacion.cargarDatasetAfiliacion(); const nums = Object.keys(afiliacion.CAMPOS_NUMERICOS);
  const filas = ds.programas.map((p) => ({ id: p.id, nombre: p.nombre, tipo: p.tipo, categorias: p.categorias.join('|'), ...Object.fromEntries([...nums, 'mercadoEspana', 'integradoEnTreidilor'].flatMap((c) => [[c, p[c].valor], [`${c}_verificacion`, p[c].verificacion], [`${c}_fuente`, p[c].fuente], [`${c}_fecha`, p[c].fecha]])) }));
  const r = AF.datasetDesdeCsv(csv(AF.COLUMNAS_AFILIACION, filas), { capturadoEn: ds.capturadoEn.slice(0, 10) });
  assert.equal(r.ok, true, r.errores.join('; ')); assert.equal(r.dataset.programas.length, ds.programas.length); assert.equal(r.dataset.sintetico, false);
  const ahora = Date.parse('2026-11-14T12:00:00Z');
  const a = afiliacion.compararProgramas(ds, { ahora }); const b = afiliacion.compararProgramas(r.dataset, { ahora });
  assert.deepEqual(b.ranking.map((x) => x.id), a.ranking.map((x) => x.id)); assert.deepEqual(b.sinComision.map((x) => x.id ?? x), a.sinComision.map((x) => x.id ?? x));
  assert.match(AF.plantillaCsvAfiliacion(), /^id,nombre,tipo,categorias,comisionPct,comisionPct_verificacion/);
  const base = { id: 'prueba-red', nombre: 'Red de prueba', tipo: 'red', categorias: 'informatica' };
  const vacio = AF.datasetDesdeCsv(csv(['id', 'nombre', 'tipo', 'categorias'], [base]), { capturadoEn: '2026-11-19' }); assert.equal(vacio.ok, true); assert.deepEqual(vacio.dataset.programas[0].comisionPct, { valor: null, verificacion: 'no_disponible', fuente: null, fecha: null });
  const sinDecl = AF.datasetDesdeCsv(csv(['id', 'nombre', 'tipo', 'categorias', 'comisionPct'], [{ ...base, comisionPct: '7,5' }]), { capturadoEn: '2026-11-19' }); assert.equal(sinDecl.ok, true); assert.equal(sinDecl.dataset.programas[0].comisionPct.verificacion, 'estimado'); assert.equal(sinDecl.dataset.programas[0].comisionPct.valor, 7.5);
});

test('AFILIACIÓN (02) · rechaza columnas desconocidas o ausentes, valores fuera de rango, «verificado» sin fuente y fecha, fechas mal formadas, duplicados y credenciales', () => {
  const base = { id: 'prueba-red', nombre: 'Red', tipo: 'red', categorias: 'informatica' }; const cab = ['id', 'nombre', 'tipo', 'categorias', 'comisionPct', 'comisionPct_verificacion', 'comisionPct_fuente', 'comisionPct_fecha'];
  const ok = { capturadoEn: '2026-11-19' };
  assert.equal(AF.datasetDesdeCsv('id,nombre\nx,y', ok).ok, false); assert.match(AF.datasetDesdeCsv(csv([...cab, 'otra'], [base]), ok).errores.join(), /no reconocidas/);
  assert.equal(AF.datasetDesdeCsv(csv(cab, [{ ...base, comisionPct: '150', comisionPct_verificacion: 'estimado' }]), ok).ok, false, 'fuera de rango (lo dice el agente)');
  assert.equal(AF.datasetDesdeCsv(csv(cab, [{ ...base, comisionPct: '5', comisionPct_verificacion: 'verificado' }]), ok).ok, false, 'verificado sin fuente ni fecha');
  assert.equal(AF.datasetDesdeCsv(csv(cab, [{ ...base, comisionPct: '5', comisionPct_verificacion: 'verificado', comisionPct_fuente: 'doc', comisionPct_fecha: '19/11/2026' }]), ok).ok, false, 'fecha mal formada');
  assert.equal(AF.datasetDesdeCsv(csv(cab, [{ ...base, comisionPct: 'abc' }]), ok).ok, false); assert.equal(AF.datasetDesdeCsv(csv(cab, [{ ...base, comisionPct: '5', comisionPct_verificacion: 'seguro' }]), ok).ok, false);
  assert.equal(AF.datasetDesdeCsv(csv(cab, [base, base]), ok).ok, false, 'id duplicado'); assert.equal(AF.datasetDesdeCsv(csv(cab, [base]), { capturadoEn: 'ayer' }).ok, false);
  assert.equal(AF.datasetDesdeCsv(csv(cab, [{ ...base, nombre: 'Bearer abcdefghijklmnop1234567890' }]), ok).ok, false, 'credencial');
});

test('COMPETENCIA (09) · el CSV de ida y vuelta de los datos sintéticos da las MISMAS fuentes, observaciones y rechazos que el original', async () => {
  const motor = await competencia.cargarMotorCompetencia(); const ahora = fxComp.AHORA_MK; const completo = fxComp.construirDatosCompetencia();
  // El adaptador rechaza el ARCHIVO ENTERO si alguna celda parece una credencial (más estricto que el agente, que solo descarta esa observación): se compara sin esas observaciones.
  const { detectarSecreto } = await import('../../automation/director/ledger.mjs');
  const original = { ...completo, fuentes: completo.fuentes.map((fu) => ({ ...fu, observaciones: fu.observaciones.filter((o) => !detectarSecreto(String(o.texto ?? ''))) })) };
  assert.ok(completo.fuentes.flatMap((fu) => fu.observaciones).length > original.fuentes.flatMap((fu) => fu.observaciones).length, 'el escenario original sí traía una credencial');
  const filas = original.fuentes.flatMap((f) => (f.observaciones.length ? f.observaciones : [{}]).map((o) => ({ fuente_id: f.id, fuente_nombre: f.nombre, fuente_tipo: f.tipo, fuente_url: f.url, observadaEn: f.observadaEn, observadoPor: f.observadoPor, terminos_revisados: f.terminos?.revisados ? 'sí' : 'no', terminos_permiteCitar: f.terminos?.permiteCitar ? 'sí' : 'no',
    obs_id: o.id, clase: o.clase, tema: o.tema, clave: o.clave, categoria: o.categoria, texto: o.texto, metodo: o.metodo, verificadoPor: o.evidencia?.verificadoPor, verificadoEn: o.evidencia?.verificadoEn, precio_valor: o.precio?.valor, precio_moneda: o.precio?.moneda, precio_condicion: o.precio?.condicion, precio_productoEquivalente: o.precio?.productoEquivalente, precio_equivalenciaVerificada: o.precio?.equivalenciaVerificada ? 'sí' : '' })));
  const r = CO.datosDesdeCsv(csv(CO.COLUMNAS_COMPETENCIA, filas), { nuestraCobertura: original.nuestraCobertura }); assert.equal(r.error, undefined);
  const a = competencia.validarObservaciones({ motor, datos: original, ahora }); const b = competencia.validarObservaciones({ motor, datos: r.datos, ahora });
  const resumen = (x) => ({ fuentes: x.fuentes.map((f) => [f.id, f.utilizable]), obs: x.observaciones.map((o) => [o.id, o.clase]), rech: x.rechazos.map((z) => [z.id ?? z.ambito, z.motivo]) });
  assert.deepEqual(resumen(b), resumen(a)); assert.ok(a.rechazos.length > 0, 'el escenario incluye rechazos reales que también se conservan');
  assert.match(CO.plantillaCsvCompetencia(), /^fuente_id,fuente_nombre,fuente_tipo,fuente_url/);
});

test('COMPETENCIA (09) · estructura filas mal formadas sin inventar: precio no numérico se rechaza, sin comprobación humana el hecho se degrada, columnas inválidas y credenciales se rechazan', async () => {
  const motor = await competencia.cargarMotorCompetencia(); const ahora = fxComp.AHORA_MK;
  const base = { fuente_id: 'f1', fuente_nombre: 'Competidor X', fuente_tipo: 'competidor', fuente_url: 'https://competidor.example.com/p', observadaEn: '2026-11-10', observadoPor: 'propietario', terminos_revisados: 'sí', terminos_permiteCitar: 'sí' };
  const r = CO.datosDesdeCsv(csv(CO.COLUMNAS_COMPETENCIA, [{ ...base, obs_id: 'o1', clase: 'hecho_verificado', tema: 'cobertura', clave: 'guia-x', texto: 'Tiene una guía.' }, { ...base, obs_id: 'o2', clase: 'observacion', tema: 'precio', texto: 'Precio', precio_valor: 'caro', precio_moneda: 'EUR' }, { ...base, fuente_id: '', obs_id: 'o3' }]));
  assert.deepEqual(r.rechazos.map((x) => x.fila), [3, 4]); assert.equal(r.datos.fuentes[0].observaciones.length, 1);
  const v = competencia.validarObservaciones({ motor, datos: r.datos, ahora }); assert.equal(v.observaciones[0].clase, 'observacion', 'el hecho sin comprobación humana se degrada a observación');
  assert.match(CO.datosDesdeCsv('a,b\n1,2').error, /columnas no reconocidas/); assert.match(CO.datosDesdeCsv('fuente_id\nx').error, /faltan columnas/);
  assert.match(CO.datosDesdeCsv(csv(CO.COLUMNAS_COMPETENCIA, [{ ...base, obs_id: 'o1', clase: 'observacion', tema: 'practica', texto: 'Bearer abcdefghijklmnop1234567890' }])).error, /credencial/);
});

test('NICHOS (11) · el JSON de ida y vuelta de los nichos sintéticos se acepta y el agente da el MISMO análisis; lo desconocido o fuera de forma se rechaza', async () => {
  const motor = await nichosAg.cargarMotorNichos(); const original = fxNich.construirNichos();
  const r = NI.nichosDesdeJson(JSON.stringify({ nichos: original })); assert.equal(r.ok, true, r.errores.join('; ')); assert.equal(r.nichos.length, 3);
  const a = nichosAg.analizarOportunidades({ motor, nichos: original }); const b = nichosAg.analizarOportunidades({ motor, nichos: r.nichos });
  assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(a)));
  const mal = (cambio) => NI.nichosDesdeJson(JSON.stringify([{ ...original[0], ...cambio }])).ok;
  assert.equal(mal({ extra: 1 }), false); assert.equal(mal({ id: 'NO VALIDO' }), false); assert.equal(mal({ palabrasClave: new Array(11).fill('x') }), false); assert.equal(mal({ datosAportados: { demanda: [{ clase: 'seguro', valor: 1 }] } }), false);
  assert.equal(mal({ datosAportados: { costes: [{ concepto: 'Dominio', importeEur: -5, clase: 'estimacion' }] } }), false); assert.equal(mal({ datosAportados: { demanda: [{ clase: 'estimacion', valor: 1, fecha: 'ayer' }] } }), false); assert.equal(mal({ datosAportados: { otra: [] } }), false);
  assert.equal(NI.nichosDesdeJson('[]').ok, false); assert.equal(NI.nichosDesdeJson(JSON.stringify(new Array(13).fill(original[0]))).ok, false); assert.equal(NI.nichosDesdeJson(JSON.stringify([original[0], original[0]])).ok, false, 'id duplicado');
  assert.match(NI.nichosDesdeJson(JSON.stringify([{ ...original[0], nombre: 'Bearer abcdefghijklmnop1234567890' }])).errores.join(), /credencial/);
});

test('SEGURIDAD Y PAQUETE · los adaptadores no usan red, disco ni procesos; y NO forman parte del paquete del Director 1.1.0', () => {
  for (const f of ['entrada', 'afiliacion', 'competencia', 'nichos']) {
    const t = fs.readFileSync(path.join(RAIZ, 'automation', 'fuentes', `${f}.mjs`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(t, /node:(fs|http|https|net|child_process|dgram|dns|tls)|\bfetch\s*\(|XMLHttpRequest|process\.env|writeFile|appendFile/, `${f}.mjs`);
  }
  const lista = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'automation', 'empaquetar-director.mjs'), 'lista'], { encoding: 'utf8', cwd: RAIZ });
  assert.equal(lista.status, 0, lista.stderr); assert.doesNotMatch(lista.stdout, /automation\/fuentes|automation\\fuentes/, 'el paquete del Director no incluye la entrada de datos');
});
