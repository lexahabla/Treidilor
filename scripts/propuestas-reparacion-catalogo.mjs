#!/usr/bin/env node
/**
 * PROPUESTAS DE REPARACIÓN del catálogo, agrupadas por familia de problema. Solo LEE `extraccion-min.json`, no toca ningún dato y NO aplica nada: cada propuesta es un cambio concreto con su evidencia, su
 * base (`confirmado` por la propia ficha / `inferido` de otras fichas o del enlace) y su estado de decisión. Las propuestas sin evidencia suficiente no proponen valor.
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/propuestas-reparacion-catalogo.mjs --min <extraccion-min.json> --out <carpeta fuera del repositorio>
 * Salida: `propuestas-reparacion.json` y `propuestas-reparacion.md` (no se sobrescriben).
 * Decisiones del propietario ya incorporadas (19/11/2026): F1 red aliexpress aprobada y moneda EUR como INFERENCIA; F3 comercio Amazon aprobado; F4 variantes de mayúsculas aprobadas y «Hogar & Cocina» solo si la
 * taxonomía lo confirma; F5 etiquetas solo con datos existentes; F7 precios altos conservados; F2 (categorías) NO autorizada: solo análisis por familias.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TRADYLOR_DATA_DIR ??= path.join(os.tmpdir(), 'tai-sin-datos-reales'); // nunca lee ni escribe datos reales al importar los módulos
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2); const opc = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const salir = (m, c = 2) => { console.error(m); process.exit(c); };
if (!opc('min') || !opc('out')) salir('Uso: propuestas-reparacion-catalogo.mjs --min <extraccion-min.json> --out <carpeta fuera del repositorio>');
const out = path.resolve(opc('out')); if (out.toLowerCase().startsWith(RAIZ.toLowerCase() + path.sep)) salir('La carpeta de salida debe estar FUERA del repositorio.');
const bruto = JSON.parse(fs.readFileSync(opc('min'), 'utf8')); const productos = Array.isArray(bruto) ? bruto : bruto.productos; const categorias = Array.isArray(bruto) ? [] : bruto.categorias ?? [];
if (!Array.isArray(productos)) salir('extraccion-min.json no trae «productos».');

const { summarizeCatalogIntegrity } = await import('../src/lib/catalogIntegrity.ts');
const { proposeCategories, summarizeProposals } = await import('../src/lib/categoryProposals.ts');
const { planPriceRefresh } = await import('../src/lib/priceRefreshPlan.ts');
const { detectNetworkId } = await import('../src/lib/productNetwork.ts');
const { extractNormalizedTags } = await import('../src/lib/curation.ts');
const ahora = new Date(opc('ahora') ?? Date.now());
const fold = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const integridad = summarizeCatalogIntegrity(productos);
const familias = []; const familia = (f) => { familias.push(f); return f; };
const nombreOficial = new Map(categorias.map((c) => [c.id, c.name])); const idOficial = new Map(categorias.map((c) => [fold(c.name), c.id]));

/* F1 · AliExpress (y cualquier comercio) con origen incompleto — APROBADA la red; moneda como inferencia; sin disponibilidad ni sincronización */
const incompletas = productos.filter((p) => !p.network && !p.currency && typeof p.inStock !== 'boolean');
const porComercio = {}; for (const p of incompletas) (porComercio[fold(p.merchant)] ??= []).push(p);
for (const [comercio, lista] of Object.entries(porComercio)) {
  const red = detectNetworkId(lista[0]); const hermanas = productos.filter((p) => p.network === red && p.currency); const monedas = [...new Set(hermanas.map((p) => p.currency))];
  const monedaUnica = monedas.length === 1 && hermanas.length >= 10;
  familia({ id: `F1-${comercio}`, titulo: `Fichas de ${comercio} sin red, moneda ni disponibilidad`, estadoDecision: 'aprobada_red · moneda_como_inferencia', fichas: lista.length, ids: lista.map((p) => p.id),
    causa: 'Altas mínimas por /api/admin/add-product, que solo guardaba red, moneda y disponibilidad si el llamante las enviaba (corregido en código local).',
    cambios: [
      { campo: 'network', valor: red || null, base: red ? 'inferido_del_enlace_y_comercio' : 'sin_evidencia', confianza: red ? 'alta' : 'sin_evidencia', evidencia: red ? `enlace y comercio apuntan a «${red}» (misma deducción que C4)` : 'sin señal', decision: 'aprobada', aplicableAlCatalogo: false, motivo: 'aprobada; aplicación pendiente de autorización' },
      { campo: 'currency', valor: monedaUnica ? monedas[0] : null, base: 'inferido_de_fichas_hermanas', confirmado: false, confianza: monedaUnica ? 'media' : 'sin_evidencia', evidencia: monedaUnica ? `${hermanas.length} de ${hermanas.length} fichas de la misma red tienen ${monedas[0]}; ninguna lectura de la fuente la confirma` : 'las fichas hermanas no coinciden', decision: 'propuesta_como_inferencia', aplicableAlCatalogo: false, motivo: 'se marcará como supuesta hasta que una lectura real de la fuente la confirme (no se trata como verificada)' },
      { campo: 'inStock', valor: null, base: 'sin_evidencia', confianza: 'sin_evidencia', evidencia: 'la disponibilidad solo la puede dar una lectura real de la fuente; no se propone valor', decision: 'no_proponer', aplicableAlCatalogo: false },
      { campo: 'lastPriceSync', valor: null, base: 'sin_evidencia', confianza: 'sin_evidencia', evidencia: 'solo la fija una lectura real de precio; no se propone fecha', decision: 'no_proponer', aplicableAlCatalogo: false },
    ] });
}

/* F2 · categorías: SOLO análisis por familias; ninguna se asigna */
const props = proposeCategories(productos, categorias); const resumen = summarizeProposals(props);
const FAMILIAS = [
  ['Cargadores inalámbricos para relojes', /inalambric.*(reloj|watch)|(reloj|watch).*inalambric|cargador.*watch/, /(cargador|base|dock|estacion).*(inalambric|magnetic).*(reloj|watch)|(reloj|watch).*(cargador|base)|accesorios? (para )?(apple )?watch|wearable/],
  ['Adaptadores USB / OTG', /otg|adaptador/, /adaptador|otg|conector/],
  ['Cargadores de coche', /cargador.*(coche|auto)|(coche|auto).*cargador/, /cargador.*(coche|auto)|(coche|auto).*cargador|\bcoche\b/],
  ['Cargadores de pared', /cargador.*(pared|gan|2 puertos)|cargador usb-c/, /cargador|accesorios? movil/],
  ['Cables', /(^|\s)cable(s)?(\s|$)/, /(^|\s)cable(s)?(\s|$)|conectividad/],
  ['Organizadores y otros accesorios', /organizador|funda|soporte/, /organizador|funda|soporte|accesorios/],
];
const tipoDe = (t) => { const x = fold(t); for (const [n, re] of FAMILIAS) if (re.test(x)) return n; return 'Otros accesorios'; };
const grupos = {}; for (const pr of props) (grupos[tipoDe(pr.title)] ??= []).push(pr);
const comparables = (nombre) => { const f = FAMILIAS.find(([n]) => n === nombre); if (!f) return {}; const res = {}; for (const p of productos) { if (!p.category_id) continue; if (f[2].test(fold(`${p.category} ${p.title}`))) res[p.category_id] = (res[p.category_id] ?? 0) + 1; } return res; };
for (const [tipo, lista] of Object.entries(grupos)) {
  const comp = comparables(tipo); const total = Object.values(comp).reduce((a, b) => a + b, 0); const [topId, topN] = Object.entries(comp).sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  const suficiente = total >= 5 && topN / total >= 0.9;
  familia({ id: `F2-${fold(tipo).replace(/[^a-z0-9]+/g, '-')}`, titulo: `Sin categoría · ${tipo}`, estadoDecision: 'pendiente_de_decision_del_propietario', fichas: lista.length, ids: lista.map((x) => x.id), confianzaIndividual: summarizeProposals(lista),
    evidenciaDeFichasYaCategorizadas: { comparables: total, porCategoria: comp, concluyente: suficiente },
    decisionUnica: suficiente ? { pregunta: `¿Asignar las ${lista.length} fichas de «${tipo}» a «${nombreOficial.get(topId) ?? topId}»?`, recomendacion: topId, razon: `${topN} de ${total} fichas comparables que el propietario ya categorizó están en «${nombreOficial.get(topId) ?? topId}»`, opciones: [`asignar a ${topId} (sin subcategoría)`, 'esperar a la ampliación de la taxonomía (ver F2-taxonomia)', 'dejar sin categoría'] } : { pregunta: `La evidencia no basta para «${tipo}» (${total} comparables)`, recomendacion: null, razon: 'no se propone categoría', opciones: ['decidir manualmente', 'dejar sin categoría'] },
    aplicable: false, nota: 'No se asigna ninguna ficha: F2 no está autorizada. Las clasificaciones individuales con confianza baja o ambigua no se aplican.' });
}
const usoPorId = {}; for (const p of productos) if (p.category && p.category_id) { const k = p.category_id; (usoPorId[k] ??= new Set()).add(p.category); }
const accesoriosEnPortabilidad = productos.filter((p) => p.category_id === 'portabilidad' && /cable|cargador|adaptador|accesorio|conect/.test(fold(p.category)));
familia({ id: 'F2-taxonomia', titulo: 'Taxonomía de cables, cargadores, adaptadores y accesorios', estadoDecision: 'propuesta_sin_aprobar',
  situacion: { raicesOficiales: categorias.filter((c) => !c.parentId).map((c) => c.id), subcategoriasOficiales: categorias.filter((c) => c.parentId).map((c) => c.id), fichasConAccesoriosYaCategorizadas: accesoriosEnPortabilidad.length, nombresLibresDistintos: [...new Set(accesoriosEnPortabilidad.map((p) => p.category))].length, todasEnLaRaiz: [...new Set(accesoriosEnPortabilidad.map((p) => p.category_id))] },
  propuesta: { opcionA_sin_crear: 'Mantener la taxonomía: los accesorios ya viven en «portabilidad» (identificador existente) y se normalizan los nombres libres a pocos canónicos. No crea nada.', opcionB_ampliar: 'Crear subcategorías OFICIALES bajo «portabilidad» (p. ej. «Cables y adaptadores», «Cargadores», «Accesorios para relojes») con un identificador canónico `portabilidad--…`, y migrar las fichas ya categorizadas + las 25. Requiere aprobación y evita duplicados con los 19 nombres libres actuales.', recomendacion: 'A ahora (coherente con 37 fichas ya categorizadas); B solo si quieres filtros públicos por tipo de accesorio.', noSeHace: 'No se crea ninguna categoría ni identificador sin aprobación; no se clasifica ningún accesorio como ordenador/portátil por palabras genéricas.' }, aplicable: false });

/* F3 · comercio malformado: APROBADO Amazon, con evidencia de red y ASIN */
if (integridad.reparacionesComercio.length) familia({ id: 'F3-comercio-malformado', titulo: 'Comercio «[object Object]»', estadoDecision: 'aprobada', fichas: integridad.comercioMalformado.count, ids: integridad.reparacionesComercio.map((r) => r.id),
  causa: 'String() aplicado a un objeto (vendedor entregado como objeto) en las altas; corregido en código local con merchantName(). La reparación C3 existente (catalogRepair) cubre las fichas antiguas de Amazon.',
  cambios: integridad.reparacionesComercio.map((r) => { const p = productos.find((x) => x.id === r.id); return { id: r.id, campo: 'merchant', de: r.from, valor: r.to, base: 'confirmado_por_la_ficha', confianza: r.confidence, evidencia: { red: p?.network ?? null, asin: p?.asin === 'presente' ? 'presente' : /^amazon-b0/i.test(r.id) ? 'en_el_identificador' : 'ausente', detalle: r.evidence }, decision: 'aprobada', aplicableAlCatalogo: false }; }) });

/* F4 · nombres de categoría: variantes de mayúsculas aprobadas; «Hogar & Cocina» solo con confirmación de la taxonomía */
const idPorTexto = {}; for (const p of productos) if (p.category && p.category_id) { (idPorTexto[fold(p.category)] ??= {})[p.category_id] = (idPorTexto[fold(p.category)][p.category_id] ?? 0) + 1; }
const sinId = integridad.categoriaSinId.ids.map((id) => productos.find((x) => x.id === id)).map((p) => {
  const oficial = idOficial.get(fold(p.category)) ?? (idPorTexto[fold(p.category)] ? Object.keys(idPorTexto[fold(p.category)])[0] : null);
  const sugerencia = oficial ? null : (() => { const r = proposeCategories([{ ...p, category: undefined, category_id: undefined }], categorias)[0]; return r?.proposal && r.confidence === 'alta' ? { categoryId: r.proposal.categoryId, subcategoryId: r.proposal.subcategoryId, confianza: r.confidence } : null; })(); // solo una sugerencia ALTA se muestra: una media/baja puede ser una coincidencia genérica (p. ej. «portátil» = portable)
  return { id: p.id, texto: p.category, categoryId: oficial, estado: oficial ? 'confirmado_por_la_taxonomia' : 'no_resuelto', motivo: oficial ? 'el texto coincide con un nombre oficial o con el identificador que ya usan otras fichas' : 'el texto no es un nombre oficial ni un alias registrado de «hogar»: no se resuelve', sugerenciaInformativa: sugerencia, aplicable: Boolean(oficial) };
});
familia({ id: 'F4-nombres-de-categoria', titulo: 'Variantes de escritura y texto sin identificador', estadoDecision: 'variantes_aprobadas · hogar_cocina_condicionado', fichas: integridad.variantesDeCategoria.reduce((a, v) => a + v.fichas, 0) + integridad.categoriaSinId.count,
  causa: 'La categoría se guarda como texto libre además del identificador; el identificador es lo que manda y ya es correcto en las variantes.',
  equivalencias: integridad.variantesDeCategoria.map((v) => ({ nombreCanonico: v.canonico, variantes: v.variantes, categoryId: Object.keys(idPorTexto[fold(v.canonico)] ?? {})[0] ?? null, nombreOficialDeLaCategoria: nombreOficial.get(Object.keys(idPorTexto[fold(v.canonico)] ?? {})[0]) ?? null, fichas: v.fichas, decision: 'aprobada', aplicableAlCatalogo: false })), textosSinIdentificador: sinId, aplicable: true });

/* F5 · etiquetas: SOLO a partir de datos existentes (título y descripción de la ficha) */
const sinTags = integridad.sinEtiquetas.ids.length ? productos.filter((p) => !((Array.isArray(p.normalized_tags) && p.normalized_tags.length) || (Array.isArray(p.tags) && p.tags.length))) : [];
const propuestasTags = sinTags.map((p) => { let tags = []; try { tags = extractNormalizedTags({ ...p, specs: p.specs ?? {}, techSheet: p.techSheet ?? '' }); } catch { tags = []; } return { id: p.id, tags: [...new Set(tags)].slice(0, 12), base: 'extraidas_del_titulo_y_la_descripcion' }; });
familia({ id: 'F5-etiquetas', titulo: 'Fichas sin etiquetas normalizadas', estadoDecision: 'aprobada_con_datos_existentes', fichas: sinTags.length, porOrigen: integridad.etiquetasPorOrigen,
  causa: 'El campo real es `normalized_tags` (98 de 136 lo tienen); el diagnóstico anterior miraba `tags`, que el modelo no usa. Las fichas sin etiquetas son las altas mínimas y la importación de Temu.',
  resultado: { conEtiquetasPropuestas: propuestasTags.filter((x) => x.tags.length).length, sinDatosSuficientes: propuestasTags.filter((x) => !x.tags.length).length, nota: 'La heurística local usa título y descripción (la extracción no incluye especificaciones ni ficha técnica): sobre el catálogo completo puede dar más etiquetas. Sin atributos suficientes la ficha queda sin etiquetas; no se inventa ninguna.' }, propuestas: propuestasTags, aplicable: false });

/* F6 · precios: presupuesto por plataforma */
const plan = planPriceRefresh(productos, ahora);
familia({ id: 'F6-precios', titulo: 'Precios pendientes de actualización', estadoDecision: 'plan_preparado_sin_ejecutar', fichas: plan.needRefresh, ids: [],
  causa: 'Sin refresco desde el 7/11: por defecto solo el adaptador de Amazon (tope de 10 intentos al día por coste de ScraperAPI); AliExpress, eBay y Temu son opt-in con programación apagada; las 61 fichas de AliExpress solo tienen la fecha del catálogo (28/10); las 26 incompletas necesitan primero F1.',
  plan: { porFuente: Object.fromEntries(Object.entries(plan.sources).map(([k, v]) => [k, { candidatas: v.candidates, lotes: v.batches.length, tamanoLote: v.batchSize, maxPorDia: v.maxPerDay, presupuesto: v.presupuesto, pago: v.pago, adaptadorDisponible: v.adaptadorDisponible, requiereAutorizacion: v.requiereAutorizacion }])), excluidas: plan.excluded.reduce((a, e) => ((a[e.reason] = (a[e.reason] ?? 0) + 1), a), {}), protecciones: plan.protecciones, camposProtegidos: plan.protectedFields, camposEscribibles: plan.writableFields, lecturasVerificadasMinimas: plan.minVerifiedReadings },
  aplicable: false, nota: 'Plan sin ejecutar: ni ScraperAPI ni ninguna otra llamada de pago, ni programadores, ni credenciales de producción.' });

/* F7 · precios altos: conservar */
familia({ id: 'F7-precios-extremos', titulo: 'Precios altos', estadoDecision: 'conservar', fichas: integridad.preciosExtremos.length, ids: integridad.preciosExtremos.map((x) => x.id), detalle: integridad.preciosExtremos,
  causa: 'No es un defecto: todos son portátiles u ordenadores en la familia Informática, coherentes con su categoría. Se conservan los siete.', aplicable: false });

const informe = { esquema: 'propuestas-reparacion/2', generadoEn: new Date().toISOString(), fichas: productos.length, aplicado: false, resumenCategoriasIndividuales: resumen, familias };
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'propuestas-reparacion.json'), `${JSON.stringify(informe, null, 1)}\n`, { flag: 'wx' });
const md = ['# Propuestas de reparación (nada aplicado)', '', `Fichas analizadas: ${productos.length}`, '', ...familias.flatMap((f) => [`## ${f.id} · ${f.titulo}`, `- Estado: ${f.estadoDecision}`, ...(f.fichas !== undefined ? [`- Fichas: ${f.fichas}`] : []), ...(f.causa ? [`- Causa: ${f.causa}`] : []), ...(f.decisionUnica ? [`- Decisión única: ${f.decisionUnica.pregunta} → ${f.decisionUnica.recomendacion ?? 'sin recomendación'} (${f.decisionUnica.razon})`] : []), ...(f.cambios ?? []).slice(0, 4).map((c) => `- ${c.campo}: ${c.valor ?? '—'} (${c.base ?? ''}, ${c.confianza ?? ''}) · ${typeof c.evidencia === 'string' ? c.evidencia : JSON.stringify(c.evidencia)}`), '']) ].join('\n');
fs.writeFileSync(path.join(out, 'propuestas-reparacion.md'), `${md}\n`, { flag: 'wx' });
console.log(`Familias: ${familias.map((f) => `${f.id}=${f.fichas ?? '-'}`).join(' · ')}`);
