// D02 · validación de PROCEDENCIA de las entradas reales de los agentes 02, 09 y 11 sobre los adaptadores existentes: distingue real de sintético, exige fuente y fecha,
// no inventa nada y no rellena lo que falta. Todo con datos de prueba construidos aquí; sin red, sin disco de producción, sin llamadas de pago.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const P = await import('../../automation/fuentes/procedencia.mjs');
const AF = await import('../../automation/fuentes/afiliacion.mjs');
const CO = await import('../../automation/fuentes/competencia.mjs');
const NI = await import('../../automation/fuentes/nichos.mjs');
const HOY = '2026-11-19';
const celda = (v) => { const t = v === undefined || v === null ? '' : String(v); return /[",;\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const csv = (cabecera, filas) => `${cabecera.join(',')}\n${filas.map((f) => cabecera.map((c) => celda(f[c])).join(',')).join('\n')}\n`;

test('AGENTE 02 · el CSV aportado con fuente y fecha por cada cifra es «real» y apto; sin fuente, con fecha futura o ausente queda «incompleto» y lo dice campo a campo', () => {
  const fila = (extra = {}) => ({ id: 'red-uno', nombre: 'Red Uno', tipo: 'red', categorias: 'hogar|tecnologia', comisionPct: '7', comisionPct_verificacion: 'verificado', comisionPct_fuente: 'Condiciones públicas de la red (apartado comisiones)', comisionPct_fecha: '2026-11-10', ...extra });
  const ok = AF.datasetDesdeCsv(csv(AF.COLUMNAS_AFILIACION, [fila()]), { capturadoEn: '2026-11-12' }); assert.equal(ok.ok, true, ok.errores.join(';'));
  const r = P.procedenciaAfiliacion(ok.dataset, { hoy: HOY }); assert.equal(r.origen, 'real'); assert.equal(r.apta, true); assert.equal(r.resumen.verificados, 1); assert.equal(r.resumen.con_fuente_y_fecha, 1); assert.deepEqual(r.faltantes, []);
  const sinFuente = AF.datasetDesdeCsv(csv(AF.COLUMNAS_AFILIACION, [fila({ comisionPct_fuente: '' })]), { capturadoEn: '2026-11-12' });
  if (sinFuente.ok) { const x = P.procedenciaAfiliacion(sinFuente.dataset, { hoy: HOY }); assert.equal(x.origen, 'incompleto'); assert.equal(x.apta, false); assert.ok(x.faltantes.some((f) => f.campo === 'comisionPct' && f.motivo === 'verificado_sin_fuente')); } else assert.ok(sinFuente.errores.length, 'el adaptador ya lo rechaza');
  const futura = AF.datasetDesdeCsv(csv(AF.COLUMNAS_AFILIACION, [fila({ comisionPct_fecha: '2027-01-01' })]), { capturadoEn: '2026-11-12' });
  if (futura.ok) assert.ok(P.procedenciaAfiliacion(futura.dataset, { hoy: HOY }).faltantes.some((f) => f.motivo === 'fecha_futura'));
  const vieja = AF.datasetDesdeCsv(csv(AF.COLUMNAS_AFILIACION, [fila({ comisionPct_fecha: '2026-01-02' })]), { capturadoEn: '2026-11-12' }); assert.equal(vieja.ok, true);
  const v = P.procedenciaAfiliacion(vieja.dataset, { hoy: HOY }); assert.equal(v.resumen.caducados, 1, 'lo verificado hace más de 180 días se declara caducado'); assert.match(v.avisos[0], /caducado/);
  assert.ok(P.procedenciaAfiliacion({ ...ok.dataset, capturadoEn: '2027-02-01' }, { hoy: HOY }).faltantes.some((f) => f.campo === 'capturadoEn' && f.motivo === 'fecha_futura'));
});

test('AGENTE 02 · los datos sintéticos NUNCA se aceptan como reales (marca del conjunto, identificadores o fuentes de ejemplo) y un conjunto vacío no es apto', () => {
  const sim = JSON.parse(fs.readFileSync(path.join(RAIZ, 'automation', 'director', 'agentes', 'afiliacion', 'programas.simulado.json'), 'utf8')); const r = P.procedenciaAfiliacion(sim, { hoy: HOY });
  assert.equal(r.origen, 'sintetico'); assert.equal(r.apta, false);
  const camuflado = P.procedenciaAfiliacion({ esquema: 'afiliacion-programas/1', sintetico: false, capturadoEn: '2026-11-10', programas: [{ id: 'programa-demo', nombre: 'Demo', comisionPct: { valor: 5, verificacion: 'verificado', fuente: 'https://example.com/condiciones', fecha: '2026-11-01' } }] }, { hoy: HOY });
  assert.equal(camuflado.origen, 'sintetico', 'marcado como real pero con identificadores/fuentes de ejemplo'); assert.equal(camuflado.apta, false);
  assert.equal(P.procedenciaAfiliacion({ programas: [] }, { hoy: HOY }).apta, false); assert.equal(P.procedenciaAfiliacion(null, { hoy: HOY }).origen, 'incompleto');
});

test('AGENTE 09 · exige URL http(s), fecha de observación, responsable, términos revisados y comprobación humana fechada para un hecho; sin eso queda incompleto sin inventar nada', () => {
  const fila = (extra = {}) => ({ fuente_id: 'f1', fuente_nombre: 'Blog experto', fuente_tipo: 'blog', fuente_url: 'https://blog-experto.net/analisis', observadaEn: '2026-11-15', observadoPor: 'propietario', terminos_revisados: 'si', terminos_permiteCitar: 'si', obs_id: 'o1', clase: 'observacion', tema: 'oferta', texto: 'Publica una comparativa de cafeteras.', ...extra });
  const bueno = CO.datosDesdeCsv(csv(CO.COLUMNAS_COMPETENCIA, [fila()])); assert.equal(bueno.error, undefined); const r = P.procedenciaCompetencia(bueno.datos, { hoy: HOY }); assert.equal(r.origen, 'real'); assert.equal(r.apta, true);
  const casos = [
    [fila({ fuente_url: 'ftp://x.net/a' }), 'url_http_no_valida'], [fila({ observadaEn: '' }), 'fecha_ausente_o_no_valida (AAAA-MM-DD)'], [fila({ observadaEn: '2027-03-01' }), 'fecha_futura'], [fila({ observadoPor: '' }), 'sin_responsable_de_la_observacion'],
    [fila({ terminos_revisados: 'no' }), 'terminos_de_uso_sin_revisar'], [fila({ clase: 'hecho', verificadoPor: '' }), 'hecho_sin_comprobacion_humana'],
  ];
  for (const [f, motivo] of casos) { const d = CO.datosDesdeCsv(csv(CO.COLUMNAS_COMPETENCIA, [f])); assert.equal(d.error, undefined); const x = P.procedenciaCompetencia(d.datos, { hoy: HOY }); assert.equal(x.apta, false, motivo); assert.ok(x.faltantes.some((q) => q.motivo === motivo), `${motivo}: ${JSON.stringify(x.faltantes)}`); }
  const hecho = CO.datosDesdeCsv(csv(CO.COLUMNAS_COMPETENCIA, [fila({ clase: 'hecho', verificadoPor: 'propietario', verificadoEn: '2026-11-16' })])); const h = P.procedenciaCompetencia(hecho.datos, { hoy: HOY }); assert.equal(h.apta, true); assert.equal(h.resumen.con_fuente_y_fecha, 1);
  assert.equal(P.procedenciaCompetencia(CO.datosDesdeCsv(csv(CO.COLUMNAS_COMPETENCIA, [fila({ fuente_url: 'https://example.org/a' })])).datos, { hoy: HOY }).origen, 'sintetico');
  assert.equal(P.procedenciaCompetencia({ sintetico: true, fuentes: [{ id: 'f', url: 'https://real.net', observadaEn: '2026-11-01', observadoPor: 'x', terminos: { revisados: true }, observaciones: [] }] }, { hoy: HOY }).origen, 'sintetico');
});

test('AGENTE 11 · cada cifra verificada necesita fuente, método y fecha; las estimaciones se admiten pero se cuentan aparte y lo no disponible no se completa', () => {
  const nicho = (demanda, costes = []) => ({ id: 'cafeteras', nombre: 'Cafeteras de especialidad', categoria: 'hogar', palabrasClave: ['cafetera'], datosAportados: { demanda, costes } });
  const bueno = NI.nichosDesdeJson(JSON.stringify([nicho([{ id: 'd1', descripcion: 'Búsquedas mensuales', valor: 1200, unidad: 'busquedas/mes', clase: 'hecho_verificado', fuente: 'Planificador de palabras clave (exportación del propietario)', fecha: '2026-11-05', metodo: 'exportacion_manual' }, { id: 'd2', descripcion: 'Intención', valor: 3, unidad: 'puntos', clase: 'estimacion' }, { id: 'd3', descripcion: 'x', clase: 'no_disponible' }])]));
  assert.equal(bueno.ok, true, bueno.errores.join(';')); const r = P.procedenciaNichos(bueno.nichos, { hoy: HOY }); assert.equal(r.origen, 'real'); assert.equal(r.apta, true); assert.deepEqual([r.resumen.verificados, r.resumen.estimados, r.resumen.no_disponibles], [1, 1, 1]);
  const sin = (extra) => P.procedenciaNichos(NI.nichosDesdeJson(JSON.stringify([nicho([{ id: 'd1', descripcion: 'Búsquedas', valor: 10, unidad: 'u', clase: 'hecho_verificado', fuente: 'Exportación', fecha: '2026-11-05', metodo: 'manual', ...extra }])])).nichos, { hoy: HOY });
  for (const [extra, motivo] of [[{ fuente: undefined }, 'verificado_sin_fuente'], [{ metodo: undefined }, 'verificado_sin_metodo'], [{ fecha: undefined }, 'fecha_ausente_o_no_valida (AAAA-MM-DD)'], [{ fecha: '2027-05-05' }, 'fecha_futura']]) { const x = sin(extra); assert.equal(x.apta, false, motivo); assert.ok(x.faltantes.some((q) => q.motivo === motivo), motivo); }
  assert.equal(P.procedenciaNichos([{ ...nicho([]), id: 'nicho-prueba' }], { hoy: HOY }).origen, 'sintetico'); assert.equal(P.procedenciaNichos([], { hoy: HOY }).apta, false);
});

test('PUREZA Y CLI · el módulo no usa red, disco ni credenciales; el CLI informa solo de recuentos y motivos, nunca del contenido, y falla con código distinto de 0 si no es apto', () => {
  const src = fs.readFileSync(path.join(RAIZ, 'automation', 'fuentes', 'procedencia.mjs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(src, /^\s*import\s/m); assert.doesNotMatch(src, /node:|fetch\s*\(|process\.env|writeFile|child_process/);
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? '/tmp'), 'tai-proc-')); try {
    const bueno = path.join(tmp, 'nichos.json'); fs.writeFileSync(bueno, JSON.stringify([{ id: 'cafeteras', nombre: 'Cafeteras', categoria: 'hogar', palabrasClave: ['cafetera'], datosAportados: { demanda: [{ id: 'd1', descripcion: 'Búsquedas', valor: 10, unidad: 'u', clase: 'hecho_verificado', fuente: 'Exportación', fecha: '2026-11-05', metodo: 'manual' }] } }]));
    const malo = path.join(tmp, 'malo.json'); fs.writeFileSync(malo, JSON.stringify([{ id: 'cafeteras', nombre: 'Cafeteras', categoria: 'hogar', palabrasClave: ['cafetera'], datosAportados: { demanda: [{ id: 'd1', descripcion: 'SECRETO-CONTENIDO-123', valor: 10, unidad: 'u', clase: 'hecho_verificado' }] } }]));
    const cli = path.join(RAIZ, 'scripts', 'automation', 'validar-fuentes-reales.mjs');
    const a = spawnSync(process.execPath, [cli, '--agente', '11', '--archivo', bueno, '--hoy', HOY], { encoding: 'utf8' }); assert.equal(a.status, 0, a.stdout + a.stderr); assert.match(a.stdout, /"origen": "real"/);
    const b = spawnSync(process.execPath, [cli, '--agente', '11', '--archivo', malo, '--hoy', HOY], { encoding: 'utf8' }); assert.equal(b.status, 1); assert.match(b.stdout, /verificado_sin_fuente/); assert.doesNotMatch(b.stdout + b.stderr, /SECRETO-CONTENIDO-123/, 'no imprime el contenido');
    assert.equal(spawnSync(process.execPath, [cli], { encoding: 'utf8' }).status, 2); assert.equal(spawnSync(process.execPath, [cli, '--agente', '05', '--archivo', bueno], { encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [cli, '--agente', '11', '--archivo', path.join(RAIZ, 'package.json')], { encoding: 'utf8' }).status, 2, 'no se leen archivos dentro del repositorio');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
