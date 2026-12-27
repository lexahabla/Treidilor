// Falsos positivos REALES del 27/12/2026 (títulos de candidatos de AliExpress escritos aquí como texto). Sin red ni datos de producción.
import test from 'node:test';
import assert from 'node:assert/strict';

const { clasificarProducto, normalizarTexto } = await import('../../src/lib/taxonomia/clasificar.ts');
const { REGLAS_TITULO, reglaDeTitulo } = await import('../../src/lib/taxonomia/reglasTitulo.ts');
const { nodoPorId, TAXONOMIA } = await import('../../src/lib/taxonomia/arbol.ts');
const corta = (r) => r.subcategoriaId?.split('--').pop() ?? null;

test('reglas: cada destino existe, cada regla tiene un solo efecto y ningún id se repite', () => {
  assert.equal(new Set(REGLAS_TITULO.map((r) => r.id)).size, REGLAS_TITULO.length);
  for (const r of REGLAS_TITULO) {
    assert.equal(Boolean(r.destino) + Boolean(r.aviso), 1, r.id);
    if (r.destino) assert.ok(nodoPorId(r.destino), `${r.id}: ${r.destino}`);
    for (const p of r.en ?? []) assert.ok(TAXONOMIA.some((n) => n.id.startsWith(p)), `${r.id}: ${p}`);
  }
});

test('accesorios de móvil y molinillos no se cuentan como teléfonos ni cafeteras', () => {
  const R = (t, sub) => reglaDeTitulo(t, sub)?.destino;
  assert.equal(R('funda de silicona para iphone 17', 'electronica-tecnologia--smartphones-y-telefonos'), 'electronica-tecnologia--accesorios-electronicos');
  assert.equal(R('smartphone 5g con funda incluida', 'electronica-tecnologia--smartphones-y-telefonos'), undefined);
  assert.equal(R('hibrew g5 molinillo de cafe electrico', 'electrodomesticos--cafeteras'), 'electrodomesticos--pequenos-electrodomesticos');
  assert.equal(R('kingrinder k6 molinillo de cafe manual', 'electrodomesticos--cafeteras'), 'hogar-cocina--menaje-y-utensilios');
  assert.equal(R('cafetera espresso con molinillo integrado', 'electrodomesticos--cafeteras'), undefined);
});

test('título que nombra otra subcategoría: se coloca en la suya', () => {
  const casos = [
    ['Secador de uñas, esmalte de uñas en Gel, luz LED UV con 4 temporizadores', 'Secadores', 'accesorios-de-belleza'],
    ['Cortadora de pelo inalámbrica Kemei 2299 para peluquero', 'Cuidado del cabello', 'afeitado-y-depilacion'],
    ['2026 Nuevo Emersongear Invierno -30 Impermeable Saco de Dormir Tipo Momia', null, 'camping'],
    ['Tenda-enrutador inalámbrico AX3000, sistema de malla WiFi6, MX12', null, 'redes-y-conectividad'],
    ['Cámara PTZ 4K 8MP HD Wifi para exteriores 4MP lente Dual', 'Cámara y fotografía', 'domotica'],
    ['Soporte de teléfono para coche para Audi A3 S3 8V soporte de ventilación', null, 'automovil-y-accesorios'],
    ['Guantes de cuero Retro para motocicleta, Guantes protectores Vintage', 'Motociclismo', 'cascos-y-equipamiento-motorista'],
    ['Cortadora de césped eléctrica inalámbrica YOFIDRA, recortadora de césped para jardín', 'Jardinería', 'maquinaria-de-jardin'],
  ];
  for (const [titulo, categoriaOrigen, sub] of casos) {
    const r = clasificarProducto({ titulo, categoriaOrigen });
    assert.equal(corta(r), sub, `${titulo}: ${r.motivo}`);
    assert.ok(r.subcategoriaId.startsWith(`${r.categoriaId}--`), 'la raíz acompaña a la subcategoría');
  }
});

test('piezas, consumibles, mayoristas y material ajeno: a revisión humana', () => {
  for (const [titulo, motivo] of [
    ['BATERIA LIP1522 PARA MANDO SONY PLAYSTATION 4, PS4, 1000 mAh', /recambio_o_accesorio/],
    ['BitFunx-carcasa de plástico de repuesto, carcasa translúcida para consola Nintendo 64', /recambio_o_accesorio/],
    ['Funda para Tablet Lenovo LEGION Y700 de 1.ª, 2.ª, 3.ª', /recambio_o_accesorio/],
    ['Batería para bicicleta eléctrica de 72v 2000w 40ah', /recambio_o_accesorio/],
    ['OEM ODM Personalizado Pala de Tenis de Fibra de Carbono 3K 12K 18K Raqueta de Pádel', /mayorista/],
    ['Batería recargable de iones de litio 18650 LG HG2 3,7 V 3000 mAh para taladro', /bateria_o_celda_suelta|recambio/],
    ['Calentador eléctrico Industrial portátil de 3000W, termostato', /uso_industrial/],
    ['Freidora de aire para horno, sensor de temperatura NTC, sonda de temperatura 100K', /componente_de_reparacion|recambio/],
    ['Caja de Plástico para Almacenamiento Seguro de Municiones', /material_de_armas/],
  ]) {
    const r = clasificarProducto({ titulo });
    assert.equal(r.confianza, 'dudosa', `${titulo}: ${r.motivo}`);
    assert.match(r.motivo, motivo, titulo);
  }
});

test('los productos de verdad no reciben aviso', () => {
  for (const titulo of [
    'Tablet Android 11 pulgadas 8GB 256GB con funda y teclado', 'Consola de Videojuegos Retro portátil con batería de 3000 mAh', 'Amoladora Angular Inalámbrica con 2 baterías de litio y disco de corte',
    'Bicicleta eléctrica plegable 250W batería 36V', 'Patinete eléctrico Segway Ninebot con cargador', 'Fregona giratoria con cubo y cabezal de repuesto', 'Soporte ajustable y plegable para portátiles de aluminio',
    'Oral-B iO 2 cepillo de dientes eléctrico con 2 cabezales de repuesto', 'Secador de pelo iónico 2200 W', 'Batería Moto YTX12-BS GEL', 'Auriculares Bluetooth 5.3 inalámbricos con micrófono', 'Pistola de masaje con 6 cabezales',
  ]) {
    const r = clasificarProducto({ titulo });
    assert.notEqual(r.confianza, 'dudosa', `${titulo}: ${r.motivo}`);
  }
});

test('un aviso gana a un destino y sin título no hay regla', () => {
  assert.ok(reglaDeTitulo(normalizarTexto('Cámara falsa simulada de seguridad wifi'), 'electronica-tecnologia--fotografia-y-video').aviso);
  assert.equal(reglaDeTitulo('', null), null);
});
