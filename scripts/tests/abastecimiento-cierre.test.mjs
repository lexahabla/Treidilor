// CIERRE DEL BUILD DE ABASTECIMIENTO (30/11/2026): ids ESTABLES de categoría, redirecciones 301 reversibles de las 11 antiguas,
// reglas de clasificación por producto real (mochilas de trekking, alforjas, bolsas de herramientas; moda y servicios fuera),
// atribución afiliada verificable para la autopublicación y migración V2 con reversión exacta que conserva cambios posteriores.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setupIsolatedData } from './_helpers.mjs';

const dir = setupIsolatedData('treidilor-abast-cierre-');
fs.writeFileSync(path.join(dir, 'categories.json'), JSON.stringify([{ id: 'informatica', name: 'Informática', slug: 'informatica', icon: '💻', keywords: [], parentId: null }]));
const C = await import('../../src/lib/categories.ts');
const R = await import('../../src/lib/taxonomia/redirecciones.ts');
const { clasificarProducto } = await import('../../src/lib/taxonomia/clasificar.ts');
const { atribucionVerificada } = await import('../../src/lib/abastecimiento/politica.ts');

test('createCategory: id ESTABLE explícito (formato, rama, unicidad) y comportamiento anterior intacto sin id', () => {
  C.invalidateCategoriesCache();
  const raiz = C.createCategory({ name: 'Electrónica y tecnología', id: 'electronica-tecnologia' }); assert.equal(raiz.ok, true); assert.equal(raiz.category.id, 'electronica-tecnologia');
  assert.equal(C.createCategory({ name: 'Tablets', parentId: 'electronica-tecnologia', id: 'electronica-tecnologia--tablets' }).category.id, 'electronica-tecnologia--tablets');
  assert.equal(C.createCategory({ name: 'Otra', id: 'electronica-tecnologia' }).ok, false, 'un id existente no se reutiliza');
  assert.equal(C.createCategory({ name: 'Mal', id: 'Con Mayúsculas' }).ok, false);
  assert.equal(C.createCategory({ name: 'Raíz con doble guion', id: 'a--b' }).ok, false);
  assert.equal(C.createCategory({ name: 'Sub fuera de rama', parentId: 'electronica-tecnologia', id: 'otra--sub' }).ok, false);
  const sinId = C.createCategory({ name: 'Electrodomésticos' }); assert.equal(sinId.ok, true); assert.equal(sinId.category.id, 'electrodomesticos', 'sin id: se deriva del nombre como siempre');
  // renombrar no cambia el id
  assert.equal(C.getCategoryById('electronica-tecnologia').name, 'Electrónica y tecnología');
});

test('redirecciones: solo activas, sin autorredirección ni cadenas/ciclos, solo si la antigua quedó vacía y el destino tiene fichas; conserva el resto de la URL', () => {
  const { mapa, descartadas } = R.validarMapa({ version: 1, entradas: [
    { desde: 'informatica', hacia: 'electronica-tecnologia', activa: true }, { desde: 'sonido', hacia: 'sonido', activa: true },
    { desde: 'a', hacia: 'b', activa: true }, { desde: 'b', hacia: 'a', activa: true }, { desde: 'gaming', hacia: 'electronica-tecnologia--gaming', activa: false }] });
  assert.deepEqual([...mapa], [['informatica', 'electronica-tecnologia']]); assert.deepEqual(descartadas.map((x) => x.motivo).sort(), ['autorredireccion', 'cadena_o_ciclo', 'cadena_o_ciclo']);
  const existe = (id) => ['electronica-tecnologia', 'informatica'].includes(id); let fichas = { informatica: 0, 'electronica-tecnologia': 34 };
  const f = (id) => fichas[id] ?? 0;
  assert.equal(R.destinoRedireccion(new URL('https://t.es/?category=informatica&sort=precio'), mapa, existe, f), '/?sort=precio&category=electronica-tecnologia');
  assert.equal(R.destinoRedireccion(new URL('https://t.es/catalogo?category=informatica'), mapa, existe, f), '/catalogo?category=electronica-tecnologia');
  assert.equal(R.destinoRedireccion(new URL('https://t.es/producto/x?category=informatica'), mapa, existe, f), null, 'fichas y otras rutas nunca');
  fichas = { informatica: 2, 'electronica-tecnologia': 34 }; assert.equal(R.destinoRedireccion(new URL('https://t.es/?category=informatica'), mapa, existe, f), null, 'no se redirige mientras la antigua tenga fichas');
  fichas = { informatica: 0, 'electronica-tecnologia': 0 }; assert.equal(R.destinoRedireccion(new URL('https://t.es/?category=informatica'), mapa, existe, f), null, 'nunca hacia una categoría vacía');
  assert.equal(R.cargarRedirecciones().size, 0, 'sin archivo no se redirige nada');
});

test('clasificación por PRODUCTO REAL: mochilas de trekking, alforjas y bolsas de herramientas dentro; moda, seguros y empleo fuera; «para el hogar» no excluye', () => {
  const cat = (t) => clasificarProducto({ titulo: t });
  assert.equal(cat('Mochila de trekking 40L impermeable').categoriaId, 'deportes-outdoor');
  assert.equal(cat('Alforjas para moto 2x20L').categoriaId, 'motor-movilidad');
  assert.equal(cat('Bolsa de herramientas de lona 16 bolsillos').categoriaId, 'jardin-bricolaje-herramientas');
  for (const t of ['Bolso de mano mujer piel', 'Seguro de hogar barato', 'Empleada de hogar por horas']) { const r = cat(t); assert.equal(r.categoriaId, null, t); assert.match(r.motivo, /fuera_de_taxonomia/); }
  assert.equal(cat('Aspiradora sin cable para el hogar').categoriaId, 'electrodomesticos');
});

test('atribución afiliada VERIFICABLE: eBay solo con EBAY_CAMPAIGN_ID; AliExpress s.click; un enlace sin seguimiento no se autopublica', () => {
  const ebay = { red: 'ebay', enlaceAfiliado: 'https://www.ebay.es/itm/123456789012?mkmk=5338000000' };
  delete process.env.EBAY_CAMPAIGN_ID; assert.equal(atribucionVerificada(ebay), false, 'sin campaña configurada no hay comisión verificable');
  process.env.EBAY_CAMPAIGN_ID = '5338000000'; assert.equal(atribucionVerificada(ebay), true); delete process.env.EBAY_CAMPAIGN_ID;
  assert.equal(atribucionVerificada({ red: 'aliexpress', enlaceAfiliado: 'https://s.click.aliexpress.com/e/_abc' }), true);
  assert.equal(atribucionVerificada({ red: 'aliexpress', enlaceAfiliado: 'https://es.aliexpress.com/item/1005.html' }), false);
  assert.equal(atribucionVerificada({ red: 'amazon', enlaceAfiliado: null }), false);
});

test('migración V2 (script): simulación sin escribir; aplicar crea ids estables y traslada; revertir deja las fichas EXACTAS y conserva cambios posteriores', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'treidilor-v2-')); const RAIZ = path.resolve(import.meta.dirname, '..', '..');
  const productos = [
    { id: 'p1', title: 'Portátil ASUS Vivobook 16 16GB RAM 512GB SSD', category: 'Informática', category_id: 'informatica', price: 700, affiliateUrl: 'https://www.amazon.es/dp/B0X?tag=t-21', image: 'x' },
    { id: 'p2', title: 'Cable USB-C Toocki 100W carga rápida', category: '', price: 9, affiliateUrl: 'https://s.click.aliexpress.com/e/_x', image: 'x' },
    { id: 'p3', title: 'Gafas de sol inteligentes Bluetooth con auriculares', category: 'Sonido', category_id: 'sonido', price: 30, affiliateUrl: 'https://s.click.aliexpress.com/e/_y', image: 'x' },
  ];
  fs.writeFileSync(path.join(d, 'products.json'), JSON.stringify(productos, null, 2));
  fs.writeFileSync(path.join(d, 'categories.json'), JSON.stringify([{ id: 'informatica', name: 'Informática', slug: 'informatica', icon: '💻', keywords: [], parentId: null }, { id: 'sonido', name: 'Sonido', slug: 'sonido', icon: '🎧', keywords: [], parentId: null }]));
  const correr = (...a) => spawnSync(process.execPath, ['--experimental-transform-types', '--import', './scripts/register-ts.mjs', 'scripts/categorias-migrar.mjs', '--datos', d, ...a], { cwd: RAIZ, encoding: 'utf8' });
  const original = fs.readFileSync(path.join(d, 'products.json'), 'utf8');
  let r = correr(); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /SIMULACION/); assert.equal(fs.readFileSync(path.join(d, 'products.json'), 'utf8'), original);
  r = correr('--aplicar'); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /APLICADO/);
  const tras = JSON.parse(fs.readFileSync(path.join(d, 'products.json'), 'utf8'));
  assert.equal(tras.find((p) => p.id === 'p1').category_id, 'electronica-tecnologia'); assert.equal(tras.find((p) => p.id === 'p3').category_id, 'sonido', 'la dudosa no se toca');
  assert.ok(JSON.parse(fs.readFileSync(path.join(d, 'categories.json'), 'utf8')).some((c) => c.id === 'electronica-tecnologia'), 'id estable, no «electronica-y-tecnologia»');
  // cambio legítimo posterior sobre p2
  tras.find((p) => p.id === 'p2').subcategory_id = 'electronica-tecnologia--tablets'; fs.writeFileSync(path.join(d, 'products.json'), JSON.stringify(tras, null, 2));
  const rev = fs.readdirSync(path.join(d, 'migracion-categorias')).find((f) => f.startsWith('reversion-'));
  r = correr('--revertir', path.join(d, 'migracion-categorias', rev)); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /conservadas por cambios posteriores 1/);
  const fin = JSON.parse(fs.readFileSync(path.join(d, 'products.json'), 'utf8')); const orig = JSON.parse(original);
  assert.deepEqual(fin.find((p) => p.id === 'p1'), orig.find((p) => p.id === 'p1'), 'restaurada byte a byte');
  assert.equal(fin.find((p) => p.id === 'p2').subcategory_id, 'electronica-tecnologia--tablets', 'el cambio posterior se conserva');
  assert.ok(JSON.parse(fs.readFileSync(path.join(d, 'categorias-redirecciones.json'), 'utf8')).entradas.every((e) => !e.activa), 'redirecciones desactivadas');
  fs.rmSync(d, { recursive: true, force: true });
});
