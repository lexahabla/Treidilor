#!/usr/bin/env node
/**
 * Batería INTEGRAL conjunta de los agentes 00–13: plan único en `automation/bateria-integral.json`. No repite las pruebas completas de cada agente salvo petición expresa.
 *   node scripts/automation/bateria-integral.mjs                    plan: recuentos por grupo/área y cobertura de los 14 agentes (no ejecuta nada)
 *   node scripts/automation/bateria-integral.mjs --verificar        comprueba que los archivos de cada prueba existen en esta rama (los de otras ramas se anotan como «otra rama»)
 *   node scripts/automation/bateria-integral.mjs --ejecutar nuevas  ejecuta SOLO las pruebas nuevas disponibles aquí
 *   node scripts/automation/bateria-integral.mjs --regresion        ejecuta además las `verificada` disponibles aquí (pase final; lento)
 * Las `aplazada` esperan fuentes reales y las `despliegue` autorización expresa: nunca se ejecutan desde aquí.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MANIFIESTO = path.join(RAIZ, 'automation', 'bateria-integral.json');
export const AGENTES = ['00', '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13'];

export const leerManifiesto = () => JSON.parse(fs.readFileSync(MANIFIESTO, 'utf8'));
export const existe = (rel) => fs.existsSync(path.join(RAIZ, rel));

/** Agentes cubiertos (por prueba o con fuente aplazada) y los que no tienen ninguna entrada. */
export function cobertura(m) {
  const cubiertos = new Set();
  for (const p of m.pruebas) for (const a of String(p.agente).split(',')) { if (a === '*') AGENTES.forEach((x) => cubiertos.add(x)); else if (/^\d\d-\d\d$/.test(a)) { for (let i = Number(a.slice(0, 2)); i <= Number(a.slice(3)); i += 1) cubiertos.add(String(i).padStart(2, '0')); } else cubiertos.add(a.trim()); }
  return { cubiertos: [...cubiertos].sort(), sinCobertura: AGENTES.filter((a) => !cubiertos.has(a)) };
}

export function disponibilidad(m) {
  return m.pruebas.map((p) => ({ id: p.id, grupo: p.grupo, rama: p.rama, archivos: (p.archivos ?? []).map((f) => ({ f, aqui: existe(f) })) }));
}

export function main(argv = process.argv.slice(2)) {
  const m = leerManifiesto();
  const por = {}; for (const p of m.pruebas) por[p.grupo] = (por[p.grupo] ?? 0) + 1;
  console.log(`Batería integral v${m.version}: ${m.pruebas.length} entradas · ${m.grupos.map((g) => `${g} ${por[g] ?? 0}`).join(' · ')}`);
  const c = cobertura(m); console.log(`Agentes con cobertura: ${c.cubiertos.length}/14${c.sinCobertura.length ? ` · SIN cobertura: ${c.sinCobertura.join(', ')}` : ''}`);
  const disp = disponibilidad(m);
  if (argv.includes('--verificar') || argv.includes('--ejecutar') || argv.includes('--regresion')) {
    let faltan = 0;
    for (const d of disp) for (const a of d.archivos) if (!a.aqui) { if (d.rama === 'web') { faltan += 1; console.log(`✖ ${d.id}: falta ${a.f} (debería estar en esta rama)`); } else console.log(`· ${d.id}: ${a.f} está en la rama «${d.rama}»`); }
    if (faltan) return 1;
  }
  const ejecutar = (grupos) => {
    const archivos = [...new Set(m.pruebas.filter((p) => grupos.includes(p.grupo)).flatMap((p) => p.archivos ?? []).filter(existe))];
    if (!archivos.length) { console.log('No hay pruebas de ese grupo disponibles en esta rama.'); return 0; }
    console.log(`Ejecutando ${archivos.length} archivo(s): ${archivos.join(', ')}`);
    return spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', '--test', ...archivos], { cwd: RAIZ, stdio: 'inherit' }).status ?? 1;
  };
  if (argv.includes('--regresion')) return ejecutar(['nueva', 'verificada']);
  if (argv.includes('--ejecutar')) return ejecutar(['nueva']);
  return 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
