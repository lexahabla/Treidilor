#!/usr/bin/env node
/**
 * Compara dos informes `informe-calidad/1` del Agente 04 (p. ej. `ex-16` y `ex-18`, exportados por el propietario desde la salida del nodo de n8n) y deja registrado el DESGLOSE por regla,
 * por red y por producto que la documentación no conserva (A4). Solo lectura; no consulta nada. Un informe sin `incidencias` (resumido) se rechaza: sin el detalle no hay desglose por producto.
 *   node scripts/compare-informes-calidad.mjs <anterior.json> <posterior.json> [--md <salida.md>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function validarInforme(inf, nombre) {
  if (!inf || typeof inf !== 'object' || inf.esquema !== 'informe-calidad/1' || inf.agente !== 'calidad-catalogo') throw new Error(`${nombre}: no es un informe-calidad/1 del agente calidad-catalogo`);
  if (!Array.isArray(inf.incidencias) || !inf.resumen || typeof inf.resumen !== 'object') throw new Error(`${nombre}: faltan «incidencias» o «resumen» (¿informe resumido?): no hay desglose por producto`);
  return inf;
}

const clave = (i) => `${i.codigo}|${i.producto && i.producto.id !== undefined ? i.producto.id : '-'}`;
const contar = (lista, f) => lista.reduce((m, x) => { const k = f(x) ?? '—'; m[k] = (m[k] ?? 0) + 1; return m; }, {});
const sumar = (obj) => Object.values(obj ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);

export function compararInformes(a, b) {
  validarInforme(a, 'anterior'); validarInforme(b, 'posterior');
  const A = new Map(a.incidencias.map((i) => [clave(i), i])); const B = new Map(b.incidencias.map((i) => [clave(i), i]));
  const persistentes = [...B.keys()].filter((k) => A.has(k)); const nuevas = [...B.keys()].filter((k) => !A.has(k)); const resueltas = [...A.keys()].filter((k) => !B.has(k));
  const reglas = [...new Set([...a.incidencias, ...b.incidencias].map((i) => i.codigo))].sort();
  const porRegla = reglas.map((r) => ({ regla: r, anterior: a.incidencias.filter((i) => i.codigo === r).length, posterior: b.incidencias.filter((i) => i.codigo === r).length }));
  const redes = [...new Set([...Object.keys(a.resumen.porRed ?? {}), ...Object.keys(b.resumen.porRed ?? {})])].sort();
  const porRed = redes.map((r) => ({ red: r, anterior: (a.resumen.porRed ?? {})[r] ?? 0, posterior: (b.resumen.porRed ?? {})[r] ?? 0 }));
  const coherencia = [['anterior', a], ['posterior', b]].map(([n, x]) => ({ informe: n, incidenciasEnLista: x.incidencias.length, incidenciasEnResumen: sumar(x.resumen.incidencias), coincide: x.incidencias.length === sumar(x.resumen.incidencias) }));
  return {
    anterior: { generadoEn: a.generadoEn, productos: a.resumen.productos, incidencias: a.incidencias.length, porCerteza: contar(a.incidencias, (i) => i.certeza) },
    posterior: { generadoEn: b.generadoEn, productos: b.resumen.productos, incidencias: b.incidencias.length, porCerteza: contar(b.incidencias, (i) => i.certeza) },
    seguimiento: { persistentes: persistentes.length, nuevas: nuevas.length, resueltas: resueltas.length, ejemplosNuevas: nuevas.slice(0, 10), ejemplosResueltas: resueltas.slice(0, 10) },
    porRegla, porRed, coherencia,
  };
}

export function aMarkdown(c) {
  const t = (cols, filas) => [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...filas.map((f) => `| ${f.join(' | ')} |`)].join('\n');
  return ['# Comparación de informes de calidad', '', `Anterior: ${c.anterior.generadoEn} · ${c.anterior.productos} productos · ${c.anterior.incidencias} incidencias`, `Posterior: ${c.posterior.generadoEn} · ${c.posterior.productos} productos · ${c.posterior.incidencias} incidencias`, '',
    `Seguimiento: ${c.seguimiento.persistentes} persistentes · ${c.seguimiento.nuevas} nuevas · ${c.seguimiento.resueltas} resueltas`, '', '## Por regla', t(['regla', 'anterior', 'posterior'], c.porRegla.map((r) => [r.regla, r.anterior, r.posterior])), '', '## Por red', t(['red', 'anterior', 'posterior'], c.porRed.map((r) => [r.red, r.anterior, r.posterior])), '',
    '## Coherencia lista/resumen', t(['informe', 'en lista', 'en resumen', 'coincide'], c.coherencia.map((x) => [x.informe, x.incidenciasEnLista, x.incidenciasEnResumen, x.coincide ? 'sí' : 'NO'])), ''].join('\n');
}

export function main(argv = process.argv.slice(2)) {
  const opc = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.length < 2 || argv[0].startsWith('--') || argv[1].startsWith('--')) { console.error('Uso: compare-informes-calidad.mjs <anterior.json> <posterior.json> [--md salida.md]'); return 2; }
  const md = opc('md'); if (md && [path.resolve(argv[0]), path.resolve(argv[1])].includes(path.resolve(md))) { console.error('La salida no puede ser un informe de entrada.'); return 2; }
  try {
    const c = compararInformes(JSON.parse(fs.readFileSync(argv[0], 'utf8')), JSON.parse(fs.readFileSync(argv[1], 'utf8')));
    console.log(`Persistentes ${c.seguimiento.persistentes} · nuevas ${c.seguimiento.nuevas} · resueltas ${c.seguimiento.resueltas}`);
    for (const r of c.porRegla) console.log(`  ${r.regla}: ${r.anterior} → ${r.posterior}`);
    for (const x of c.coherencia) if (!x.coincide) console.log(`AVISO: el informe ${x.informe} tiene ${x.incidenciasEnLista} incidencias en la lista y ${x.incidenciasEnResumen} en el resumen`);
    if (md) fs.writeFileSync(md, aMarkdown(c), { flag: 'wx' });
    return 0;
  } catch (e) { console.error(String(e.message ?? e)); return 1; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
