#!/usr/bin/env node
/**
 * REVALIDACIÓN REPRODUCIBLE de los candidatos de abastecimiento (equipo B, 30/11/2026). SOLO LECTURA sobre una COPIA:
 * copia `--datos` a una carpeta temporal, calcula los candidatos con el código real (`calcularCandidatos` + `evaluarCandidato`) y los separa en
 * preparados / pendientes de actualización / pendientes de afiliación / pendientes de clasificación / rechazados, con su motivo. Sin red.
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/candidatos-revalidar.mjs --datos <carpeta> --salida <carpeta> [--ahora ISO]
 * `EBAY_CAMPAIGN_ID` debe estar en el entorno para evaluar la atribución de eBay (en producción existe; aquí solo se comprueba su presencia).
 */
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const origen = arg('datos'); const salida = arg('salida'); if (!origen || !salida) { console.error('Uso: --datos <carpeta> --salida <carpeta>'); process.exit(2); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-revalidar-'));
for (const f of fs.readdirSync(origen)) if (f.endsWith('.json')) fs.copyFileSync(path.join(origen, f), path.join(tmp, f));
process.env.TRADYLOR_DATA_DIR = tmp; for (const k of Object.keys(process.env)) if (/_API_KEY$|TOKEN|SECRET/.test(k)) delete process.env[k];
const ahora = arg('ahora') ? new Date(arg('ahora')) : new Date();
const { calcularCandidatos } = await import('../src/lib/abastecimiento/lotes.ts');
const { cargarPolitica, evaluarCandidato, atribucionVerificada } = await import('../src/lib/abastecimiento/politica.ts');
const { getCategories } = await import('../src/lib/categories.ts');
const politica = { ...cargarPolitica().politica, autoimportacion: true, autopublicacion: true }; // solo para EVALUAR (nunca se importa nada aquí)
const cats = new Set(getCategories().map((c) => c.id));
const { candidatos } = await calcularCandidatos({ ahora });
const grupo = (c, ev) => {
  const m = ev.motivos; const cl = c.clasificacion ?? {};
  if (c.estado === 'publicado') return ['ya_publicado', 'ya está en el catálogo'];
  if (c.estado === 'descartado') return ['rechazado', c.motivos.filter((x) => !x.startsWith('aviso:')).join(',') || 'descartado'];
  if (ev.admitido && cats.has(cl.categoriaId) && (!cl.subcategoriaId || cats.has(cl.subcategoriaId))) return ['preparado', 'cumple todo'];
  if (ev.admitido) return ['pendiente_clasificacion', `la (sub)categoría destino aún no existe: ${cl.subcategoriaId ?? cl.categoriaId}`];
  if (m.includes('sincronizacion_antigua') || m.includes('fuente_no_verificable')) return ['pendiente_actualizacion', m.join(',')];
  if (m.includes('atribucion_afiliada_no_verificada') || m.includes('sin_enlace_afiliado')) return ['pendiente_afiliacion', m.join(',')];
  if (m.some((x) => x.startsWith('clasificacion_')) || m.includes('sin_categoria_destino')) return ['pendiente_clasificacion', m.join(',')];
  return ['rechazado', m.join(',') || c.estado];
};
const filas = candidatos.map((c) => { const ev = evaluarCandidato(politica, c, ahora); const [g, motivo] = grupo(c, ev); const cl = c.clasificacion ?? {};
  return { grupo: g, motivo, clave: c.clave, red: c.red, mercado: c.mercado, comercio: c.comercio, sourceId: c.sourceId, titulo: c.titulo.slice(0, 90), precio: c.precio, moneda: c.moneda, imagen: Boolean(c.imagen), disponible: c.disponible ?? null, envioAMercado: c.envioAMercado ?? null, sincronizadoEn: c.origen?.sincronizadoEn ?? null, edadDias: c.origen?.sincronizadoEn ? Math.floor((ahora - Date.parse(c.origen.sincronizadoEn)) / 864e5) : null, categoria: cl.categoriaId ?? null, subcategoria: cl.subcategoriaId ?? null, confianza: cl.confianza ?? null, atribucionVerificada: atribucionVerificada(c), estado: c.estado }; });
const resumen = {}; for (const f of filas) { const k = `${f.grupo}|${f.red}`; resumen[k] = (resumen[k] ?? 0) + 1; }
fs.mkdirSync(salida, { recursive: true });
fs.writeFileSync(path.join(salida, 'candidatos-revalidados.json'), JSON.stringify({ generado: new Date().toISOString(), ahora: ahora.toISOString(), politicaEvaluada: { mercados: politica.mercados, maxDias: politica.reglaBase?.maxDiasSincronizacion ?? null }, resumen, filas }, null, 2));
const prep = filas.filter((f) => f.grupo === 'preparado').sort((a, b) => a.clave.localeCompare(b.clave));
fs.writeFileSync(path.join(salida, 'preparados.csv'), ['clave;red;mercado;comercio;titulo;precio;moneda;categoria;subcategoria;confianza;sincronizadoEn'].concat(prep.map((f) => [f.clave, f.red, f.mercado, `"${String(f.comercio ?? '').replace(/"/g, "'")}"`, `"${f.titulo.replace(/"/g, "'")}"`, f.precio, f.moneda, f.categoria, f.subcategoria, f.confianza, f.sincronizadoEn].join(';'))).join('\n') + '\n');
console.log(JSON.stringify(resumen)); console.log(`preparados: ${prep.length} (AliExpress ${prep.filter((f) => f.red === 'aliexpress').length}, eBay ${prep.filter((f) => f.red === 'ebay').length}) · salida en ${salida}`);
fs.rmSync(tmp, { recursive: true, force: true });
