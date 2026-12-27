// Simula la migración de las fichas antiguas de Amazon sobre una COPIA de los datos. No escribe en los datos ni usa la red.
// Uso: node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/amazon/migracion-simulada.mjs <carpeta de datos> [salida.json]
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const [carpeta, salida] = process.argv.slice(2);
if (!carpeta) { console.error('Falta la carpeta de datos.'); process.exit(1); }
process.env.TRADYLOR_DATA_DIR = process.env.DATA_DIR = path.resolve(carpeta);
const { analizar, apartar, reponer } = await import('../../src/lib/networks/amazon/migracion.ts');
const { esAmazonRestringido } = await import('../../src/lib/amazonCumplimiento.ts');
const { vistaPublica } = await import('../../src/lib/amazonVistaPublica.ts');
const { buildPurchaseUrl } = await import('../../src/lib/purchaseUrl.ts');
const leer = (f) => JSON.parse(fs.readFileSync(path.join(carpeta, f), 'utf8'));
const productos = leer('products.json'), categorias = leer('categories.json');
const amazon = productos.filter(esAmazonRestringido);
let identicas = 0, mismaVista = 0; const distintas = {};
const filas = amazon.map((p) => {
  const c = apartar(p), vuelta = reponer(c.ficha, c);
  assert.equal(JSON.stringify(vuelta), JSON.stringify(p), p.id); identicas += 1;
  // Lo que ve el público antes y después: debe ser lo mismo, porque nada de lo apartado se enseña hoy.
  const [a, b] = [vistaPublica(p), vistaPublica(c.ficha)].map((v) => ({ titulo: v.title, descripcion: v.description, precioOculto: v.precioOculto, precio: v.price, enlace: v.affiliateUrl, categoria: v.category, sub: v.subcategory_id, pros: v.pros, cons: v.cons, veredicto: v.verdict, tecnica: v.techSheet, caracteristicas: v.specs ?? null, insignia: v.badge ?? null, valoracion: v.rating ?? null, entrega: v.fulfillmentProvider ?? null }));
  const d = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])); if (!d.length) mismaVista += 1; for (const k of d) distintas[k] = (distintas[k] ?? 0) + 1;
  const sale = new URL(buildPurchaseUrl(p)), igual = sale.href === new URL(buildPurchaseUrl(c.ficha)).href;
  return { ...analizar(p, productos, categorias), etiquetaAlSalir: sale.searchParams.getAll('tag').join(), salidaIgual: igual, cambiaEnPublico: d };
});
const contar = (f) => filas.reduce((n, x) => { const k = String(f(x)); n[k] = (n[k] ?? 0) + 1; return n; }, {});
const bytes = (l) => Buffer.byteLength(JSON.stringify(l));
const resumen = {
  fichas: filas.length, publicadas: filas.filter((x) => x.publicada).length, procedencia: contar((x) => x.procedencia), asinValido: filas.filter((x) => x.asin).length, conDuplicada: filas.filter((x) => x.duplicadas.length).length,
  salenConEtiqueta: contar((x) => x.etiquetaAlSalir || 'ninguna'), mismaSalida: filas.filter((x) => x.salidaIgual).length,
  enlaceValido: filas.filter((x) => x.enlace.valido).length, etiqueta: contar((x) => x.enlace.etiqueta ?? 'sin etiqueta guardada'), atribucionDeLaApi: filas.filter((x) => x.enlace.atribucionDeLaApi).length, categoria: contar((x) => x.categoria),
  seRepiteIdentica: identicas, mismaVistaPublica: mismaVista, cambiosEnPublico: distintas, kilobytes: { antes: Math.round(bytes(amazon) / 1024), despues: Math.round(bytes(amazon.map((p) => apartar(p).ficha)) / 1024) },
};
console.log(JSON.stringify(resumen, null, 1));
if (salida) fs.writeFileSync(salida, JSON.stringify({ resumen, filas }, null, 1));
