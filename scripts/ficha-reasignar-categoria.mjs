#!/usr/bin/env node
/**
 * Reasigna UNA ficha a una categoría RAÍZ aprobada, con simulación por defecto y reversión exacta. Reutiliza la creación con id estable
 * y la asignación optimista y atómica existentes (automationCatalogWrite). No crea subcategorías: una ficha aislada no las justifica.
 *
 *   node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/ficha-reasignar-categoria.mjs \
 *     --datos <carpeta> --producto <id> --titulo <texto que debe contener> --desde <category_id actual> --raiz <id aprobado> [--aplicar]
 *   … --datos <carpeta> --revertir <reversion.json>
 *
 * En producción se ejecuta DENTRO del contenedor de la web con `-u 1000:1000`.
 */
import fs from 'node:fs';
import path from 'node:path';

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const salir = (codigo, texto) => { console.error(texto); process.exit(codigo); };
const datos = arg('datos');
if (!datos || !fs.existsSync(path.join(datos, 'products.json'))) salir(2, 'Uso: --datos <carpeta con products.json y categories.json>');
process.env.TRADYLOR_DATA_DIR = path.resolve(datos);
const salida = path.join(path.resolve(datos), 'correcciones-categoria');
const CLIENTE = 'correccion-ficha';
const CAMPOS = ['category', 'category_id', 'subcategory_id'];
const leer = () => JSON.parse(fs.readFileSync(path.join(datos, 'products.json'), 'utf8'));
const foto = (p) => Object.fromEntries(CAMPOS.filter((k) => k in p).map((k) => [k, p[k]]));
const escribirAtomico = (f, texto) => { const tmp = `${f}.tmp-${process.pid}`; fs.writeFileSync(tmp, texto); fs.renameSync(tmp, f); };

const revertir = arg('revertir');
if (revertir) {
  const r = JSON.parse(fs.readFileSync(revertir, 'utf8'));
  const productos = leer();
  const p = productos.find((x) => x.id === r.productId);
  if (!p) salir(3, 'La ficha ya no existe: no se ha escrito nada.');
  if (JSON.stringify(foto(p)) !== JSON.stringify(r.despues)) salir(4, 'La ficha ha cambiado después de la corrección: no se pisa.');
  for (const k of CAMPOS) { if (k in r.antes) p[k] = r.antes[k]; else delete p[k]; }
  escribirAtomico(path.join(datos, 'products.json'), JSON.stringify(productos, null, 2));
  console.log(`REVERTIDA ${r.productId} → ${JSON.stringify(r.antes)}. La categoría raíz creada se conserva (oculta si queda vacía).`);
  process.exit(0);
}

const [producto, titulo, desde, destino] = ['producto', 'titulo', 'desde', 'raiz'].map(arg);
if (!producto || !titulo || !desde || !destino) salir(2, 'Faltan --producto, --titulo, --desde o --raiz.');
const { RAICES_APROBADAS, nodoPorId } = await import('../src/lib/taxonomia/arbol.ts');
const { clasificarProducto } = await import('../src/lib/taxonomia/clasificar.ts');
const { getCategories } = await import('../src/lib/categories.ts');
const { crearCategoriaAutomatizada, asignarCategoriasAutomatizado } = await import('../src/lib/automationCatalogWrite.ts');
if (!RAICES_APROBADAS.includes(destino)) salir(2, `«${destino}» no es una raíz aprobada.`);
const ficha = leer().find((x) => x.id === producto);
if (!ficha) salir(3, 'No existe esa ficha.');
if (!String(ficha.title).toLowerCase().includes(titulo.toLowerCase())) salir(3, `El título no contiene «${titulo}»: no es la ficha esperada.`);
if (ficha.category_id !== desde) salir(4, `La ficha está en «${ficha.category_id}», no en «${desde}»: no se toca.`);
const evidencia = clasificarProducto({ titulo: ficha.title });
if (evidencia.categoriaId !== destino) salir(5, `El clasificador no respalda «${destino}» por el título (${evidencia.categoriaId ?? 'sin categoría'}).`);
console.log(`PLAN «${ficha.title}»: ${desde}${ficha.subcategory_id ? ` / ${ficha.subcategory_id}` : ''} → ${destino}. Evidencia: ${evidencia.motivo}`);
if (!process.argv.includes('--aplicar')) { console.log('SIMULACION: no se ha escrito nada.'); process.exit(0); }

const marca = new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15);
fs.mkdirSync(salida, { recursive: true });
for (const f of ['products.json', 'categories.json']) fs.copyFileSync(path.join(datos, f), path.join(salida, `${marca}-antes-${f}`));
const antes = foto(ficha);
if (!getCategories().some((c) => c.id === destino)) {
  const r = crearCategoriaAutomatizada({ nombre: nodoPorId(destino).nombre, padre: null, id: destino, clave: `corr-crear-${marca}` }, CLIENTE);
  if (!r.ok || r.categoria.id !== destino) salir(6, `No se pudo crear la raíz «${destino}»: ${r.message ?? r.categoria?.id}. No se ha reasignado nada.`);
}
const r = asignarCategoriasAutomatizado({ asignaciones: [{ productId: producto, categoryId: destino, antes: { category_id: desde } }], clave: `corr-asignar-${marca}` }, CLIENTE);
if (!r.ok || r.aplicadas.length !== 1) salir(6, `No se reasignó: ${r.message ?? JSON.stringify(r.omitidas)}`);
const despues = foto(leer().find((x) => x.id === producto));
const ruta = path.join(salida, `reversion-${marca}.json`);
fs.writeFileSync(ruta, JSON.stringify({ productId: producto, antes, despues }, null, 2));
console.log(`APLICADO ${JSON.stringify(despues)}\nREVERSION ${ruta}`);
