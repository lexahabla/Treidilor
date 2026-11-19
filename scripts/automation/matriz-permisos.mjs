#!/usr/bin/env node
/**
 * MATRIZ GENERADA de permisos y rutas de la API de automatización y de su administración (X06). Se DERIVA del código (no se escribe a mano): recorre `src/pages/api/automation/**` y
 * `src/pages/api/admin/automation-*.ts`, extrae método, alcance e interruptor de cada ruta, y añade los alcances cerrados, los exclusivos y los permisos por ejecutor y por rol.
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/automation/matriz-permisos.mjs [--json]
 * La prueba `automation-matriz-permisos.test.mjs` SONDEA después cada ruta con cada token y compara con esta matriz. Solo lee archivos del proyecto: no abre red ni escribe.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PAGES = path.join(RAIZ, 'src', 'pages');

function archivos(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) archivos(p, out); else if (e.name.endsWith('.ts')) out.push(p); }
  return out;
}
const rutaDe = (f) => `/${path.relative(PAGES, f).replace(/\\/g, '/').replace(/\.ts$/, '').replace(/\/index$/, '')}`;

export function rutas() {
  const lista = [...archivos(path.join(PAGES, 'api', 'automation')), ...archivos(path.join(PAGES, 'api', 'admin')).filter((f) => path.basename(f).startsWith('automation-'))].sort();
  return lista.map((f) => {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const metodos = [...src.matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
    const gate = /gate\(request, '([a-z:]+)', '([A-Za-z0-9]+)'\)/.exec(src); const auth = /authenticate\(request, '([a-z:]+)'\)/.exec(src);
    const admin = /requireAdminAuth\(/.test(src);
    const interruptores = [...new Set([...src.matchAll(/featureEnabled\('([A-Za-z]+)'\)/g)].map((m) => m[1]))];
    return {
      ruta: rutaDe(f), archivo: path.relative(RAIZ, f).replace(/\\/g, '/'), metodos,
      acceso: admin ? 'sesion_admin' : 'token', alcance: gate ? gate[1] : auth ? auth[1] : null,
      interruptor: gate ? gate[2] : interruptores.length ? interruptores.join('+') : null,
    };
  });
}

export async function matriz() {
  const A = await import(pathToFileURL(path.join(RAIZ, 'src', 'lib', 'automationApi.ts')).href);
  const Ap = await import(pathToFileURL(path.join(RAIZ, 'src', 'lib', 'automationApply.ts')).href);
  const ejecutores = Ap.EXECUTOR_TYPES.map((t) => Ap.executorInfo(t));
  return {
    esquema: 'matriz-permisos/1',
    alcances: A.AUTOMATION_SCOPES.map((s) => ({ alcance: s, exclusivo: A.EXCLUSIVE_SCOPES.includes(s), escribe: s === 'proposals:create' ? 'solo la cola de propuestas (pendientes)' : s === 'drafts:write' ? 'solo la bandeja de borradores (nunca publica)' : 'nada' })),
    interruptores: { proposals: 'AUTOMATION_PROPOSALS_ENABLED', importSimulate: 'AUTOMATION_IMPORT_SIMULATE_ENABLED', readV2: 'AUTOMATION_READ_V2_ENABLED', apply: 'AUTOMATION_APPLY_ENABLED', drafts: 'AUTOMATION_DRAFTS_ENABLED', global: 'AUTOMATION_API_ENABLED' },
    rutas: rutas(),
    ejecutores,
    roles: { decidir: 'administrador (sesión + CSRF)', previsualizar_aplicar: 'según el ejecutor (ver `ejecutores`)', clientes: 'administrador (sesión + CSRF)' },
  };
}

export function aMarkdown(m) {
  const t = (cols, filas) => [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...filas.map((f) => `| ${f.join(' | ')} |`)].join('\n');
  return ['# Matriz de permisos de la API de automatización (generada)', '', '## Alcances', t(['alcance', 'exclusivo', 'escribe'], m.alcances.map((a) => [a.alcance, a.exclusivo ? 'sí' : 'no', a.escribe])), '',
    '## Rutas', t(['ruta', 'métodos', 'acceso', 'alcance', 'interruptor'], m.rutas.map((r) => [r.ruta, r.metodos.join(','), r.acceso, r.alcance ?? '—', r.interruptor ?? '—'])), '',
    '## Ejecutores de aplicación (simulación)', t(['ejecutor', 'tipo', 'permiso', 'escribe'], m.ejecutores.map((e) => [e.id, e.type, e.permission, e.writes ? 'sí' : 'no'])), ''].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const m = await matriz();
  console.log(process.argv.includes('--json') ? JSON.stringify(m, null, 1) : aMarkdown(m));
}
