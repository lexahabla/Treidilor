#!/usr/bin/env node
/**
 * TREIDILOR — DEMOSTRACIÓN DE LA COBERTURA (solo lectura sobre una COPIA de los datos; sin red, sin IA, no escribe en los datos)
 *   node --experimental-transform-types --no-warnings --import ./scripts/register-ts.mjs scripts/cobertura-demostrar.mjs \
 *        --datos <carpeta> --salida <archivo.json> [--objetivo 30] [--ahora ISO]
 *
 * No calcula nada con reglas propias: usa `calcularCobertura`, `evaluarElegibilidad`, `veredictoDe`, `motivosPublicacion` y el catálogo
 * público de la web. Sólo cruza sus resultados, comprueba que las sumas cuadran y dice cuánto déficit taparía la reserva ya descargada.
 * `EBAY_CAMPAIGN_ID` debe estar en el entorno para evaluar la atribución de eBay (en producción existe).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const origen = arg('datos'); const salida = arg('salida'); const META = Number(arg('objetivo') ?? 30);
if (!origen || !salida || !(META > 0)) { console.error('Uso: --datos <carpeta> --salida <archivo.json> [--objetivo 30] [--ahora ISO]'); process.exit(2); }
const ahora = arg('ahora') ? new Date(arg('ahora')) : new Date();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-cobertura-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
// Sólo los archivos del catálogo: nunca usuarios ni credenciales, que viven en la misma carpeta.
const NECESARIOS = /^(?:products|categories|affiliate-catalog|aliexpress-catalog|catalog-sort|abastecimiento-[a-z]+|deleted-[a-z-]+)\.json$/;
for (const f of fs.readdirSync(origen)) if (NECESARIOS.test(f)) fs.copyFileSync(path.join(origen, f), path.join(tmp, f));
process.env.TRADYLOR_DATA_DIR = process.env.DATA_DIR = tmp;

const { calcularCobertura } = await import('../src/lib/abastecimiento/cobertura.ts');
const { cargarPolitica, motivosPublicacion } = await import('../src/lib/abastecimiento/politica.ts');
const { veredictoDe } = await import('../src/lib/abastecimiento/veredicto.ts');
const { evaluarElegibilidad, resumirExclusiones } = await import('../src/lib/comercial/elegibilidad.ts');
const { TAXONOMIA, RAICES_APROBADAS, FUERA_DE_TAXONOMIA, CATEGORIAS_LEGADO, rutaDe, nodoPorId } = await import('../src/lib/taxonomia/arbol.ts');
const { terminosPara } = await import('../src/lib/taxonomia/busquedas.ts');
const { idEnArbol } = await import('../src/lib/categoriasComerciales.ts');
const { getCategories } = await import('../src/lib/categories.ts');
const { getCatalogProducts } = await import('../src/lib/catalog.ts');
const { readProductsFromFile } = await import('../src/lib/productStore.ts');
const { detectNetworkId } = await import('../src/lib/productNetwork.ts');

const leer = (f) => { try { return JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8')); } catch { return null; } };
const contar = (l, f) => l.reduce((o, x) => { const k = f(x) ?? 'sin dato'; o[k] = (o[k] ?? 0) + 1; return o; }, {});
const suma = (l, f) => l.reduce((a, x) => a + f(x), 0);

const politica = cargarPolitica().politica;
const bruto = leer('abastecimiento-candidatos.json');
const candidatos = Array.isArray(bruto) ? bruto : bruto?.candidatos ?? [];
const objetivos = { porDefecto: { validos: META, vendedores: 2 }, porSubcategoria: {} };
const cob = calcularCobertura({ politica, candidatos, objetivos, ahora });
const filas = cob.subcategorias;
const fallos = [];
const cuadra = (nombre, a, b) => { if (a !== b) fallos.push(`${nombre}: ${a} ≠ ${b}`); return a === b; };

/* 1 · Taxonomía */
const web = getCategories();
const subWeb = web.filter((c) => c.parentId);
const enArbol = new Set(subWeb.map((c) => idEnArbol(c.id)).filter((id) => nodoPorId(id)?.nivel === 2));
const n2 = TAXONOMIA.filter((n) => n.nivel === 2);
const taxonomia = {
  raices: { aprobadas: RAICES_APROBADAS.length, enLaWeb: web.filter((c) => !c.parentId).length },
  arbol: { nivel2: n2.length, nivel3: TAXONOMIA.filter((n) => n.nivel === 3).length, porRaiz: contar(n2, (n) => n.padre) },
  web: { subcategorias: subWeb.length, visibles: filas.filter((f) => f.visible).length, delArbol: enArbol.size, ajenasAlArbol: subWeb.filter((c) => nodoPorId(idEnArbol(c.id))?.nivel !== 2).map((c) => c.id) },
  soloEnElArbol: filas.filter((f) => !f.existe).map((f) => f.id),
  nombresRepetidos: Object.entries(contar(n2, (n) => n.nombre.toLowerCase())).filter(([, n]) => n > 1).map(([k]) => k),
  sinNombrePublico: filas.filter((f) => !f.nombrePedido).map((f) => f.id),
  temasExcluidos: FUERA_DE_TAXONOMIA.map((t) => t.id), historicas: CATEGORIAS_LEGADO.length,
  sinFichas: filas.filter((f) => !f.fichas).length, sinValidos: filas.filter((f) => !f.validos).length,
  conTerminosAmazon: filas.filter((f) => terminosPara('amazon', f.id).length).length,
  conBusquedas: filas.filter((f) => f.terminosBusqueda > 0).length,
};
cuadra('subcategorías del árbol = en la web + sólo en el árbol', n2.length, enArbol.size + taxonomia.soloEnElArbol.length);

/* 2 · Fichas */
const P = readProductsFromFile();
const activas = P.filter((p) => !p.retirado);
const publicas = new Set(getCatalogProducts().map((p) => p.id));
const validas = activas.filter((p) => evaluarElegibilidad(p, ahora).elegible);
const conSub = (p) => nodoPorId(rutaDe(idEnArbol(String(p.subcategory_id ?? '')))[1]?.id)?.nivel === 2;
const fichas = {
  total: P.length, retiradas: P.length - activas.length, publicas: publicas.size, ocultas: activas.filter((p) => !publicas.has(p.id)).length,
  sinSubcategoria: activas.filter((p) => !conSub(p)).length,
  validas: validas.length, validasSinSubcategoria: validas.filter((p) => !conSub(p)).length, validasOcultas: validas.filter((p) => !publicas.has(p.id)).length,
  validasUnicasEnSubcategoria: suma(filas, (f) => f.validos),
  validasRepetidas: validas.filter(conSub).length - suma(filas, (f) => f.validos),
  porRed: Object.fromEntries(Object.keys(contar(activas, (p) => detectNetworkId(p) || 'sin red')).map((r) => {
    const l = activas.filter((p) => (detectNetworkId(p) || 'sin red') === r);
    return [r, { fichas: l.length, publicas: l.filter((p) => publicas.has(p.id)).length, validas: l.filter((p) => evaluarElegibilidad(p, ahora).elegible).length, motivos: resumirExclusiones(l, ahora).motivos }];
  })),
};
cuadra('fichas = retiradas + públicas + ocultas', fichas.total, fichas.retiradas + fichas.publicas + fichas.ocultas);

/* 3 · Déficit: Σ max(0, meta − v) = meta·n − Σ min(meta, v) */
const deficitDe = (l) => {
  const directo = suma(l, (f) => Math.max(0, META - f.validos)); const cubierto = suma(l, (f) => Math.min(META, f.validos));
  cuadra(`déficit de ${l.length}`, directo, META * l.length - cubierto);
  return { subcategorias: l.length, necesario: META * l.length, validos: suma(l, (f) => f.validos), cuentan: cubierto, sobran: suma(l, (f) => Math.max(0, f.validos - META)), deficit: directo, completas: l.filter((f) => f.validos >= META).length };
};
const deficit = { arbol: deficitDe(filas), web: deficitDe(filas.filter((f) => f.existe)), visibles: deficitDe(filas.filter((f) => f.visible)) };

/* 4 · Reserva ya descargada: cuánto déficit taparía sin buscar nada más */
const sub2 = (c) => rutaDe(c.clasificacion?.subcategoriaId ?? '')[1]?.id ?? null;
const v = candidatos.map((c) => ({ c, sub: sub2(c), ...veredictoDe(c, politica, ahora), publicable: !motivosPublicacion(politica, c, ahora).length }));
const porSub = new Map(filas.map((f) => [f.id, []]));
for (const x of v) porSub.get(x.sub)?.push(x);
const tapa = (sirve) => {
  const l = filas.map((f) => ({ f, falta: Math.max(0, META - f.validos), hay: new Set(porSub.get(f.id).filter(sirve).map((x) => x.c.clave)).size }));
  return { candidatos: suma(l, (x) => x.hay), cubren: suma(l, (x) => Math.min(x.falta, x.hay)), deficitRestante: suma(l, (x) => Math.max(0, x.falta - x.hay)),
    subcategoriasConAlguno: l.filter((x) => x.hay).length, completas: l.filter((x) => x.falta <= x.hay).length };
};
const admisible = (x) => x.veredicto === 'admisible';
const reserva = {
  enCache: (leer('affiliate-catalog.json')?.products ?? leer('affiliate-catalog.json') ?? []).length, evaluados: candidatos.length, generadoEn: bruto?.generadoEn ?? null,
  porVeredicto: contar(v, (x) => x.veredicto), porRed: Object.fromEntries(Object.keys(contar(candidatos, (c) => c.red)).map((r) => [r, contar(v.filter((x) => x.c.red === r), (x) => x.veredicto)])),
  motivos: Object.fromEntries(['revision', 'rechazado', 'caducado'].map((k) => [k, Object.fromEntries(Object.entries(contar(v.filter((x) => x.veredicto === k).flatMap((x) => x.motivos.map((m) => ({ m: m.split(':')[0] }))), (x) => x.m)).sort((a, b) => b[1] - a[1]).slice(0, 12))])),
  porConfianza: contar(v.filter(admisible), (x) => x.c.clasificacion?.confianza),
  sincronizacion: contar(v, (x) => String(x.c.origen?.sincronizadoEn ?? '').slice(0, 10)),
  bloqueoDePublicacion: contar(v.filter(admisible).flatMap((x) => motivosPublicacion(politica, x.c, ahora)), (m) => m),
  escenarios: {
    publicablesYa: tapa((x) => admisible(x) && x.publicable),
    admisibles: tapa(admisible),
    admisiblesConfianzaSegura: tapa((x) => admisible(x) && x.c.clasificacion?.confianza === 'segura'),
    admisiblesYCaducados: tapa((x) => admisible(x) || x.veredicto === 'caducado'),
    masRevisionHumana: tapa((x) => admisible(x) || x.veredicto === 'caducado' || x.veredicto === 'revision'),
  },
};
const matriz = filas.map((f) => ({ raiz: f.raizId, id: f.id, nombre: f.nombre, enWeb: f.existe, visible: f.visible, fichas: f.fichas, validos: f.validos, vendedores: f.vendedores, porRed: f.porRed, falta: Math.max(0, META - f.validos),
  candidatos: contar(porSub.get(f.id), (x) => x.veredicto), motivoPrincipal: Object.entries(f.candidatos.motivos).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
  quedaria: Math.max(0, META - f.validos - f.candidatos.admisibles), terminosAliExpress: f.terminosBusqueda, terminosAmazon: terminosPara('amazon', f.id).length }));

const informe = { ahora: ahora.toISOString(), objetivo: META, comprobaciones: fallos.length ? fallos : 'todas las sumas cuadran', taxonomia, fichas, deficit, reserva, matriz };
fs.writeFileSync(salida, JSON.stringify(informe, null, 1));
console.log(JSON.stringify({ ...informe, matriz: `${matriz.length} filas en ${salida}` }, null, 1));
process.exit(fallos.length ? 1 : 0);
