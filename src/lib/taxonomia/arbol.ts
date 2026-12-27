/**
 * ==============================================================================
 * TREIDILOR - TAXONOMÍA PROFESIONAL (≤ 3 niveles) · Grupo 1 «Categorías y clasificación»
 * ==============================================================================
 * Árbol de destino para las 7 categorías aprobadas por el propietario:
 *   nivel 1 = categoría principal (id estable del contrato),
 *   nivel 2 = subcategoría  `<padre>--<slug>`,
 *   nivel 3 = familia       `<padre-nivel-2>--<slug>`.
 *
 * - Los ids de nivel 2 y 3 son EXACTAMENTE `padre + '--' + slugifyCategory(nombre)` (misma regla que
 *   `createCategory()` de `src/lib/categories.ts`), así que crear la subcategoría por la API de
 *   automatización da el mismo id que aquí. Los de nivel 1 son los fijados por el contrato (ver
 *   `ID_WEB_SI_SE_CREA_POR_NOMBRE`: la API actual los derivaría del nombre y NO coincidirían).
 * - La web solo admite UN nivel de subcategoría: las familias (nivel 3) son destinos internos para
 *   clasificar, filtrar y crecer; no se crean como categorías públicas mientras la web no lo admita.
 * - `sinonimos`: términos de coincidencia en es/en/de/fr/it (se normalizan sin tildes ni mayúsculas al
 *   comparar). Sirven para el título del producto y para la categoría de origen de la red.
 * - `legado`: ids de las 11 categorías actuales de producción que apuntan a este nodo (URLs/SEO). Las
 *   categorías actuales NUNCA se borran: se mapean/redirigen.
 * - Archivo PURO: sin lectura de disco, sin red, sin IA.
 * ==============================================================================
 */

export interface NodoTaxonomia {
  id: string;
  nombre: string;
  padre: string | null;
  nivel: 1 | 2 | 3;
  sinonimos?: string[];
  legado?: string[];
}

/** Especificación anidada (solo para escribir el árbol de forma legible; se aplana más abajo). */
interface Espec {
  nombre: string;
  id?: string; // solo nivel 1 (ids del contrato); el resto se deriva del nombre
  sinonimos?: string[];
  legado?: string[];
  hijos?: Espec[];
}

/** Réplica EXACTA de `slugifyCategory()` de `src/lib/categories.ts` (probada en los tests). */
export function slugTaxonomia(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

const ESPEC: Espec[] = [
  /* ─────────────────────────── 1 · ELECTRÓNICA Y TECNOLOGÍA ─────────────────────────── */
  {
    id: 'electronica-tecnologia',
    nombre: 'Electrónica y tecnología',
    legado: ['informatica', 'portabilidad'],
    sinonimos: ['electronics', 'consumer electronics', 'elektronik', 'electronique', 'elettronica', 'computers', 'computer tablets'],
    hijos: [
      {
        nombre: 'Smartphones y teléfonos',
        sinonimos: ['smartphone', 'telefono movil', 'movil libre', 'telefono', 'motorola', 'moto g', 'moto e', 'moto edge', 'cell phone', 'mobile phone', 'handy', 'telephone portable', 'cellulare', 'iphone', 'samsung galaxy s', 'google pixel', 'redmi note', 'telefonos moviles', 'accesorios para telefonos y telecomunicaciones', 'accesorios de telefono movil', 'accesorios moviles', 'accesorios para movil', 'accesorios para moviles', 'cell phone accessories', 'handyzubehor'],
        hijos: [
          { nombre: 'Smartphones', sinonimos: ['smartphone', 'telefono movil', 'movil libre', 'iphone', 'google pixel', 'redmi note', 'mobile phone', 'cellulare'] },
          { nombre: 'Fundas y protectores', sinonimos: ['funda movil', 'funda para movil', 'funda para iphone', 'funda iphone', 'funda samsung', 'funda de telefono', 'carcasa movil', 'protector de pantalla', 'cristal templado', 'phone case', 'screen protector', 'handyhulle', 'coque', 'cover cellulare', 'popsocket', 'anillo magsafe', 'soporte movil', 'soporte para movil', 'soporte de telefono', 'phone holder', 'handyhalterung', 'palo selfie', 'selfie stick'] },
        ],
      },
      {
        nombre: 'Tablets',
        sinonimos: ['tablet', 'tableta', 'ipad', 'galaxy tab', 'tablette', 'e reader', 'ebook reader', 'kindle', 'lector de libros electronicos', 'funda tablet', 'funda para tablet', 'funda ipad'],
      },
      {
        nombre: 'Portátiles y sobremesa',
        legado: ['informatica--portatiles'],
        sinonimos: ['portatil', 'ordenador portatil', 'laptop', 'notebook', 'macbook', 'chromebook', 'ultrabook', 'ordinateur portable', 'portatile', 'sobremesa', 'ordenador de sobremesa', 'pc de sobremesa', 'pcs de sobremesa', 'pcs de sobremesa y todo en uno', 'todo en uno', 'all in one', 'desktop pc', 'mini pc', 'ordenador', 'computadora', 'accesorios para portatiles', 'laptop accessories'],
        hijos: [
          { nombre: 'Portátiles', sinonimos: ['portatil', 'ordenador portatil', 'laptop', 'notebook', 'macbook', 'chromebook', 'ultrabook', 'ordinateur portable', 'portatile'] },
          { nombre: 'Ordenadores de sobremesa', sinonimos: ['sobremesa', 'ordenador de sobremesa', 'pc de sobremesa', 'pcs de sobremesa', 'todo en uno', 'all in one', 'desktop pc', 'mini pc', 'pc gaming', 'torre pc'] },
          { nombre: 'Accesorios para portátiles', sinonimos: ['accesorios para portatiles', 'laptop accessories', 'base refrigeradora', 'soporte portatil', 'soporte para portatil', 'laptop stand', 'docking station', 'estacion de acoplamiento', 'dockingstation', 'cargador para portatil', 'cargador de portatil', 'laptop charger', 'adaptadores cargad portatiles', 'netzteil laptop'] },
        ],
      },
      {
        nombre: 'Componentes',
        sinonimos: ['componentes', 'componentes pc', 'computer components', 'pc komponenten', 'composants', 'componenti', 'almacenamiento externo', 'almacenamiento'],
        hijos: [
          { nombre: 'Almacenamiento', sinonimos: ['ssd', 'disco duro', 'disco ssd', 'hdd', 'nvme', 'm 2', 'pendrive', 'pendrive usb', 'memoria usb', 'usb stick', 'usb flash drive', 'tarjeta de memoria', 'tarjeta microsd', 'micro sd', 'microsd', 'memory card', 'speicherkarte', 'festplatte', 'almacenamiento externo', 'external hard drive', 'disque dur', 'chiavetta usb', 'nas'] },
          { nombre: 'Tarjetas gráficas', sinonimos: ['tarjeta grafica', 'gpu', 'graphics card', 'grafikkarte', 'carte graphique', 'scheda video', 'geforce rtx', 'radeon rx'] },
          { nombre: 'Procesadores, placas y memoria', sinonimos: ['procesador', 'cpu', 'placa base', 'motherboard', 'memoria ram', 'ram ddr4', 'ram ddr5', 'ddr4', 'ddr5', 'fuente de alimentacion', 'power supply', 'caja pc', 'refrigeracion liquida', 'disipador'] },
        ],
      },
      {
        nombre: 'Monitores y periféricos',
        sinonimos: ['perifericos', 'peripherals', 'periferiche', 'peripheriques', 'computer peripherals'],
        hijos: [
          { nombre: 'Monitores', sinonimos: ['monitor', 'monitor pc', 'pantalla pc', 'computer monitor', 'bildschirm', 'ecran pc', 'moniteur'] },
          { nombre: 'Teclados y ratones', sinonimos: ['teclado', 'teclado mecanico', 'teclado inalambrico', 'teclados y keypads', 'keyboards keypads', 'keyboard', 'keypad', 'tastatur', 'tastaturen', 'tastaturen keypads', 'clavier', 'tastiera', 'raton', 'raton inalambrico', 'mouse', 'maus', 'souris', 'combinacion de teclado y raton', 'keyboard mouse bundle', 'alfombrilla raton', 'mouse pad'] },
          { nombre: 'Impresoras y escáneres', sinonimos: ['impresora', 'printer', 'drucker', 'imprimante', 'stampante', 'escaner', 'scanner', 'cartucho de tinta', 'toner', 'impresora 3d', '3d printer'] },
          { nombre: 'Webcams y micrófonos', sinonimos: ['webcam', 'camara web', 'microfono usb', 'microfono de condensador', 'usb microphone', 'streaming microphone'] },
        ],
      },
      {
        nombre: 'Consolas y videojuegos',
        sinonimos: ['consola', 'videoconsola', 'videojuego', 'videojuegos', 'video game', 'video games', 'videospiele', 'jeux video', 'videogiochi', 'playstation', 'ps5', 'ps4', 'xbox', 'xbox series', 'nintendo switch', 'switch oled', 'steam deck', 'rog ally', 'legion go', 'consola retro', 'juegos y accesorios'],
      },
      {
        nombre: 'Gaming y accesorios',
        legado: ['gaming'],
        sinonimos: ['gaming', 'gamer', 'mando', 'mando inalambrico', 'controlador', 'gamepad', 'controller', 'dualsense', 'dualshock', 'pro controller', 'joystick', 'volante gaming', 'silla gaming', 'gaming chair', 'mesa gaming', 'teclado gaming', 'teclado mecanico gaming', 'gaming keyboard', 'raton gaming', 'gaming mouse', 'auriculares gaming', 'cascos gaming', 'gaming headset', 'headset gaming', 'monitor gaming', 'gaming monitor'],
      },
      {
        nombre: 'Televisores',
        sinonimos: ['televisor', 'television', 'smart tv', 'tv led', 'tv oled', 'tv qled', 'fernseher', 'televiseur', 'televisore', 'mando a distancia', 'soporte tv', 'soporte de pared tv', 'android tv box', 'tv box', 'fire tv stick', 'chromecast', 'proyector', 'projector', 'beamer', 'videoprojecteur', 'proiettore'],
      },
      {
        nombre: 'Audio y sonido',
        legado: ['sonido'],
        sinonimos: ['audio', 'sonido', 'audio sonido', 'audio portatil y video', 'portable audio', 'audio hifi', 'hifi', 'sound'],
        hijos: [
          { nombre: 'Auriculares', sinonimos: ['auricular', 'auriculares', 'auriculares inalambricos', 'auriculares bluetooth', 'audifonos', 'earbuds', 'earphones', 'headphone', 'headphones', 'headset', 'headsets', 'in ear', 'tws', 'true wireless', 'airpods', 'kopfhorer', 'ohrhorer', 'ecouteurs', 'ecouteur', 'casque audio', 'auricolari', 'auricolari e cuffie', 'cuffie', 'conduccion osea', 'bone conduction'] },
          { nombre: 'Altavoces', sinonimos: ['altavoz', 'altavoz bluetooth', 'altavoz inteligente', 'speaker', 'speakers', 'bluetooth speaker', 'lautsprecher', 'enceinte', 'haut parleur', 'cassa bluetooth', 'altoparlante', 'subwoofer', 'bafle', 'echo dot'] },
          { nombre: 'Barras de sonido y equipos', sinonimos: ['barra de sonido', 'soundbar', 'barre de son', 'amplificador', 'amplifier', 'receptor av', 'tocadiscos', 'turntable', 'equipo de musica', 'microcadena', 'dac', 'radio', 'radio dab'] },
        ],
      },
      {
        nombre: 'Fotografía y vídeo',
        legado: ['fotografia-video'],
        sinonimos: ['fotografia', 'fotografia y video', 'camara y fotografia', 'camera photo', 'cameras photo', 'kameras foto', 'photo', 'foto video'],
        hijos: [
          { nombre: 'Cámaras', sinonimos: ['camara', 'camara de fotos', 'camara digital', 'camara reflex', 'reflex', 'camara mirrorless', 'mirrorless', 'camara compacta', 'camara instantanea', 'camera', 'digital camera', 'digitalkamera', 'appareil photo', 'fotocamera', 'camara de accion', 'camara deportiva', 'action cam', 'action camera', 'gopro', 'dji osmo', 'insta360', 'objetivo', 'objetivo zoom', 'lens', 'objektiv', 'objectif', 'obiettivo'] },
          { nombre: 'Drones', sinonimos: ['dron', 'drone', 'drones', 'quadcopter', 'dji mini', 'dji mavic', 'dji air', 'drohne'] },
          { nombre: 'Accesorios de fotografía y vídeo', sinonimos: ['tripode', 'tripod', 'stativ', 'trepied', 'treppiede', 'monopie', 'gimbal', 'estabilizador', 'ring light', 'aro de luz', 'luz anillo', 'softbox', 'panel led video', 'luz video', 'microfono inalambrico', 'microfono de solapa', 'lavalier', 'dji mic', 'rode', 'flash camara', 'bateria camara', 'mochila fotografia', 'camera bag'] },
        ],
      },
      {
        nombre: 'Relojes inteligentes',
        sinonimos: ['smartwatch', 'smartwatches', 'smart watch', 'smart watches', 'reloj inteligente', 'relojes inteligentes', 'reloj smart', 'montre connectee', 'montres connectees', 'smartwatch orologio', 'orologio smart', 'gps y relojes running', 'gps running watches', 'gps sportuhren', 'reloj gps', 'reloj deportivo gps', 'apple watch', 'galaxy watch', 'pixel watch', 'amazfit', 'garmin forerunner', 'garmin fenix', 'garmin venu', 'huawei watch', 'xiaomi watch', 'redmi watch', 'wearable', 'wearables', 'accesorios wearables'],
        hijos: [
          { nombre: 'Smartwatches', sinonimos: ['smartwatch', 'smart watch', 'sports watch', 'gps watch', 'gps sports watch', 'garmin vivoactive', 'garmin instinct', 'reloj inteligente', 'reloj smart', 'montre connectee', 'orologio smart', 'apple watch', 'galaxy watch', 'pixel watch', 'amazfit', 'huawei watch', 'xiaomi watch', 'redmi watch', 'reloj gps', 'garmin forerunner', 'garmin fenix', 'garmin venu'] },
          { nombre: 'Pulseras de actividad', sinonimos: ['pulsera de actividad', 'pulsera actividad', 'pulsera inteligente', 'smart band', 'smartband', 'mi band', 'xiaomi smart band', 'fitness tracker', 'activity tracker', 'activity trackers', 'aktivitatstracker', 'monitoraggio attivita fisica', 'anillo inteligente', 'smart ring', 'fitbit'] },
          { nombre: 'Correas y accesorios para relojes', sinonimos: ['correa', 'correa reloj', 'correa para reloj', 'correa apple watch', 'correa para apple watch', 'correa smartwatch', 'watch band', 'watch strap', 'band for apple watch', 'strap for', 'armband', 'uhrenarmband', 'bracelet montre', 'cinturino', 'protector reloj', 'funda reloj', 'cubierta para apple watch', 'funda apple watch', 'protector apple watch', 'protector de pantalla para reloj', 'cargador reloj', 'cargador smartwatch', 'accesorios para relojes', 'accesorios para apple watch', 'other watch parts', 'altro accessori smartwatch'] },
        ],
      },
      {
        nombre: 'Domótica',
        sinonimos: ['domotica', 'smart home', 'casa inteligente', 'hogar inteligente', 'electronica inteligente', 'haussteuerung', 'domotique', 'alexa', 'google home', 'home assistant', 'zigbee', 'matter'],
        hijos: [
          { nombre: 'Cámaras de vigilancia', sinonimos: ['camara de seguridad', 'camaras de seguridad', 'camara seguridad', 'videocamara de seguridad', 'camara exterior de seguridad', 'camara de vigilancia ip', 'security cam', 'outdoor cam', 'camara de vigilancia', 'camara vigilancia', 'camara ip', 'camara wifi', 'videovigilancia', 'cctv', 'security camera', 'security cameras', 'ip camera', 'uberwachungskamera', 'uberwachungskameras', 'camera de surveillance', 'telecamera', 'sistema de camaras inteligentes', 'surveillance dvrs nvrs', 'grabador nvr', 'nvr', 'dvr', 'videoportero', 'video portero', 'timbre inteligente', 'timbre con camara', 'smart doorbell', 'smart doorbells', 'vigilabebes', 'monitor para bebes', 'monitores para bebes', 'baby monitor', 'baby monitors'] },
          { nombre: 'Enchufes, sensores e iluminación inteligente', sinonimos: ['enchufe inteligente', 'enchufe wifi', 'smart plug', 'bombilla inteligente', 'bombilla wifi', 'smart bulb', 'tira led wifi', 'sensor de movimiento', 'sensor de puerta', 'sensor de temperatura', 'termostato inteligente', 'smart thermostat', 'interruptor inteligente', 'cerradura inteligente', 'smart lock', 'alarma wifi', 'kit de alarma', 'hausnotrufanlage', 'hausnotrufanlagen', 'automatizacion de edificios de acceso', 'control de acceso'] },
        ],
      },
      {
        nombre: 'Redes y conectividad',
        sinonimos: ['router', 'router wifi', 'repetidor wifi', 'amplificador wifi', 'wifi mesh', 'sistema mesh', 'punto de acceso', 'access point', 'switch de red', 'switch ethernet', 'network switch', 'adaptador wifi', 'tarjeta de red', 'plc', 'powerline', 'modem', 'cable de red', 'cable ethernet', 'netzwerk', 'reseau', 'rete', 'networking', 'conectividad', 'accesorios conectividad', 'cables conectividad', 'cables y conectividad'],
      },
      {
        nombre: 'Accesorios electrónicos',
        sinonimos: ['accesorios electronicos', 'electronic accessories', 'accesorios y recambios', 'cables y accesorios', 'cargadores y accesorios'],
        hijos: [
          { nombre: 'Cables y adaptadores', sinonimos: ['cable', 'cables', 'organizador de cables', 'enrollador de cables', 'gestion de cables', 'clips organizadores de cables', 'cable management', 'cable usb', 'cable usb c', 'cable hdmi', 'cable displayport', 'cable lightning', 'adaptador', 'adaptadores', 'adaptador usb c', 'hub usb', 'concentrador usb', 'ladrón', 'cables y adaptadores', 'cables y adaptadores de video', 'cables y conectores', 'cables adapters', 'kabel adapter', 'kabel', 'cables adaptateurs', 'cavi e adattatori', 'conversor', 'splitter', 'alargador', 'regleta'] },
          { nombre: 'Cargadores', sinonimos: ['cargador', 'cargadores', 'cargador rapido', 'cargador usb', 'cargador usb c', 'cargador gan', 'cargador inalambrico', 'base de carga', 'estacion de carga', 'cargadores bases y docks', 'cargadores y docks', 'chargers cradles', 'charger', 'wireless charger', 'ladegerat', 'ladegerate', 'ladegerate dockingstationen', 'chargeur', 'chargeurs', 'chargeurs stations d accueil', 'caricatore', 'cargador de coche', 'cargador coche', 'car charger'] },
          { nombre: 'Baterías externas y pilas', sinonimos: ['power bank', 'powerbank', 'bateria externa', 'cargador portatil solar', 'estacion de energia portatil', 'portable power station', 'pila', 'pilas', 'pila alcalina', 'pila recargable', 'battery pack', 'batteries', 'batterie', 'batteria', 'cargador de pilas'] },
        ],
      },
    ],
  },

  /* ─────────────────────────── 2 · ELECTRODOMÉSTICOS ─────────────────────────── */
  {
    id: 'electrodomesticos',
    nombre: 'Electrodomésticos',
    sinonimos: ['electrodomestico', 'electrodomesticos', 'home appliances', 'appliances', 'haushaltsgerate', 'electromenager', 'elettrodomestici', 'recambios para electrodomesticos', 'aparatos de limpieza'],
    hijos: [
      { nombre: 'Frigoríficos y congeladores', sinonimos: ['frigorifico', 'nevera', 'congelador', 'combi', 'refrigerator', 'fridge', 'freezer', 'kuhlschrank', 'gefrierschrank', 'refrigerateur', 'frigorifero', 'nevera portatil', 'vinoteca'] },
      { nombre: 'Lavadoras y secadoras', sinonimos: ['lavadora', 'secadora', 'lavasecadora', 'washing machine', 'tumble dryer', 'waschmaschine', 'trockner', 'lave linge', 'seche linge', 'lavatrice', 'asciugatrice'] },
      { nombre: 'Lavavajillas', sinonimos: ['lavavajillas', 'dishwasher', 'geschirrspuler', 'lave vaisselle', 'lavastoviglie'] },
      { nombre: 'Hornos y microondas', sinonimos: ['horno', 'horno electrico', 'microondas', 'placa de induccion', 'vitroceramica', 'campana extractora', 'oven', 'microwave', 'backofen', 'mikrowelle', 'micro ondes', 'forno', 'microonde'] },
      { nombre: 'Cafeteras', sinonimos: ['cafetera', 'cafetera espresso', 'cafetera superautomatica', 'cafetera de capsulas', 'coffee maker', 'espresso machine', 'kaffeemaschine', 'kaffeevollautomat', 'cafetiere', 'machine a cafe', 'macchina caffe', 'nespresso', 'dolce gusto', 'molinillo de cafe', 'espumador de leche'] },
      { nombre: 'Freidoras de aire', sinonimos: ['freidora de aire', 'freidora sin aceite', 'freidora', 'freidoras', 'air fryer', 'heissluftfritteuse', 'fritteuse', 'friteuse sans huile', 'friggitrice ad aria', 'cosori', 'airfryer'] },
      { nombre: 'Robots de cocina', sinonimos: ['robot de cocina', 'thermomix', 'mambo', 'food processor', 'kitchen robot', 'kuchenmaschine', 'robot cuiseur', 'robot da cucina', 'amasadora', 'procesador de alimentos'] },
      { nombre: 'Aspiradoras', sinonimos: ['aspiradora', 'aspiradoras', 'aspirador', 'aspiradora escoba', 'aspiradora sin cable', 'aspiradora de mano', 'vacuum cleaner', 'vacuum cleaners', 'staubsauger', 'akku staubsauger', 'aspirateur', 'aspirapolvere', 'vaporeta', 'limpiadora a vapor', 'vaporizador', 'sets accesorios de aspiradora', 'vacuum cleaner parts', 'staubsauger ersatzteile', 'filtro aspiradora', 'dyson v'] },
      { nombre: 'Robots de limpieza', sinonimos: ['robot aspirador', 'robot aspiradora', 'aspirador robot', 'aspiradora robot', 'robot friegasuelos', 'robot fregasuelos', 'robot limpiacristales', 'robot de limpieza', 'robot de limpieza de ventanas', 'robot limpiador', 'limpiacristales electrico', 'window cleaning robot', 'fensterputzroboter', 'estacion base robot', 'robot vacuum', 'saugroboter', 'aspirateur robot', 'robot aspirapolvere', 'roomba', 'roborock', 'conga', 'ecovacs', 'dreame'] },
      { nombre: 'Climatización', legado: ['hogar--calefaccion'], sinonimos: ['climatizacion', 'calefaccion', 'calefactor', 'radiador', 'radiador de aceite', 'estufa', 'estufa electrica', 'emisor termico', 'convector', 'brasero', 'aire acondicionado', 'aire acondicionado portatil', 'climatizador', 'ventilador', 'ventilador de techo', 'humidificador', 'deshumidificador', 'purificador de aire', 'termoventilador', 'calentador', 'heater', 'space heater', 'air conditioner', 'fan', 'dehumidifier', 'humidifier', 'air purifier', 'heizlufter', 'heizung', 'klimagerat', 'ventilator', 'luftreiniger', 'chauffage', 'radiateur', 'climatiseur', 'ventilateur', 'stufetta', 'condizionatore', 'ventilatore', 'deumidificatore'] },
      { nombre: 'Pequeños electrodomésticos', sinonimos: ['pequeno electrodomestico', 'pequenos electrodomesticos', 'batidora', 'batidora de vaso', 'licuadora', 'tostadora', 'hervidor', 'hervidor de agua', 'sandwichera', 'gofrera', 'exprimidor', 'plancha de ropa', 'plancha de vapor', 'centro de planchado', 'yogurtera', 'envasadora al vacio', 'olla electrica', 'olla programable', 'arrocera', 'bascula de cocina', 'blender', 'toaster', 'kettle', 'wasserkocher', 'toaster', 'mixer', 'bouilloire', 'grille pain', 'bollitore', 'tostapane', 'small appliances'] },
      { nombre: 'Electrodomésticos inteligentes', sinonimos: ['electrodomestico inteligente', 'electrodomestico wifi'] },
    ],
  },

  /* ─────────────────────────── 3 · HOGAR Y COCINA ─────────────────────────── */
  {
    id: 'hogar-cocina',
    nombre: 'Hogar y cocina',
    legado: ['hogar'],
    sinonimos: ['hogar y cocina', 'home kitchen', 'casa e cucina', 'articulos del hogar', 'household'],
    hijos: [
      { nombre: 'Muebles', sinonimos: ['mueble', 'muebles', 'accesorios de muebles', 'silla', 'mesa', 'escritorio', 'sofa', 'estanteria', 'armario', 'comoda', 'mesita de noche', 'zapatero', 'furniture', 'mobel', 'meubles', 'mobili', 'silla de oficina', 'office chair', 'patas para muebles', 'tirador de mueble', 'bisagra'] },
      { nombre: 'Decoración', sinonimos: ['decoracion', 'decorativo', 'cuadro', 'lienzo', 'jarron', 'espejo', 'reloj de pared', 'vinilo decorativo', 'planta artificial', 'figura decorativa', 'vela', 'velas', 'home decor', 'deko', 'dekoration', 'decoration', 'decorazione'] },
      { nombre: 'Iluminación', sinonimos: ['iluminacion', 'luces e iluminacion', 'iluminacion de interior', 'iluminacion de exterior', 'luces nocturnas', 'luz nocturna', 'lampara', 'lamparas', 'lampara de escritorio', 'lampara led', 'lampara de pie', 'lampara de techo', 'flexo', 'aplique', 'plafon', 'bombilla', 'bombilla led', 'tira led', 'tira de luces', 'guirnalda', 'luces de pared y techo', 'lamparas portatiles', 'accesorios de iluminacion', 'focos profesionales', 'foco led', 'luz led', 'luces usb y accesorios', 'usb licht gadgets', 'lamp', 'lamps', 'lighting', 'led light', 'night light', 'desk lamp', 'lampe', 'leuchte', 'leuchten', 'lampada', 'luminaire', 'other collectible lighting'] },
      { nombre: 'Menaje y utensilios', sinonimos: ['menaje', 'utensilios de cocina', 'sarten', 'sartenes', 'olla', 'cacerola', 'bateria de cocina', 'cuchillo', 'cuchillos', 'tabla de cortar', 'vajilla', 'cuberteria', 'vaso', 'taza', 'termo', 'fiambrera', 'tupper', 'molde', 'rallador', 'cookware', 'kitchen utensils', 'kochgeschirr', 'pfanne', 'casserole', 'poele', 'padella', 'pentola'] },
      { nombre: 'Organización y almacenaje', sinonimos: ['organizador', 'organizacion', 'almacenaje', 'almacenamiento y organizacion del hogar', 'caja de almacenaje', 'cajas organizadoras', 'cesta', 'perchero', 'colgador', 'percha', 'storage box', 'organizer', 'aufbewahrung', 'rangement', 'contenitore'] },
      { nombre: 'Dormitorio', sinonimos: ['dormitorio', 'colchon', 'almohada', 'canape', 'somier', 'topper', 'cabecero', 'mattress', 'pillow', 'matratze', 'kissen', 'matelas', 'oreiller', 'materasso', 'cuscino'] },
      { nombre: 'Baño', sinonimos: ['bano', 'accesorios de bano', 'alcachofa de ducha', 'columna de ducha', 'mampara', 'grifo', 'toallero', 'dispensador de jabon', 'escobilla', 'bathroom', 'badezimmer', 'salle de bain', 'bagno', 'shower head'] },
      { nombre: 'Textiles', sinonimos: ['textil', 'textiles', 'ropa de cama', 'sabanas', 'funda nordica', 'nordico', 'edredon', 'manta', 'cojin', 'toalla', 'toallas', 'cortina', 'cortinas', 'alfombra', 'mantel', 'bedding', 'blanket', 'towel', 'bettwasche', 'decke', 'handtuch', 'linge de maison', 'biancheria'] },
      { nombre: 'Limpieza doméstica', sinonimos: ['limpieza', 'limpiador', 'limpiador antimoho', 'antimoho', 'fregona', 'mopa', 'escoba', 'cubo de fregar', 'bayeta', 'detergente', 'quitamanchas', 'cleaning', 'reinigung', 'nettoyage', 'pulizia'] },
      { nombre: 'Accesorios del hogar', sinonimos: ['accesorios hogar', 'accesorios para el hogar', 'gadget hogar', 'tendedero', 'despertador', 'reloj despertador', 'burlete', 'burletes', 'household accessories'] },
      { nombre: 'Climatización y confort', sinonimos: ['calientacamas', 'calientapies', 'climatizacion y confort'] },
    ],
  },

  /* ─────────────────────── 4 · JARDÍN, BRICOLAJE Y HERRAMIENTAS ─────────────────────── */
  {
    id: 'jardin-bricolaje-herramientas',
    nombre: 'Jardín, bricolaje y herramientas',
    legado: ['herramientas-bricolaje'],
    sinonimos: ['bricolaje', 'herramientas', 'herramientas y bricolaje', 'jardin', 'jardin y bricolaje', 'diy', 'tools', 'tools workshop equipment', 'home improvement', 'werkzeug', 'heimwerken', 'garten', 'bricolage', 'outils', 'jardin bricolage', 'fai da te', 'utensili', 'giardino'],
    hijos: [
      { nombre: 'Herramientas eléctricas', sinonimos: ['herramienta electrica', 'herramientas electricas', 'taladro', 'taladro percutor', 'taladro atornillador', 'atornillador', 'atornillador electrico', 'martillo percutor', 'rotomartillo', 'sierra circular', 'sierra caladora', 'sierra de calar', 'sierra sable', 'ingletadora', 'amoladora', 'radial', 'lijadora', 'multiherramienta', 'fresadora', 'pistola de calor', 'power tools', 'cordless drill', 'impact driver', 'angle grinder', 'akkuschrauber', 'bohrmaschine', 'elektrowerkzeug', 'perceuse', 'visseuse', 'trapano', 'avvitatore'] },
      { nombre: 'Herramientas manuales', sinonimos: ['bolsa de herramientas', 'bolsa para herramientas', 'bolsas de herramientas', 'mochila de herramientas', 'mochila para herramientas', 'cinturon portaherramientas', 'tool bag', 'tool backpack', 'werkzeugtasche', 'werkzeugrucksack', 'sac a outils', 'borsa porta attrezzi', 'herramienta manual', 'herramientas manuales', 'destornillador', 'juego de destornilladores', 'llave inglesa', 'llave fija', 'llave de vaso', 'juego de llaves', 'carraca', 'trinquete', 'alicate', 'alicates', 'martillo', 'cuchilla', 'cuter', 'cutter', 'cinta metrica', 'flexometro', 'nivel de burbuja', 'nivel laser', 'metro laser', 'medidor laser', 'multimetro', 'detector de pared', 'caja de herramientas', 'maletin de herramientas', 'hand tools', 'screwdriver', 'wrench', 'pliers', 'schraubendreher', 'zange', 'tournevis', 'cacciavite'] },
      { nombre: 'Taller y maquinaria', sinonimos: ['taller', 'maquinaria', 'compresor', 'compresor de aire', 'soldador', 'soldadora', 'inversor de soldadura', 'estano', 'generador', 'generador electrico', 'banco de trabajo', 'tornillo de banco', 'hidrolimpiadora', 'karcher', 'aspirador industrial', 'cortadora plasma', 'workshop', 'kompressor', 'schweissgerat', 'compresseur', 'compressore', 'saldatrice'] },
      { nombre: 'Jardinería', sinonimos: ['jardineria', 'tijeras de podar', 'tijera de podar', 'macetero', 'maceta', 'semillas', 'abono', 'invernadero', 'gardening'] },
      { nombre: 'Maquinaria de jardín', sinonimos: ['maquinaria de jardin', 'cortacesped', 'cortadora de cesped', 'recortadora de cesped', 'podadora de cesped', 'robot cortacesped', 'desbrozadora', 'cortasetos', 'motosierra', 'sopladora', 'soplador de hojas', 'lawn mower', 'hedge trimmer', 'chainsaw', 'rasenmaher', 'heckenschere', 'tondeuse', 'tagliaerba'] },
      { nombre: 'Riego', sinonimos: ['riego', 'manguera', 'aspersor', 'programador de riego', 'riego por goteo', 'pistola de riego', 'regadera', 'bomba de agua', 'irrigation', 'garden hose', 'sprinkler', 'bewasserung', 'gartenschlauch', 'arrosage', 'irrigazione'] },
      { nombre: 'Mantenimiento y reparaciones', sinonimos: ['mantenimiento', 'reparacion', 'reparaciones', 'cinta', 'cinta adhesiva', 'cinta transparente', 'cinta antideslizante', 'cinta powerbond', 'moll espuma', 'moll caucho', 'pega', 'cinta americana', 'cinta aislante', 'cinta de embalaje', 'cinta embalaje', 'cinta krepp', 'cinta de carrocero', 'cinta doble cara', 'cinta adhesiva doble cara', 'krepp', 'celo', 'film celo', 'pegamento', 'super glue', 'adhesivo', 'montakit', 'no mas clavos', 'silicona', 'silicona universal', 'sellador', 'masilla', 'lubricante', 'grasa', 'fett schmierol', 'schmierol', 'wd 40', 'tornillos', 'tacos', 'abrazadera', 'duct tape', 'glue', 'sealant', 'klebeband', 'kleber', 'ruban adhesif', 'colle', 'nastro adesivo', 'colla'] },
      { nombre: 'Pintura y construcción', sinonimos: ['pintura', 'pintura en spray', 'spray de pintura', 'pintura antihumedad', 'esmalte', 'barniz', 'rodillo de pintura', 'brocha', 'pistola de pintura', 'cemento', 'mortero', 'yeso', 'azulejo', 'paint', 'spray paint', 'farbe', 'peinture', 'vernice', 'materiales de costura pintura y artesania'] },
      { nombre: 'Barbacoas', sinonimos: ['barbacoa', 'barbacoa de gas', 'barbacoa de carbon', 'plancha de gas', 'kamado', 'parrilla', 'bbq', 'grill', 'barbecue', 'barbecue a gas'] },
      { nombre: 'Piscinas', sinonimos: ['piscina', 'piscina desmontable', 'piscina hinchable', 'depuradora', 'depuradora piscina', 'robot limpiafondos', 'limpiafondos', 'cloro', 'pool', 'swimming pool', 'pool cleaner', 'schwimmbad', 'piscine', 'jacuzzi hinchable', 'spa hinchable'] },
      { nombre: 'Terrazas y exterior', sinonimos: ['terraza', 'muebles de jardin', 'mueble de jardin', 'set de jardin', 'tumbona', 'sombrilla', 'toldo', 'pergola', 'hamaca', 'cesped artificial', 'iluminacion solar', 'luz solar', 'foco solar', 'luces solares', 'garden furniture', 'patio', 'gartenmobel', 'salon de jardin', 'mobili da giardino'] },
    ],
  },

  /* ─────────────────────────── 5 · DEPORTES Y OUTDOOR ─────────────────────────── */
  {
    id: 'deportes-outdoor',
    nombre: 'Deportes y outdoor',
    legado: ['accesorios-de-viaje'],
    sinonimos: ['deportes y outdoor', 'sports outdoors', 'sport freizeit', 'sports et loisirs', 'sport e tempo libero'],
    hijos: [
      { nombre: 'Ciclismo y BTT', sinonimos: ['ciclismo', 'btt', 'bicicleta', 'bicicleta de montana', 'bicicleta de carretera', 'mtb', 'bike', 'cycling', 'fahrrad', 'velo', 'bicicletta', 'casco de bicicleta', 'casco bici', 'casco ciclismo', 'luz bicicleta', 'luces bicicleta', 'candado bicicleta', 'cuentakilometros', 'ciclocomputador', 'rodillo bicicleta', 'maillot', 'culotte', 'sillin', 'pedales'] },
      { nombre: 'Fitness y gimnasio', sinonimos: ['fitness', 'gimnasio', 'gym', 'mancuerna', 'mancuernas', 'pesas', 'kettlebell', 'banco de pesas', 'cinta de correr', 'bicicleta estatica', 'eliptica', 'remo', 'esterilla', 'esterilla yoga', 'yoga', 'pilates', 'banda elastica', 'bandas de resistencia', 'comba', 'barra dominadas', 'dumbbell', 'treadmill', 'exercise bike', 'yoga mat', 'hantel', 'laufband', 'tapis de course', 'haltere', 'manubrio', 'tapis roulant'] },
      { nombre: 'Senderismo', sinonimos: ['senderismo', 'hiking', 'wandern', 'randonnee', 'escursionismo', 'bastones de senderismo', 'baston de trekking', 'mochila de senderismo', 'mochila senderismo', 'hiking backpack', 'botas de senderismo', 'zapatillas de senderismo', 'hiking boots', 'cantimplora', 'cantimploras', 'cantimploras y botellas', 'botella de agua', 'botella termica', 'water bottle', 'trinkflasche', 'gourde', 'borraccia', 'camping y senderismo'] },
      { nombre: 'Montaña y escalada', sinonimos: ['montana', 'escalada', 'alpinismo', 'arnes de escalada', 'cuerda de escalada', 'mosqueton', 'pies de gato', 'casco de escalada', 'piolet', 'crampones', 'climbing', 'mountaineering', 'klettern', 'bergsport', 'escalade', 'arrampicata'] },
      { nombre: 'Camping', sinonimos: ['camping', 'acampada', 'tienda de campana', 'tienda de camping', 'saco de dormir', 'esterilla camping', 'colchon hinchable', 'hornillo', 'hornillo de gas', 'linterna', 'frontal', 'linterna frontal', 'lampara camping', 'farolillo', 'nevera de camping', 'silla de camping', 'mesa de camping', 'tent', 'sleeping bag', 'headlamp', 'flashlight', 'zelt', 'schlafsack', 'stirnlampe', 'taschenlampe', 'tente', 'sac de couchage', 'lampe frontale', 'tenda', 'sacco a pelo', 'torcia'] },
      { nombre: 'Trekking', sinonimos: ['trekking', 'mochila trekking', 'mochila de trekking', 'mochila de montana', 'trekking backpack', 'trekkingrucksack', 'sac de randonnee', 'zaino trekking', 'chaqueta impermeable', 'chaqueta softshell', 'cortavientos', 'polainas', 'mochila de hidratacion', 'bolsa de hidratacion', 'hydration pack'] },
      { nombre: 'Deportes acuáticos', sinonimos: ['acuatico', 'acuaticos', 'natacion', 'gafas de natacion', 'gafas de buceo', 'buceo', 'snorkel', 'tabla de paddle surf', 'paddle surf', 'kayak', 'surf', 'neopreno', 'traje de neopreno', 'aletas', 'bolsa estanca', 'swimming', 'diving', 'wetsuit', 'schwimmen', 'tauchen', 'natation', 'plongee', 'nuoto', 'pesca', 'cana de pescar', 'carrete de pesca', 'senuelo', 'fishing', 'angeln', 'peche'] },
      { nombre: 'Deportes de invierno', sinonimos: ['invierno', 'esqui', 'esquis', 'snowboard', 'gafas de esqui', 'casco de esqui', 'raquetas de nieve', 'guantes de esqui', 'chaqueta de esqui', 'ski', 'skiing', 'skihelm', 'skibrille', 'casque de ski', 'sci'] },
      { nombre: 'Running', sinonimos: ['running', 'correr', 'zapatillas trail', 'zapatillas de trail', 'zapatillas de running', 'zapatillas running', 'zapatillas de correr', 'cinturon running', 'chaleco running', 'running shoes', 'laufschuhe', 'chaussures de running', 'scarpe da corsa', 'trail running'] },
      { nombre: 'Aventura y supervivencia', sinonimos: ['supervivencia', 'aventura', 'survival', 'kit de supervivencia', 'navaja', 'navaja multiusos', 'cuchillo de supervivencia', 'brujula', 'pedernal', 'manta termica', 'paracord', 'machete', 'bushcraft', 'tactical', 'tactico', 'caza', 'hunting', 'jagd', 'chasse', 'caccia', 'prismaticos', 'binoculares', 'binoculars', 'fernglas', 'jumelles', 'binocolo'] },
      { nombre: 'Equipamiento deportivo', sinonimos: ['equipamiento deportivo', 'material deportivo', 'raqueta', 'raqueta de padel', 'pala de padel', 'padel', 'tenis', 'pelotas de tenis', 'guantes de boxeo', 'saco de boxeo', 'bolsa de deporte', 'deporte bolsas', 'sports bag', 'sporttasche', 'sac de sport', 'borsa sportiva', 'sports equipment', 'sportausrustung'] },
      { nombre: 'Deportes de equipo', sinonimos: ['deportes de equipo', 'balon', 'pelota de futbol', 'canasta', 'porteria', 'espinilleras'] },
    ],
  },

  /* ─────────────────────────── 6 · MOTOR Y MOVILIDAD ─────────────────────────── */
  {
    id: 'motor-movilidad',
    nombre: 'Motor y movilidad',
    legado: ['movilidad'],
    sinonimos: ['motor y movilidad', 'automotive', 'auto motorrad', 'auto moto', 'vehicules', 'automoviles recambios y accesorios', 'equipos y piezas para motos'],
    hijos: [
      { nombre: 'Motociclismo', sinonimos: ['motociclismo', 'moto', 'motocicleta', 'motorcycle', 'motorbike', 'motorrad', 'motocyclette', 'motocicletta', 'scooter de gasolina', 'ciclomotor'] },
      { nombre: 'Cascos y equipamiento motorista', sinonimos: ['casco moto', 'casco de moto', 'casco integral', 'casco modular', 'casco jet', 'casco abatible', 'casco trail', 'chaqueta moto', 'chaqueta de moto', 'guantes moto', 'guantes de moto', 'botas de moto', 'pantalon de moto', 'mono de moto', 'proteccion moto', 'espaldera', 'motorcycle helmet', 'motorradhelm', 'motorradjacke', 'casque moto', 'casco moto integrale', 'intercomunicador moto', 'intercomunicador', 'interfono', 'interfono moto', 'casco de motocicleta', 'casco motocicleta', 'cardo packtalk', 'equipamiento motorista'] },
      { nombre: 'Trail, adventure y touring', sinonimos: ['trail adventure', 'adventure touring', 'moto trail', 'maxitrail', 'big trail', 'gran turismo moto', 'moto adventure', 'tourer'] },
      { nombre: 'Accesorios y equipaje moto', sinonimos: ['alforja moto', 'alforjas moto', 'alforjas para moto', 'alforja para moto', 'alforjas de moto', 'bolsa de moto', 'bolsa para moto', 'bolsa de deposito', 'bolsa sillin moto', 'mochila moto', 'mochila de moto', 'motorcycle saddlebag', 'motorcycle saddlebags', 'motorcycle tank bag', 'motorradtasche', 'satteltaschen motorrad', 'sacoches moto', 'borse moto', 'accesorios de la motocicleta', 'accesorios moto', 'accesorios para moto', 'baul moto', 'baul', 'top case', 'maleta lateral', 'maletas laterales', 'alforjas', 'bolsa sobredeposito', 'soporte movil moto', 'soporte para moto', 'funda moto', 'cubre moto', 'candado moto', 'candado de disco', 'motorcycle accessories', 'motorradzubehor', 'accessoires moto', 'accessori moto'] },
      { nombre: 'Recambios y mantenimiento moto', sinonimos: ['recambios moto', 'recambio moto', 'piezas moto', 'kit de arrastre', 'cadena moto', 'pastillas de freno moto', 'filtro de aceite moto', 'aceite moto', 'bateria moto', 'neumatico moto', 'caballete moto', 'motorcycle parts', 'motorradteile', 'pieces moto', 'ricambi moto'] },
      { nombre: 'Automóvil y accesorios', sinonimos: ['automovil', 'coche', 'accesorios coche', 'accesorios para el coche', 'manta electrica para coche', 'cobertura termica electrica', 'accesorios para coche', 'electronica para coches', 'soporte movil coche', 'soporte coche', 'cargador mechero', 'fundas asientos coche', 'alfombrillas coche', 'aspirador coche', 'ambientador coche', 'arrancador de baterias', 'arrancador bateria', 'jump starter', 'compresor coche', 'inflador portatil', 'car accessories', 'auto zubehor', 'autozubehor', 'accessoires auto', 'accessori auto', 'wallbox', 'cargador coche electrico'] },
      { nombre: 'Navegación y seguridad', sinonimos: ['navegador gps', 'gps coche', 'gps moto', 'navegador', 'dashcam', 'camara de coche', 'camara para coche', 'camara salpicadero', 'camara trasera', 'detector de radar', 'baliza v16', 'baliza', 'triangulo emergencia', 'chaleco reflectante', 'navigation', 'navi', 'dash cam', 'navigateur gps', 'navigatore'] },
      { nombre: 'Bicicletas eléctricas', sinonimos: ['bicicleta electrica', 'bicicletas electricas', 'e bike', 'ebike', 'e mtb', 'bici electrica', 'kit bicicleta electrica', 'bateria bicicleta electrica', 'electric bike', 'pedelec', 'velo electrique', 'bici elettrica'] },
      { nombre: 'Patinetes eléctricos', sinonimos: ['patinete electrico', 'patinetes electricos', 'patinete', 'electric scooter', 'e scooter', 'escooter', 'trottinette electrique', 'monopattino elettrico', 'xiaomi scooter', 'segway ninebot', 'rueda patinete', 'neumatico patinete', 'casco patinete'] },
      { nombre: 'Movilidad urbana', sinonimos: ['movilidad urbana', 'hoverboard', 'monociclo electrico', 'skate electrico', 'longboard electrico', 'scooter electrico', 'moto electrica', 'urban mobility'] },
      { nombre: 'Accesorios y mantenimiento', sinonimos: ['accesorios y mantenimiento', 'mantenimiento vehiculo', 'hinchador electrico', 'bomba de aire electrica', 'compresor portatil', 'inflador', 'kit reparacion pinchazos', 'antipinchazos', 'candado u', 'candado antirrobo', 'aceite motor', 'limpieza coche', 'cera coche', 'tyre inflator', 'luftpumpe', 'gonfleur'] },
    ],
  },

  /* ─────────────────────── 7 · BELLEZA, SALUD Y CUIDADO PERSONAL ─────────────────────── */
  {
    id: 'belleza-salud-cuidado-personal',
    nombre: 'Belleza, salud y cuidado personal',
    sinonimos: ['belleza', 'salud', 'cuidado personal', 'belleza y salud', 'beauty', 'health', 'beauty health', 'personal care', 'schonheit', 'gesundheit', 'korperpflege', 'beaute', 'sante', 'bellezza', 'salute', 'cura della persona'],
    hijos: [
      { nombre: 'Cuidado facial y corporal', sinonimos: ['cuidado facial', 'crema facial', 'crema hidratante', 'serum', 'contorno de ojos', 'limpiador facial', 'mascarilla facial', 'protector solar', 'crema solar', 'exfoliante', 'skincare', 'face cream', 'gesichtscreme', 'soin visage', 'crema viso'] },
      { nombre: 'Cuidado corporal', sinonimos: ['cuidado corporal', 'body lotion', 'locion corporal', 'crema corporal', 'exfoliante corporal'] },
      { nombre: 'Cosmética', sinonimos: ['cosmetica', 'maquillaje', 'base de maquillaje', 'pintalabios', 'labial', 'mascara de pestanas', 'rimel', 'sombra de ojos', 'colorete', 'esmalte de unas', 'perfume', 'colonia', 'eau de toilette', 'eau de parfum', 'makeup', 'make up', 'cosmetics', 'kosmetik', 'parfum', 'maquillage', 'trucco', 'profumo'] },
      { nombre: 'Cuidado del cabello', sinonimos: ['cabello', 'pelo', 'champu', 'acondicionador', 'mascarilla capilar', 'tinte', 'laca', 'cera para el pelo', 'styling products', 'hair care', 'shampoo', 'haarpflege', 'soin cheveux', 'capelli'] },
      { nombre: 'Secadores y planchas', sinonimos: ['secador', 'secador de pelo', 'plancha de pelo', 'plancha alisadora', 'alisador', 'rizador', 'moldeador', 'cepillo secador', 'cepillo alisador', 'airwrap', 'hair dryer', 'hair straightener', 'curling iron', 'haartrockner', 'fohn', 'glatteisen', 'seche cheveux', 'lisseur', 'asciugacapelli', 'piastra per capelli'] },
      { nombre: 'Afeitado y depilación', sinonimos: ['afeitado', 'afeitadora', 'afeitadora electrica', 'maquinilla de afeitar', 'maquinilla afeitar', 'maquinillas afeitar desechables', 'maquina de afeitar', 'maquina afeitar', 'maquinilla depilar', 'cuchilla de afeitar', 'cuchilla afeitar', 'cuchillas de afeitar', 'hoja de afeitar', 'recortadora', 'recortadora de barba', 'cortapelos', 'barbero', 'depiladora', 'depilacion', 'depiladora ipl', 'ipl', 'cera depilatoria', 'shaver', 'razor', 'razor blades', 'beard trimmer', 'hair clipper', 'epilator', 'rasierer', 'rasierklingen', 'bartschneider', 'haarschneider', 'rasoir', 'tondeuse barbe', 'epilateur', 'rasoio', 'regolabarba'] },
      { nombre: 'Higiene personal', sinonimos: ['higiene', 'higiene personal', 'gel de ducha', 'jabon', 'desodorante', 'compresas', 'tampones', 'toallitas', 'papel higienico', 'pañuelos', 'shower gel', 'deodorant', 'soap', 'duschgel', 'seife', 'gel douche', 'savon', 'bagnoschiuma', 'sapone'] },
      { nombre: 'Salud bucodental', sinonimos: ['bucodental', 'cepillo de dientes', 'cepillo electrico', 'cepillo de dientes electrico', 'irrigador', 'irrigador dental', 'pasta de dientes', 'dentifrico', 'hilo dental', 'enjuague bucal', 'blanqueamiento dental', 'oral b', 'philips sonicare', 'toothbrush', 'electric toothbrush', 'water flosser', 'zahnburste', 'munddusche', 'brosse a dents', 'spazzolino'] },
      { nombre: 'Masaje y bienestar', sinonimos: ['masaje', 'masajeador', 'pistola de masaje', 'pistola masaje', 'masajeador cervical', 'masajeador de pies', 'electroestimulador', 'cojin de masaje', 'esterilla de acupresion', 'manta electrica', 'almohadilla termica', 'bienestar', 'massage', 'massage gun', 'massager', 'massagegerat', 'massagepistole', 'masseur', 'massaggiatore', 'wellness'] },
      { nombre: 'Aparatos de cuidado personal', sinonimos: ['cuidado personal electrico', 'tensiometro', 'termometro', 'termometro digital', 'pulsioximetro', 'oximetro', 'bascula inteligente', 'bascula de bano', 'bascula digital', 'audifono para sordera', 'amplificador auditivo', 'nebulizador', 'limpiador facial electrico', 'cepillo facial', 'blood pressure monitor', 'thermometer', 'smart scale', 'body scale', 'blutdruckmessgerat', 'fieberthermometer', 'personenwaage', 'tensiometre', 'pese personne', 'misuratore di pressione', 'bilancia pesapersone'] },
      { nombre: 'Accesorios de belleza', sinonimos: ['accesorios de belleza', 'utensilios para manicura', 'manicura', 'pedicura', 'set de manicura', 'cortaunas', 'lima de unas', 'pinzas de depilar', 'brochas de maquillaje', 'esponja de maquillaje', 'neceser', 'espejo de maquillaje', 'espejo con luz', 'lampara uv unas', 'beauty accessories', 'manicure', 'nail', 'makeup brush', 'maniküre', 'manucure', 'pennelli trucco'] },
    ],
  },
];

/**
 * Temas FUERA de las 7 categorías aprobadas (no se fuerzan en ninguna): el clasificador los reconoce
 * para devolver `sin_clasificar` con un motivo claro en lugar de colarlos en otra categoría.
 * No son nodos del árbol ni categorías públicas.
 */
export interface TemaFueraDeTaxonomia { id: string; nombre: string; sinonimos: string[] }
export const FUERA_DE_TAXONOMIA: TemaFueraDeTaxonomia[] = [
  { id: 'software-licencias', nombre: 'Software y licencias', sinonimos: ['software', 'software profesional', 'licencia', 'licencias', 'licencias windows', 'licencias windows server', 'licencias office', 'licencia digital', 'clave de producto', 'product key', 'windows server', 'windows 10 pro', 'windows 11 pro', 'windows 11 home', 'windows 10 home', 'windows 7', 'windows 8', 'office 2016', 'office 2019', 'office 2021', 'office 2024', 'office home', 'office professional', 'microsoft 365', 'microsoft office', 'sql server', 'exchange server', 'skype server', 'rds cal', 'rds cals', 'user cal', 'device cal', 'cals', 'core add on', 'vmware', 'veeam', 'visio', 'project professional', 'antivirus', 'kaspersky', 'norton', 'mcafee', 'bitdefender', 'eset', 'panda dome', 'utilidades', 'editor de pdf', 'backup', 'optimizacion', 'actualizador de drivers', 'adobe acrobat', 'autocad', 'office hogar y estudiantes', 'office hogar y empresas', 'office hogar', 'movavi', 'acronis', 'cyber protect', 'nitro pdf', 'video editor', 'editor de video', 'ashampoo', 'malwarebytes', 'licencia de por vida', 'lizenz', 'licence', 'licenza'] },
  { id: 'moda-bolsos-equipaje', nombre: 'Moda, bolsos y equipaje', sinonimos: ['mochila', 'mochilas', 'mochilas para el colegio', 'mochila escolar', 'mochila de viaje', 'mochila portatil', 'mochila para portatil', 'macuto', 'macutos', 'bolso', 'bolsos', 'bolsos y mochilas', 'bolsos y mochilas de mujer', 'bolsos y maletas', 'bolsa de viaje', 'bolsas de viaje', 'bolsas para fines especiales', 'accesorios de viaje', 'maleta', 'maletas', 'maleta de cabina', 'bascula para maletas', 'luggage scales', 'luggage', 'backpack', 'backpacks', 'backpacks rucksacks', 'rucksack', 'rucksacke', 'bag', 'bags', 'handbag', 'handbags', 'women s bags handbags', 'sac a dos', 'sacs a dos', 'sac a main', 'sacs a main', 'femme sacs sacs a main', 'zaino', 'zaini', 'borsa', 'cartera', 'monedero', 'rinonera', 'moda', 'moda mujer', 'moda hombre', 'camiseta', 'camisetas', 'camisetas y tops', 'sudadera', 'pantalon', 'vestido', 'zapatos', 'calzado', 'calzado deportivo ropa y accesorios', 'gafas de sol', 'sunglasses', 'clothing', 'kleidung', 'vetements', 'abbigliamento'] },
  { id: 'joyeria-relojeria', nombre: 'Joyería y relojería clásica', sinonimos: ['joyeria', 'joyeria de moda', 'joyeria y accesorios', 'collar', 'pulsera', 'anillo', 'pendientes', 'colgante', 'jewelry', 'jewellery', 'schmuck', 'bijoux', 'gioielli', 'relojes de hombre', 'relojes de mujer', 'reloj para hombre', 'reloj para mujer', 'reloj hombre', 'reloj mujer', 'reloj analogico', 'reloj de cuarzo', 'reloj automatico', 'reloj mecanico', 'armbanduhr', 'montre homme', 'montre femme', 'orologio uomo', 'orologio donna'] },
  { id: 'infantil-juguetes', nombre: 'Infantil y juguetes', sinonimos: ['madres y ninos', 'bebe', 'bebes', 'actividad y engranaje', 'carrito de bebe', 'silla de coche bebe', 'juguete', 'juguetes', 'juguetes y aficiones', 'munecas y accesorios', 'muneca', 'peluche', 'lego', 'toys', 'spielzeug', 'jouets', 'giocattoli'] },
  {
    id: 'servicios-no-producto',
    nombre: 'Servicios y contenidos que no son productos',
    sinonimos: [
      // seguros de hogar y empleo doméstico (cierre de la ronda 1)
      'seguro de hogar', 'seguros de hogar', 'seguro hogar', 'seguros hogar', 'aseguradora', 'poliza de hogar', 'poliza hogar', 'comparador de seguros', 'empleo domestico', 'empleada de hogar', 'empleadas de hogar', 'empleado de hogar', 'servicio domestico', 'trabajo domestico', 'oferta de empleo', 'ofertas de empleo', 'hipoteca', 'hipotecas', 'alquiler de vivienda', 'home insurance', 'house insurance', 'domestic worker', 'housekeeping jobs', 'hausratversicherung', 'assurance habitation', 'assicurazione casa',
      // Ronda 2 (30/11/2026), comprobado con la investigación real («afiliación hogar», «hogar opiniones») y con los huecos
      // de Motor y Jardín: seguros de vehículo/personales («Seguro de moto barato» caía en Motociclismo), empleo y Seguridad
      // Social («del hogar»), inmobiliaria («Pisos en venta con piscina» caía en Piscinas) y contratos de suministros.
      // Solo frases de varias palabras: «seguro» o «venta» sueltos aparecen en títulos de productos reales.
      'seguro de coche', 'seguro coche', 'seguro de moto', 'seguro moto', 'seguro de patinete', 'seguro de bicicleta', 'seguro de bici', 'seguro de vida', 'seguro de salud', 'seguro medico', 'seguro de viaje', 'seguro de mascotas', 'seguro de decesos', 'poliza de seguro', 'car insurance', 'motorcycle insurance', 'kfz versicherung', 'assurance auto', 'assicurazione auto',
      'seguridad social', 'empleada del hogar', 'empleado del hogar', 'bolsa de empleo', 'oferta de trabajo', 'ofertas de trabajo', 'contrato de trabajo', 'servicio de limpieza', 'empresa de limpieza',
      'piso en venta', 'pisos en venta', 'casa en venta', 'casas en venta', 'chalet en venta', 'vivienda en venta', 'viviendas en venta', 'piso en alquiler', 'pisos en alquiler', 'alquiler de pisos', 'alquiler de piso', 'venta de pisos', 'venta de viviendas', 'comprar casa', 'comprar una casa', 'comprar piso', 'comprar un piso', 'comprar vivienda', 'inmobiliaria', 'agencia inmobiliaria', 'portal inmobiliario', 'real estate', 'immobilien', 'immobilier', 'immobiliare',
      'tarifa de luz', 'tarifa de gas', 'tarifa de fibra', 'fibra y movil',
    ],
  },
  // Excluida temporalmente por el propietario. Frases y productos inequívocos: «café» o «vino» sueltos atraparían cafeteras y vinotecas.
  { id: 'alimentacion', nombre: 'Alimentación y bebidas', sinonimos: ['alimentacion', 'alimentos', 'chocolate', 'cafe molido', 'cafe en grano', 'capsulas de cafe', 'aceite de oliva', 'galletas', 'snacks', 'frutos secos', 'jamon', 'embutidos', 'conservas', 'especias', 'cerveza artesana', 'vino tinto', 'vino blanco', 'bebida energetica', 'suplemento alimenticio', 'proteina en polvo', 'proteina whey', 'grocery', 'groceries', 'lebensmittel', 'schokolade', 'epicerie', 'alimentari'] },
  { id: 'mascotas', nombre: 'Mascotas', sinonimos: ['mascota', 'mascotas', 'articulos para mascotas', 'perro', 'gato', 'comedero', 'rascador', 'pet', 'pets', 'haustier', 'animaux', 'animali'] },
  { id: 'papeleria-oficina', nombre: 'Papelería y material de oficina', sinonimos: ['papeleria', 'material de oficina', 'boligrafo', 'cuaderno', 'agenda', 'archivador', 'grapadora', 'office supplies', 'burobedarf', 'fournitures de bureau', 'cancelleria'] },
];

/**
 * EXCLUSIONES EXPLÍCITAS (propietario, 05/12/2026): bebés/niños y moda quedan fuera AUNQUE el título contenga una palabra más fuerte de
 * otra categoría («Monitor de bebé» no es un monitor; una cremallera de bolso no es bricolaje). Una sola coincidencia de frase completa,
 * en el título o en la categoría de origen, excluye. Sólo términos inequívocos: «niño», «bolso», «botas» o «mochila» sueltos no están
 * (siguen decidiéndose por puntuación, porque hay equipamiento deportivo y de moto legítimo).
 */
export const EXCLUSIONES_EXPLICITAS: ReadonlyArray<{ tema: string; frases: string[] }> = [
  { tema: 'infantil-juguetes', frases: ['bebe', 'bebes', 'baby', 'babies', 'vigilabebes', 'recien nacido', 'biberon', 'biberones', 'chupete', 'chupetes', 'panal', 'panales', 'cochecito', 'cochecitos', 'sacaleches', 'lactancia', 'infantil', 'infantiles', 'para ninos', 'para ninas', 'para nino', 'para nina', 'madres ninos'] },
  { tema: 'moda-bolsos-equipaje', frases: ['moda mujer', 'moda hombre', 'camiseta', 'camisetas', 'sudadera', 'sudaderas', 'vestido mujer', 'vestido de mujer', 'vestidos de mujer', 'falda mujer', 'ropa interior', 'calzoncillos', 'lenceria', 'bolso mujer', 'bolso de mujer', 'bolsos de mujer', 'bolso de mano', 'zapatos mujer', 'zapatos de mujer', 'zapatos hombre', 'zapatos de hombre', 'bufanda', 'cremallera desmontable', 'cabeza cremallera', 'cabeza de cremallera', 'cabezal de cremallera', 'tirador de cremallera', 'tiradores de cremallera', 'deslizador de cremallera', 'zipper pull', 'zipper head', 'zipper slider'] },
];
/** Expresiones que contienen una palabra excluida pero no describen un producto excluido (se retiran antes de comparar). */
export const FRASES_QUE_NO_EXCLUYEN: readonly string[] = ['bloqueo infantil', 'bloqueo para ninos', 'seguro para ninos', 'seguridad para ninos', 'a prueba de ninos', 'proteccion infantil', 'baby blue', 'baby pink'];

/**
 * Categorías de ORIGEN que no dicen nada del tipo de producto (cajones de sastre de las redes): se
 * ignoran como señal y decide el título. Normalizadas (sin tildes, minúsculas).
 */
export const ORIGENES_GENERICOS: string[] = [
  'otros', 'otro', 'other', 'others', 'sonstige', 'autres', 'altro', 'varios', 'miscelanea', 'general',
  'awin', 'ebay', 'aliexpress', 'amazon', 'temu', 'packs', 'pack', 'accesorios', 'accessories', 'zubehor', 'accessoires', 'accessori',
  'electronica de consumo', 'hogar y jardin', 'deportes y ocio', 'relojes', 'watches', 'uhren', 'montres', 'orologi',
  'seguridad y proteccion', 'portabilidad', 'correas', 'accesorios y recambios', 'informatica y oficina', 'electronica inteligente',
  'relojes de pulsera', 'other watches', 'altro orologi e gioielli', 'piezas y accesorios vintage', 'vintage',
];

/**
 * Sinónimos que SOLO valen como categoría de ORIGEN (nunca en el título): son adjetivos o palabras tan
 * generales que en un título engañan («Cámara de seguridad Outdoor», «Sports Watch», «Taladro con motor»,
 * «Office Hogar y Estudiantes»). En la categoría de una red sí identifican la rama.
 */
export const SINONIMOS_SOLO_ORIGEN: Record<string, string[]> = {
  'electronica-tecnologia': ['electronica', 'tecnologia', 'informatica', 'computer', 'ordinateurs', 'electronica y tecnologia'],
  'hogar-cocina': ['hogar', 'casa', 'home', 'home garden', 'haus', 'maison', 'cocina', 'kitchen', 'kuche', 'cuisine', 'cucina'],
  'deportes-outdoor': ['deporte', 'deportes', 'outdoor', 'sports', 'sport', 'aire libre', 'freizeit', 'loisirs'],
  'motor-movilidad': ['motor', 'movilidad', 'motors', 'coche y moto'],
  'motor-movilidad--trail-adventure-y-touring': ['trail', 'adventure', 'touring'],
  'jardin-bricolaje-herramientas--terrazas-y-exterior': ['exterior', 'outdoor living'],
};

/* ───────────────────────────── aplanado ───────────────────────────── */
function aplanar(espec: Espec[], padre: NodoTaxonomia | null, salida: NodoTaxonomia[]): NodoTaxonomia[] {
  for (const e of espec) {
    const nivel = (padre ? padre.nivel + 1 : 1) as 1 | 2 | 3;
    const id = padre ? `${padre.id}--${slugTaxonomia(e.nombre)}` : (e.id ?? slugTaxonomia(e.nombre));
    const nodo: NodoTaxonomia = { id, nombre: e.nombre, padre: padre?.id ?? null, nivel };
    if (e.sinonimos?.length) nodo.sinonimos = [...e.sinonimos];
    if (e.legado?.length) nodo.legado = [...e.legado];
    salida.push(nodo);
    if (e.hijos?.length) aplanar(e.hijos, nodo, salida);
  }
  return salida;
}

/** Árbol aplanado (orden de recorrido en profundidad: raíz, sus subcategorías y familias, siguiente raíz…). */
export const TAXONOMIA: NodoTaxonomia[] = aplanar(ESPEC, null, []);

/** Los 7 ids raíz aprobados (orden del propietario). */
export const RAICES_APROBADAS = [
  'electronica-tecnologia',
  'electrodomesticos',
  'hogar-cocina',
  'jardin-bricolaje-herramientas',
  'deportes-outdoor',
  'motor-movilidad',
  'belleza-salud-cuidado-personal',
] as const;

/** Las 11 categorías actuales de producción (30/11/2026) que deben quedar mapeadas. */
export const CATEGORIAS_LEGADO = [
  'informatica', 'sonido', 'portabilidad', 'hogar', 'movilidad', 'fotografia-video', 'gaming',
  'herramientas-bricolaje', 'hogar--calefaccion', 'informatica--portatiles', 'accesorios-de-viaje',
] as const;

const POR_ID = new Map(TAXONOMIA.map((n) => [n.id, n]));
const POR_LEGADO = new Map<string, NodoTaxonomia>();
for (const n of TAXONOMIA) for (const l of n.legado ?? []) POR_LEGADO.set(l, n);

export function nodoPorId(id: string | null | undefined): NodoTaxonomia | undefined {
  return id ? POR_ID.get(id) : undefined;
}

/** Nodo nuevo al que apunta una categoría actual (para redirección 301 y migración). */
export function nodoPorLegado(idLegado: string | null | undefined): NodoTaxonomia | undefined {
  return idLegado ? POR_LEGADO.get(idLegado) : undefined;
}

/** Cadena de ancestros [raíz, sub, familia] de un nodo. */
export function rutaDe(id: string): NodoTaxonomia[] {
  const ruta: NodoTaxonomia[] = [];
  let n = POR_ID.get(id);
  while (n) { ruta.unshift(n); n = n.padre ? POR_ID.get(n.padre) : undefined; }
  return ruta;
}

export function hijosDe(id: string | null): NodoTaxonomia[] {
  return TAXONOMIA.filter((n) => n.padre === id);
}

/**
 * Id que obtendría HOY la categoría raíz si se crease por nombre con `createCategory()` (la API de
 * automatización no acepta id explícito). Para 6 de las 7 raíces NO coincide con el id del contrato:
 * ver informe (requiere admitir id explícito o crearlas con el nombre adecuado).
 */
export function idWebSiSeCreaPorNombre(nodo: NodoTaxonomia): string {
  return nodo.padre ? `${nodo.padre}--${slugTaxonomia(nodo.nombre)}` : slugTaxonomia(nodo.nombre);
}

/** Fichas que debe tener una subcategoría para mostrarse al público; con menos queda como candidata interna (las raíces no se ven afectadas). */
export const MINIMO_SUBCATEGORIA_VISIBLE = 3;
