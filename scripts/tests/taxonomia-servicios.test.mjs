// Filtro «servicios que no son productos» (Equipo C · ronda 2). Títulos REALES de la investigación del 30/11/2026
// (research-sources.director.jsonl, escritos aquí como texto) y títulos SINTÉTICOS de los huecos Motor/Jardín.
// Sin red ni IA.
import test from 'node:test';
import assert from 'node:assert/strict';

const { clasificarProducto } = await import('../../src/lib/taxonomia/clasificar.ts');
const clas = (titulo) => clasificarProducto({ titulo });
const esServicio = (titulo) => {
  const r = clas(titulo);
  assert.equal(r.categoriaId, null, `${titulo}: ${r.motivo}`);
  assert.equal(r.confianza, 'sin_clasificar', titulo);
  assert.match(r.motivo, /fuera_de_taxonomia: servicios-no-producto/, titulo);
};

test('investigación real «hogar»: seguros, Seguridad Social, inmobiliaria y telecomunicaciones → servicio, no producto', () => {
  for (const t of [
    'Opiniones sobre seguros de hogar: qu dicen los usuarios?',
    'Seguros de Hogar: compara y ahorra en tu seguro',
    'Preguntas Frecuentes del Seguro de Hogar',
    'Mejores páginas para comprar casa en España',
    'Buenos sitios para comprar una casa a buen precio en España? : r/askspain',
    'Web de la Seguridad Social Revista MAR Tu Seguridad Social ISMARINA Publicaciones',
    'El sistema RED facilita la comunicación entre entidades y Seguridad Social',
    'Asesoría de telecomunicaciones gratuita: fibra y móvil sin complicaciones',
  ]) esServicio(t);
});

test('huecos Motor y Jardín: seguros de vehículo e inmuebles ya no caen en Motociclismo, Piscinas o Climatización', () => {
  for (const t of [
    'Seguro de moto barato: compara precios',
    'Seguros de coche a todo riesgo',
    'Seguro de patinete eléctrico obligatorio',
    'Seguro de bicicleta para ciclistas',
    'Pisos en venta con piscina en Marbella',
    'Comprar casa con terraza en Valencia',
    'Alquiler de pisos amueblados con aire acondicionado',
    'Régimen de empleadas del hogar en la Seguridad Social',
    'Agencia inmobiliaria en Madrid',
  ]) esServicio(t);
});

test('los productos reales de esas ramas siguen clasificándose donde deben', () => {
  for (const [t, sub] of [
    ['Casco moto integral con doble visera', 'motor-movilidad--cascos-y-equipamiento-motorista'],
    ['Patinete eléctrico Xiaomi 4 Pro', 'motor-movilidad--patinetes-electricos'],
    ['Piscina desmontable Intex 300x200', 'jardin-bricolaje-herramientas--piscinas'],
    ['Aire acondicionado portátil 9000 BTU', 'electrodomesticos--climatizacion'],
    ['Luz bicicleta delantera USB recargable', 'deportes-outdoor--ciclismo-y-btt'],
    ['Lámpara LED de pinza Baseus', 'hogar-cocina--iluminacion'],
    ['Cable de fibra óptica HDMI 10 m', 'electronica-tecnologia--accesorios-electronicos'],
    ['Aspiradora sin cable para el hogar', 'electrodomesticos--aspiradoras'],
  ]) {
    const r = clas(t);
    assert.equal(r.subcategoriaId, sub, `${t}: ${r.motivo}`);
    assert.notEqual(r.confianza, 'sin_clasificar', t);
  }
});
