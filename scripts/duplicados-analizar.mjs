#!/usr/bin/env node
/**
 * ==============================================================================
 * TREIDILOR — ANÁLISIS DE DUPLICADOS HISTÓRICOS (solo lectura, reproducible)
 * ==============================================================================
 * Uso (siempre sobre una COPIA de los datos, nunca sobre /app/data):
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/duplicados-analizar.mjs \
 *        --datos <carpeta-con-products.json> [--salida <carpeta>] [--simular]
 *
 * Lee (si existen): products.json (obligatorio), abastecimiento-lotes.json (fichas protegidas),
 * aliexpress-catalog.json y affiliate-catalog.json (tienda del anuncio según la caché del proveedor).
 * Escribe SOLO en --salida (por defecto una carpeta nueva en os.tmpdir(); se rechaza cualquier carpeta
 * dentro del repositorio o dentro de --datos):
 *   duplicados-informe.json · duplicados-resumen.txt
 *   con --simular: duplicados-simulado.products.json · duplicados-reversion.json (parche inverso de catalogRepair)
 *   y la comprobación de que la reversión devuelve EXACTAMENTE el catálogo original.
 * Nunca imprime enlaces de afiliado completos (sólo una huella).
 * ==============================================================================
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { analizarDuplicados, simularCorreccion, idsDeLotes, NOMBRE_CLASE } from '../src/lib/abastecimiento/duplicados.ts';
import { planRepairs, applyRollback } from '../src/lib/catalogRepair.ts';
import { normalizeSourceId } from '../src/lib/offerIdentity.ts';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const datos = opt('datos');
if (!datos || !fs.existsSync(path.join(datos, 'products.json'))) {
  console.error('Indica --datos <carpeta> con un products.json (una COPIA, no el fichero vivo).');
  process.exit(1);
}
const repo = path.resolve(import.meta.dirname, '..');
const salida = path.resolve(opt('salida') ?? path.join(os.tmpdir(), `treidilor-duplicados-${new Date().toISOString().replace(/[:.]/g, '-')}`));
const dentro = (hijo, padre) => { const r = path.relative(path.resolve(padre), hijo); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
if (dentro(salida, repo) || dentro(salida, datos)) {
  console.error(`La salida no puede estar dentro del repositorio ni de la carpeta de datos: ${salida}`);
  process.exit(1);
}

const leer = (nombre, defecto) => {
  const f = path.join(datos, nombre);
  if (!fs.existsSync(f)) return defecto;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return defecto; }
};
const textoOriginal = fs.readFileSync(path.join(datos, 'products.json'), 'utf8');
const products = JSON.parse(textoOriginal);
const hashOriginal = crypto.createHash('sha256').update(textoOriginal).digest('hex');
const protegidos = idsDeLotes(leer('abastecimiento-lotes.json', []));

// Tienda del anuncio según la caché del proveedor (sólo para fichas sin tienda propia).
const proveedor = new Map();
for (const nombre of ['aliexpress-catalog.json', 'affiliate-catalog.json']) {
  const cat = leer(nombre, null);
  for (const p of Array.isArray(cat?.products) ? cat.products : []) {
    const sid = normalizeSourceId(p?.externalId);
    if (sid && !proveedor.has(sid) && (p.merchantName || p.merchantId)) proveedor.set(sid, { merchantName: p.merchantName, merchantId: p.merchantId != null ? String(p.merchantId) : undefined });
  }
}

const informe = analizarDuplicados(products, { protegidos, proveedor });

// Coherencia con el informe existente `duplicate-offer` de catalogRepair (debe cubrir los grupos por id externo).
const plan = planRepairs(products);
const idsDuplicateOffer = new Set(plan.items.filter((i) => i.kind === 'duplicate-offer').map((i) => i.id));
const idsGruposSid = new Set(informe.grupos.filter((g) => g.criterio === 'source-id').flatMap((g) => g.ids));
const coherencia = {
  duplicateOfferCatalogRepair: idsDuplicateOffer.size,
  fichasEnGruposPorId: idsGruposSid.size,
  iguales: idsDuplicateOffer.size === idsGruposSid.size && [...idsGruposSid].every((id) => idsDuplicateOffer.has(id)),
};
const protegidasAfectadas = informe.grupos.flatMap((g) => g.propuesta.secundarias).filter((id) => protegidos.includes(id));

fs.mkdirSync(salida, { recursive: true });
const resultado = { generadoEn: new Date().toISOString(), datos: path.resolve(datos), sha256ProductsJson: hashOriginal, protegidos, coherencia, protegidasAfectadas, ...informe };

let simulacion = null;
if (args.includes('--simular')) {
  const copia = JSON.parse(textoOriginal);
  const sim = simularCorreccion(copia, informe);
  const restaurado = applyRollback(sim.products, sim.rollback);
  const reversionExacta = JSON.stringify(restaurado) === JSON.stringify(JSON.parse(textoOriginal));
  const intacto = crypto.createHash('sha256').update(fs.readFileSync(path.join(datos, 'products.json'), 'utf8')).digest('hex') === hashOriginal;
  fs.writeFileSync(path.join(salida, 'duplicados-simulado.products.json'), JSON.stringify(sim.products, null, 2));
  fs.writeFileSync(path.join(salida, 'duplicados-reversion.json'), JSON.stringify(sim.rollback, null, 2));
  simulacion = { fichasTocadas: sim.cambios.length, cambios: sim.cambios, reversionExacta, originalIntacto: intacto, fichasTrasSimular: sim.products.length };
  resultado.simulacion = simulacion;
}
fs.writeFileSync(path.join(salida, 'duplicados-informe.json'), JSON.stringify(resultado, null, 2));

// Resumen legible.
const L = [];
L.push(`DUPLICADOS HISTÓRICOS — ${informe.totalFichas} fichas analizadas (sha256 products.json ${hashOriginal.slice(0, 12)}…)`);
L.push(`Clase 1: ${informe.resumen.clase1} · Clase 2: ${informe.resumen.clase2} · Clase 3: ${informe.resumen.clase3} · Clase 4: ${informe.resumen.clase4} · fichas en grupos fuertes: ${informe.resumen.fichasAfectadas} · secundarias propuestas: ${informe.resumen.fichasSecundarias}`);
L.push(`Protegidas (lotes): ${protegidos.length} · protegidas propuestas para cambio: ${protegidasAfectadas.length}`);
L.push(`Coherencia con catalogRepair «duplicate-offer»: ${coherencia.iguales ? 'OK' : 'DIFERENTE'} (${coherencia.duplicateOfferCatalogRepair} / ${coherencia.fichasEnGruposPorId})`);
for (const c of informe.clavesDescartadas) L.push(`Descartada como identidad: ${c.clave} (${c.fichas} fichas) — ${c.motivo}`);
for (const g of informe.grupos) {
  L.push('');
  L.push(`== ${g.clave} [${g.criterio}] · clase ${g.clase} (${NOMBRE_CLASE[g.clase]}) · ${g.ids.length} fichas`);
  for (const f of g.fichas) L.push(`   - ${f.id}${f.protegida ? ' [PROTEGIDA]' : ''} | red ${f.red} | tienda ${f.tienda.nombre ?? '¿?'}${f.tienda.id ? ` (${f.tienda.id}, ${f.tienda.fuente})` : ''} | ${f.precio} ${f.moneda} | ${f.sku ?? 'sin SKU'} | historial ${f.historial.puntos} (${f.historial.primera}…${f.historial.ultima}) | specs ${f.numEspecificaciones} | enlazada desde ${f.enlazadaDesde.length} | ${f.subcategoria ?? f.categoria}`);
  for (const j of g.justificacion) L.push(`   · ${j}`);
  L.push(`   → acción: ${g.propuesta.accion}${g.propuesta.canonica ? ` · canónica ${g.propuesta.canonica} (${g.propuesta.motivoCanonica})` : ''}`);
  for (const r of g.propuesta.redirecciones) L.push(`     301 ${r.desde} → ${r.hacia}`);
  for (const r of g.riesgos) L.push(`   ! ${r}`);
}
if (simulacion) {
  L.push('');
  L.push(`SIMULACIÓN (copia en ${salida}): ${simulacion.fichasTocadas} fichas con cambios · reversión exacta: ${simulacion.reversionExacta ? 'SÍ' : 'NO'} · original intacto: ${simulacion.originalIntacto ? 'SÍ' : 'NO'}`);
}
fs.writeFileSync(path.join(salida, 'duplicados-resumen.txt'), L.join('\n') + '\n');
console.log(L.join('\n'));
console.log(`\nInforme: ${path.join(salida, 'duplicados-informe.json')}`);
if (simulacion && (!simulacion.reversionExacta || !simulacion.originalIntacto)) process.exit(2);
