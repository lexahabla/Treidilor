// Clasificador determinista de la taxonomía (Grupo 1) con títulos REALES de los catálogos de producción
// (copias del 30/11/2026, escritos aquí como texto: la prueba no lee datos de producción). Sin red ni IA.
import test from 'node:test';
import assert from 'node:assert/strict';

const { clasificarProducto, buscarCoincidencias, UMBRALES_CLASIFICACION } = await import('../../src/lib/taxonomia/clasificar.ts');

const clas = (titulo, extra = {}) => clasificarProducto({ titulo, ...extra });

test('casos claros con origen o legado → segura, en la subcategoría/familia correcta', () => {
  const casos = [
    [{ titulo: 'Portátil ASUS Vivobook 16 M1607KA-MB171W', categoriaOrigen: 'Informática', categoryId: 'informatica--portatiles' }, 'electronica-tecnologia', 'electronica-tecnologia--portatiles-y-sobremesa', 'electronica-tecnologia--portatiles-y-sobremesa--portatiles'],
    [{ titulo: 'Auriculares inalámbricos QCY H3 ANC 60h', categoriaOrigen: 'Sonido', categoryId: 'sonido' }, 'electronica-tecnologia', 'electronica-tecnologia--audio-y-sonido', 'electronica-tecnologia--audio-y-sonido--auriculares'],
    [{ titulo: 'Cecotec Conga M100 X-Treme 20000 Pa Robot Aspirador', categoriaOrigen: 'Aspiradoras' }, 'electrodomesticos', 'electrodomesticos--robots-de-limpieza', null],
    [{ titulo: 'Ajazz AK820 Teclado Mecánico con Perilla', categoriaOrigen: 'Teclados y keypads' }, 'electronica-tecnologia', 'electronica-tecnologia--monitores-y-perifericos', 'electronica-tecnologia--monitores-y-perifericos--teclados-y-ratones'],
    [{ titulo: 'Correa trenzada para Apple Watch, 45 mm, 41 mm, 44 mm, 42/46 mm, 49 mm', categoriaOrigen: 'Relojes', subcategoriaOrigen: 'Accesorios para relojes' }, 'electronica-tecnologia', 'electronica-tecnologia--relojes-inteligentes', 'electronica-tecnologia--relojes-inteligentes--correas-y-accesorios-para-relojes'],
    [{ titulo: 'Lámpara de escritorio LED regulable con 3 temperaturas de color negra', categoriaOrigen: 'Lámparas' }, 'hogar-cocina', 'hogar-cocina--iluminacion', null],
    [{ titulo: 'Cámara de seguridad interior Litokam P1t Wifi Camera, 1080p HD', categoriaOrigen: 'Cámaras de seguridad' }, 'electronica-tecnologia', 'electronica-tecnologia--domotica', 'electronica-tecnologia--domotica--camaras-de-vigilancia'],
    [{ titulo: 'Cargador Original samsung carga Ultrarápida (25W) Para Galaxy A12 A13', categoriaOrigen: 'Cargadores, bases y docks' }, 'electronica-tecnologia', 'electronica-tecnologia--accesorios-electronicos', 'electronica-tecnologia--accesorios-electronicos--cargadores'],
  ];
  for (const [entrada, cat, sub, fam] of casos) {
    const r = clasificarProducto(entrada);
    assert.equal(r.confianza, 'segura', `${entrada.titulo}: ${r.motivo}`);
    assert.equal(r.categoriaId, cat, entrada.titulo);
    assert.equal(r.subcategoriaId, sub, entrada.titulo);
    if (fam) assert.equal(r.familiaId, fam, entrada.titulo);
  }
});

test('solo con el título (fichas sin categoría) → probable, nunca segura', () => {
  const r = clas('Cargador de coche Baseus 30W con carga rápida PD');
  assert.equal(r.confianza, 'probable');
  assert.equal(r.familiaId, 'electronica-tecnologia--accesorios-electronicos--cargadores');
  const s = clas('Pila Alkalina LR-06 AA (3+1 Uds.) - Energizer', { categoriaOrigen: 'Awin' }); // «Awin» es un cajón de sastre: no cuenta
  assert.equal(s.confianza, 'probable');
  assert.equal(s.subcategoriaId, 'electronica-tecnologia--accesorios-electronicos');
  const t = clas('Pegamento 60 Seg. 20 Gr - Loctite', { categoriaOrigen: 'Awin' });
  assert.equal(t.subcategoriaId, 'jardin-bricolaje-herramientas--mantenimiento-y-reparaciones');
});

test('categorías de origen multilingües de eBay (de/en/fr/it) se reconocen', () => {
  const casos = [
    ['Akku Staubsauger 25000Pa', 'Staubsauger', 'electrodomesticos'],
    ['Wireless Keyboard K380', 'Tastaturen & Keypads', 'electronica-tecnologia'],
    ['Auriculares Plantronics Explorer 50 - EOTE14 - excelente estado', 'Écouteurs', 'electronica-tecnologia'],
    ['Xiaomi Robot Vacuum H40 Aspiradora y fregona de suelos con mapeo', 'Aspirapolvere', 'electrodomesticos'],
    ['Smartwatch Huawei Watch GT 5', 'Montres connectées', 'electronica-tecnologia'],
    ['Lámpara de Escritorio LED Brillante - Luz Ajustable', 'Lamps', 'hogar-cocina'],
  ];
  for (const [titulo, origen, cat] of casos) {
    const r = clas(titulo, { categoriaOrigen: origen });
    assert.equal(r.categoriaId, cat, `${titulo} (${origen}): ${r.motivo}`);
    assert.equal(r.confianza, 'segura', `${titulo} (${origen}): ${r.motivo}`);
  }
  // solo la categoría de origen alemana, título sin pistas → probable en la rama correcta
  const solo = clas('Modell XR-500 schwarz', { categoriaOrigen: 'Staubsauger' });
  assert.equal(solo.categoriaId, 'electrodomesticos');
  assert.equal(solo.confianza, 'probable');
});

test('señales contradictorias → dudosa (cola de revisión), nunca se fuerza', () => {
  // ficha real en «Sonido» que en realidad son gafas de sol
  const a = clas('Gafas de sol inteligentes Bluetooth 5.3 con auriculares', { categoriaOrigen: 'Sonido', categoryId: 'sonido' });
  assert.equal(a.confianza, 'dudosa', a.motivo);
  // teclado publicado por la red en «Styling Products» (cabello)
  const b = clas('Teclado mecánico para juegos AULA F75 HE 75% efecto Hall RGB', { categoriaOrigen: 'Styling Products' });
  assert.equal(b.confianza, 'dudosa', b.motivo);
  // repuesto de robot aspirador en la categoría «Muebles»
  const c = clas('Cepillo principal para ECOVACS, DEEBOT T30C T50 Pro, OMNI T80 X8, repuestos', { categoriaOrigen: 'Muebles', subcategoriaOrigen: 'Accesorios de muebles' });
  assert.equal(c.confianza, 'dudosa', c.motivo);
  assert.match(a.motivo, /conflicto/);
});

test('solo un legado de raíz genérico (sin título reconocible) → dudosa; legado de subcategoría → probable', () => {
  const r = clas('Modelo XJ-22 negro', { categoryId: 'portabilidad' });
  assert.equal(r.categoriaId, 'electronica-tecnologia');
  assert.equal(r.confianza, 'dudosa');
  const s = clas('Modelo XJ-22 negro', { categoryId: 'informatica--portatiles' });
  assert.equal(s.subcategoriaId, 'electronica-tecnologia--portatiles-y-sobremesa');
  assert.equal(s.confianza, 'probable');
});

test('temas fuera de las 7 categorías → sin_clasificar con motivo (software, mochilas, joyería)', () => {
  for (const [titulo, origen, tema] of [
    ['Exchange Server 2016 Standard', 'Licencias Windows Server', 'software-licencias'],
    ['Bitdefender Antivirus para Mac - 1 dispositivo - 1 año', 'Antivirus', 'software-licencias'],
    ['Nitro PDF Pro 10 para Windows - 1 PC - Licencia de por vida', 'Utilidades', 'software-licencias'],
    ['Mochila Viaje Cabina 40x20x25 Ryanair Organizadores Equipaje Mano Avion Negra', 'Mochilas', 'moda-bolsos-equipaje'],
    ['Mochila original Carhartt WIP Kickflip Skate - Impermeable - Unisex - NUEVA', 'Zaini', 'moda-bolsos-equipaje'],
  ]) {
    const r = clas(titulo, { categoriaOrigen: origen });
    assert.equal(r.confianza, 'sin_clasificar', `${titulo}: ${r.motivo}`);
    assert.equal(r.categoriaId, null);
    assert.match(r.motivo, new RegExp(`fuera_de_taxonomia: .*${tema}`));
  }
  const nada = clas('Hoja Maquina 3H Action - Bic', { categoriaOrigen: 'Awin' });
  assert.equal(nada.confianza, 'sin_clasificar');
  assert.match(nada.motivo, /^sin_coincidencias/);
});

test('límites de palabra, coincidencia más larga, plural y conector «para»', () => {
  // «cámara de seguridad» gana a «cámara» (fotografía)
  assert.equal(clas('Mini cámara de seguridad 4G STWTVT R8-4G 2K gran angular').subcategoriaId, 'electronica-tecnologia--domotica');
  // «patinete» no se confunde con «tinte» ni «moto» con «motorola moto g» (smartphone)
  assert.notEqual(clas('Tinte de pelo castaño').subcategoriaId, 'motor-movilidad--patinetes-electricos');
  assert.equal(clas('Motorola Moto G84 5G 256 GB').subcategoriaId, 'electronica-tecnologia--smartphones-y-telefonos');
  // «Correa para Apple Watch»: el producto es la correa, el reloj es el destino
  assert.equal(clas('Correa de silicona para Apple Watch Series 9').familiaId, 'electronica-tecnologia--relojes-inteligentes--correas-y-accesorios-para-relojes');
  // plural exacto antes que singular+s («audífonos» = auriculares)
  assert.equal(clas('Audífonos Inalámbricos Bluetooth 5.3').familiaId, 'electronica-tecnologia--audio-y-sonido--auriculares');
  // «Hogar & Cocina» = «Hogar y cocina»
  const m = buscarCoincidencias('Hogar & Cocina', true).map((c) => c.sin.texto);
  assert.ok(m.includes('hogar cocina'), JSON.stringify(m));
});

test('determinista: misma entrada → mismo resultado, sin depender del orden de llamadas', () => {
  const entradas = [
    { titulo: 'Robot de limpieza de ventanas ECOVACS WINBOT MINI', categoriaOrigen: 'Staubsauger' },
    { titulo: 'Smartwatch Deportivo Bluetooth Premium | Running, Fitness y Entrenamiento', categoriaOrigen: 'Relojes de pulsera' },
    { titulo: 'Cobertura térmica eléctrica 12V para coche con 9 ajustes', categoriaOrigen: 'Hogar', categoryId: 'hogar--calefaccion' },
  ];
  const a = entradas.map((e) => JSON.stringify(clasificarProducto(e)));
  const b = [...entradas].reverse().map((e) => JSON.stringify(clasificarProducto(e))).reverse();
  assert.deepEqual(a, b);
  assert.deepEqual(a, entradas.map((e) => JSON.stringify(clasificarProducto({ ...e }))));
  assert.ok(Object.isFrozen(UMBRALES_CLASIFICACION));
});

test('una sola categoría principal y coherencia sub/familia con la principal', () => {
  const r = clas('Auriculares inalámbricos Bluetooth con clip para la oreja', { categoriaOrigen: 'Sonido', categoryId: 'sonido' });
  assert.equal(typeof r.categoriaId, 'string');
  assert.ok(r.subcategoriaId.startsWith(`${r.categoriaId}--`));
  assert.ok(r.familiaId.startsWith(`${r.subcategoriaId}--`));
  const vacio = clas('');
  assert.deepEqual([vacio.categoriaId, vacio.subcategoriaId, vacio.familiaId, vacio.confianza], [null, null, null, 'sin_clasificar']);
});
