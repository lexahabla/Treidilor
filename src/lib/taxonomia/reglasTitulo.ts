/**
 * ==============================================================================
 * TREIDILOR — REGLAS DE TÍTULO del clasificador (27/12/2026)
 * ==============================================================================
 * Salen de leer uno a uno los 881 títulos admisibles del 27/12. Dos efectos posibles y ninguno relaja nada:
 *   · `destino`: el título nombra sin ambigüedad OTRA subcategoría («Secador de uñas» no es un secador de pelo) → se coloca en ella;
 *   · `aviso`: pieza, consumible, venta mayorista o material ajeno → sigue donde estaba, pero lo revisa una persona.
 * Los patrones se comparan con el título normalizado (minúsculas, sin tildes ni signos). `cabeza` limita la búsqueda a lo que va antes de
 * «para / compatible / for»: lo que va detrás es el destino de la pieza, no el producto. Archivo PURO.
 * ==============================================================================
 */

export interface ReglaTitulo {
  id: string;
  patron: RegExp;
  /** sólo se mira el texto anterior al primer conector */
  cabeza?: boolean;
  excepto?: RegExp;
  /** prefijos de las subcategorías donde se aplica; sin él, en todas */
  en?: string[];
  destino?: string;
  aviso?: string;
}

const E = 'electronica-tecnologia--', H = 'hogar-cocina--', J = 'jardin-bricolaje-herramientas--', D = 'deportes-outdoor--', M = 'motor-movilidad--', B = 'belleza-salud-cuidado-personal--', A = 'electrodomesticos--';

export const REGLAS_TITULO: ReadonlyArray<ReglaTitulo> = Object.freeze([
  /* ── avisos generales ── */
  { id: 'mayorista_o_personalizado', patron: /\b(oem|odm|al por mayor|venta mayorista|logotipo personalizado|personalizad[oa]s? con (logo|logotipo|foto))\b/, aviso: 'venta_mayorista_o_personalizada' },
  { id: 'armas', patron: /\b(armas? de fuego|municion(es)?|airsoft|paintball|portafusil|pistolera)\b/, aviso: 'material_de_armas' },
  { id: 'repuesto', patron: /\b(piezas? de (repuesto|recambio|reparacion|aspiradora\w*)|de (repuesto|recambio)|reemplaz(a|o|os))\b/, excepto: /\b(con|incluye|incluido|incluidos|mas)\b.{0,40}\b(de (repuesto|recambio)|reemplazo)\b|^(\S+ ){0,2}(fregona|mopa)\b/, aviso: 'recambio_o_accesorio(repuesto)' },
  { id: 'celda_suelta', patron: /^(\S+ ){0,4}bateria\b.*\b(18650|21700|26650|lipo)\b/, aviso: 'bateria_o_celda_suelta' },
  { id: 'bateria_estacionaria', patron: /\bbateria (gel )?plomo\b/, excepto: /\bmotos?\b/, aviso: 'bateria_estacionaria' },
  { id: 'cargador_de_vehiculo', patron: /\bcargador\b.*\b(42v|54 6v|48v|patinete|autoequilibr\w*)\b/, excepto: /\b(coche|mechero)\b.*\busb\b/, en: [E], aviso: 'cargador_de_patinete_o_bicicleta' },
  { id: 'sanitario', patron: /\b(glucosa|glucometro|tiras reactivas|ferulas?|cateter)\b/, aviso: 'producto_sanitario' },
  { id: 'electronica_de_taller', patron: /\b(resistencias? smd|placa de desarrollo|bga|esp32|lilygo|termostato ntc|sonda de temperatura|sensor de temperatura ntc|rele de arranque)\b/, excepto: /^estacion de soldadura\b/, aviso: 'componente_de_reparacion' },
  { id: 'refrigeracion', patron: /\b(r410a|r22|refrigerante|manguera de fluoruro|aire acondicionado)\b/, en: [`${J}riego`, `${H}limpieza-domestica`], aviso: 'material_de_climatizacion' },
  { id: 'uso_industrial', patron: /\b(industrial(es)?|hosteleria)\b/, en: [A, B], aviso: 'uso_industrial' },
  { id: 'modelo_concreto', patron: /^para\b/, en: [M, E], aviso: 'recambio_o_accesorio(para_un_modelo)' },

  /* ── belleza ── */
  { id: 'unas', patron: /\b(secador(es)? de unas|lampara (de|para) (manicura|unas)|lampara uv)\b/, en: [B], destino: `${B}accesorios-de-belleza` },
  { id: 'pestanas_y_labial', patron: /\b(soporte de lapiz labial|(cepillos?|almohadillas)\b.*\b(cejas|pestanas))\b/, en: [B], destino: `${B}accesorios-de-belleza` },
  { id: 'cortapelos', patron: /\b(cortadora de (pelo|cabello)|maquina de cortar (el )?(pelo|cabello)|cortapelos)\b/, en: [B], destino: `${B}afeitado-y-depilacion` },
  { id: 'cabezal_belleza', patron: /^(\S+ ){0,4}cabezal(es)? de\b/, en: [B], aviso: 'recambio_o_accesorio(cabezal)' },

  /* ── deportes ── */
  { id: 'saco_de_dormir', patron: /\bsacos? de dormir\b/, en: [D], destino: `${D}camping` },
  { id: 'telescopio', patron: /\b(telescopios?|monocular(es)?|binoculares|prismaticos)\b/, cabeza: true, en: [D], destino: `${D}aventura-y-supervivencia` },
  { id: 'chaleco_correr', patron: /\bchaleco\b.*\b(correr|running)\b/, en: [D], destino: `${D}running` },
  { id: 'motor_de_bici', patron: /\b(kit de motor|motor electrico|mid motor|motor sin escobillas|kit de conversion)\b/, en: [D, M], excepto: /\b(motocicleta|coche)\b/, aviso: 'recambio_o_accesorio(motor_de_bicicleta)' },
  { id: 'reloj_en_deporte', patron: /\breloj\b/, cabeza: true, en: [D], aviso: 'reloj_fuera_de_su_subcategoria' },
  { id: 'parche', patron: /\bparches?\b/, cabeza: true, en: [D], aviso: 'recambio_o_accesorio(parche)' },
  { id: 'patinete_en_ciclismo', patron: /\bhoverwith|evercross\b/, en: [`${D}ciclismo`], aviso: 'vehiculo_fuera_de_su_subcategoria' },

  /* ── electrónica ── */
  { id: 'camara_vigilancia', patron: /\b(camaras?\b.*\b(seguridad|vigilancia|videovigilancia|cctv|ptz|ip)|videovigilancia|cctv)\b/, en: [`${E}fotografia`], destino: `${E}domotica` },
  { id: 'camara_falsa', patron: /\bcamaras?\b.*\b(falsas?|simuladas?)\b/, aviso: 'camara_simulada' },
  { id: 'red_wifi', patron: /\b(enrutador(es)?|router|repetidor|extensor(es)? (de )?(wifi|router)|amplificador de senal|sistema de malla|adaptador wifi|tarjeta (wifi|de red)|wi fi 6e|wifi 6e|ax210)\b/, en: [E, D], excepto: /\b(fresadora|camara|kvm|hdmi|interruptor)\b/, destino: `${E}redes-y-conectividad` },
  { id: 'cable_en_audio', patron: /\b(displayport|hdmi|gafas 3d)\b/, en: [`${E}audio`], aviso: 'recambio_o_accesorio(cable_o_gafas)' },
  { id: 'lector_de_tarjetas', patron: /\blector(es)? de tarjetas\b/, en: [E], destino: `${E}accesorios-electronicos` },
  { id: 'almacenaje_domestico', patron: /\b((caja|cajas|estantes?|cajon(es)?) (de almacenamiento|organizador(a|as|es)?)\b(?!.*\b(ssd|sd|microsd|disco)\b))/, en: [E], excepto: /\btarjetas\b/, destino: `${H}organizacion-y-almacenaje` },
  { id: 'sai', patron: /\b(mini ups|ups portatil|ups|alimentacion ininterrumpida|saturnpsu)\b/, en: [`${E}componentes`, `${E}accesorios`], aviso: 'fuente_de_alimentacion_especial' },
  { id: 'filamento', patron: /\bfilamentos?\b/, en: [E], aviso: 'consumible_de_impresora_3d' },
  { id: 'kvm', patron: /\b(kvm|puerto usb c a)\b/, en: [E], destino: `${E}accesorios-electronicos` },
  { id: 'pantalla_proyector', patron: /\bpantallas? de (proyector|proyeccion)\b/, cabeza: true, en: [`${E}televisores`], aviso: 'recambio_o_accesorio(pantalla_de_proyector)' },
  { id: 'arnes_gopro', patron: /\b(correa|arnes)\b.*\bgopro\b/, en: [E], destino: `${E}fotografia-y-video` },
  { id: 'soporte_movil_coche', patron: /\bsoporte\b.*\b(telefono|movil)\b.*\b(coche|automovil|audi)\b/, en: [`${E}smartphones`], destino: `${M}automovil-y-accesorios` },
  { id: 'soporte_movil_moto', patron: /\bsoporte\b.*\b(telefono|movil)\b.*\b(motocicleta|moto)\b/, en: [`${E}smartphones`], destino: `${M}accesorios-y-equipaje-moto` },
  { id: 'accesorio_de_movil', patron: /\b(fundas?|carcasas?|protector(es)?|soportes?|bolsa|brazalete|cadena|cuerda|rinonera|alfombrilla|antena|abridor|anillo)\b/, cabeza: true, excepto: /^(\S+ ){0,3}(smartphone|telefono (movil )?(xiaomi|samsung|motorola|doogee|oukitel|blackview|ulefone))\b/, en: [`${E}smartphones`], destino: `${E}accesorios-electronicos` },
  { id: 'estuche_de_tarjetas', patron: /\b(estuche|funda|tarjetero)\b.*\btarjetas\b/, en: [`${E}componentes`, `${E}fotografia`], destino: `${E}accesorios-electronicos` },

  { id: 'molinillo_manual', patron: /\bmolinillo\b.*\bmanual\b/, en: [`${A}cafeteras`], destino: `${H}menaje-y-utensilios` },
  { id: 'molinillo', patron: /\bmolinillo\b/, cabeza: true, excepto: /\bmanual\b|^(\S+ ){0,3}cafetera\b/, en: [`${A}cafeteras`], destino: `${A}pequenos-electrodomesticos` },

  /* ── hogar ── */
  { id: 'filtro_de_aspiradora', patron: /\b(filtro|bolsa)\b.*\b(aspirador\w*|succion|piscina)\b/, cabeza: false, en: [H, `${A}aspiradoras`], excepto: /^(\S+ ){0,3}aspirador\w*\b/, aviso: 'recambio_o_accesorio(filtro)' },
  { id: 'capsula', patron: /\bcapsulas? (de cafe )?reutilizables?|capsula de cafe\b/, en: [H], aviso: 'recambio_o_accesorio(capsula)' },
  { id: 'accesorio_de_freidora', patron: /\bfreidora de aire\b/, en: [H], aviso: 'recambio_o_accesorio(freidora)' },
  { id: 'gotero_cafe', patron: /\bgotero de cafe\b/, en: [H], destino: `${H}menaje-y-utensilios` },
  { id: 'despertador', patron: /\bdespertador(es)?\b/, en: [H], destino: `${H}accesorios-del-hogar` },
  { id: 'ruedas', patron: /^ruedas?\b/, en: [H], aviso: 'recambio_o_accesorio(ruedas)' },
  { id: 'luz_en_dormitorio', patron: /\b(luces led|foco led|focos led|downlight)\b/, cabeza: true, en: [`${H}dormitorio`], destino: `${H}iluminacion` },
  { id: 'cabeza_de_coche', patron: /\breposacabezas de (auto|coche)\b/, en: [H], destino: `${M}automovil-y-accesorios` },
  { id: 'linterna_frontal', patron: /\b(linterna frontal|lampara de cabeza|faro led)\b/, en: [H], destino: `${D}camping` },
  { id: 'luz_de_emergencia', patron: /\b(luz|luces|lampara)\b.*\b(advertencia|estroboscopic\w*)\b/, excepto: /\b(motocicletas?|moto)\b/, aviso: 'senalizacion_profesional' },
  { id: 'persiana_domotica', patron: /\binterruptor\b.*\bpersianas?\b|\bpersianas? interruptor\b/, en: [H], destino: `${E}domotica` },
  { id: 'maquina_textil', patron: /\b(tufting|maquina cortadora)\b/, en: [`${H}textiles`], aviso: 'maquinaria_textil' },
  { id: 'grifo_de_cocina', patron: /\bgrifo\b.*\bcocina\b/, en: [`${H}bano`], aviso: 'recambio_o_accesorio(grifo_de_cocina)' },

  /* ── herramientas y jardín ── */
  { id: 'cortacesped', patron: /\b(cortadora|podadora|recortadora) de cesped\b/, en: [J, B], destino: `${J}maquinaria-de-jardin` },
  { id: 'medidor_distancia', patron: /\b(medidor de distancia|telemetro)\b/, en: [J], destino: `${J}herramientas-manuales` },
  { id: 'soldadura', patron: /\b(estacion de soldadura|kit de soldador)\b/, cabeza: true, en: [J], excepto: /\bboquillas?\b/, destino: `${J}taller-y-maquinaria` },
  { id: 'lavado_a_presion', patron: /\bpistola de lavado\b/, en: [`${J}herramientas-electricas`], destino: `${J}taller-y-maquinaria` },
  { id: 'consumible_de_taller', patron: /\b(arandelas?|plantillas?|virolas?|boquillas? (original|de limpieza)|limpieza de boquillas?|limpiador de cuchillas)\b/, en: [J], aviso: 'recambio_o_accesorio(consumible_de_taller)' },

  /* ── moto ── */
  { id: 'intercomunicador', patron: /\b(intercomunicador(es)?|interfono|auriculares\b.*\bcasco)\b/, en: [M, `${E}audio`], excepto: /\b(carplay|navegador|gps)\b/, destino: `${M}cascos-y-equipamiento-motorista` },
  { id: 'carplay_moto', patron: /\b(carplay|android auto|navegacion gps|gps navegacion|navegador)\b/, en: [M], destino: `${M}navegacion-y-seguridad` },
  { id: 'equipo_motorista', patron: /\b(guantes?|pasamontanas|cascos?)\b/, cabeza: true, en: [`${M}motociclismo`], excepto: /\b(almohadillas|visera|red)\b/, destino: `${M}cascos-y-equipamiento-motorista` },
  { id: 'recambio_moto', patron: /\b(pastillas de freno|cilindro de embrague|bateria (de )?motos?|bateria ytx\w*|silenciador|kit de cuna de valvula|junta de placa|luz de senal|luz led de intermitentes|separadores de luces|estribos)\b/, en: [`${M}motociclismo`], destino: `${M}recambios-y-mantenimiento-moto` },
  { id: 'elevador', patron: /\b(elevador hidraulico|soporte de paddock|caballete)\b/, en: [M], destino: `${M}recambios-y-mantenimiento-moto` },
]);

/** Subcategorías con un producto principal claro: ahí una de estas piezas, nombrada ANTES que el producto (o sin él), es un accesorio. */
const PRINCIPAL: ReadonlyArray<{ en: string; aparato: RegExp; pieza: RegExp; excepto?: RegExp }> = [
  { en: `${E}consolas-y-videojuegos`, aparato: /^(consolas?|videoconsolas?|control|controlador(es)?|gamepads?|mandos?|joystick|stick|anbernic)$/, pieza: /^(baterias?|carcasas?|fundas?|adaptador(es)?|cables?|soportes?|cargador(es)?|blueretro)$/ },
  { en: `${E}gaming-y-accesorios`, aparato: /^(consolas?|control|controlador(es)?|gamepads?|mandos?|joystick|volante|auriculares|cascos|teclados?|raton(es)?|sillas?|mesas?|monitor(es)?)$/, pieza: /^(baterias?|carcasas?|adaptador(es)?|cargador(es)?)$/ },
  { en: `${E}tablets`, aparato: /^(tablets?|tabletas?|ipad|kindle)$/, pieza: /^(fundas?|soportes?|lapiz|protector(es)?|teclados?|cargador(es)?|cables?)$/ },
  { en: `${E}portatiles-y-sobremesa`, aparato: /^(laptops?|ordenador(es)?|pc|macbook)$/, pieza: /^(soportes?|palos?|baterias?|interruptor(es)?|cargador(es)?|adaptador(es)?|fundas?)$/, excepto: /\bpara (ordenador(es)?|portatil(es)?|laptops?|macbook|notebook)\b/ },
  { en: `${J}herramientas-electricas`, aparato: /^(amoladoras?|taladros?|pulidoras?|sierras?|lijadoras?|pistolas?|multiherramientas?|atornillador(es)?|fresadoras?|rotativas?)$/, pieza: /^(baterias?|boquillas?|base|discos?|brocas?|cargador(es)?)$/ },
  { en: `${M}bicicletas-electricas`, aparato: /^bicicletas?$/, pieza: /^(baterias?|cargador(es)?|motor|kit|ruedas?|controlador)$/ },
  { en: `${M}patinetes-electricos`, aparato: /^(patinetes?|scooter)$/, pieza: /^(baterias?|cargador(es)?|motor|ruedas?|neumaticos?|controlador)$/ },
];

const CONECTOR = / (para|compatible|compatibles|for|fur|pour) /;

/** Primera regla que se cumple. Un aviso gana siempre a un destino: ante la duda decide una persona. */
export function reglaDeTitulo(normalizado: string, subcategoria: string | null): { destino?: string; aviso?: string; id: string } | null {
  if (!normalizado) return null;
  const sub = subcategoria ?? '';
  const cabeza = normalizado.split(CONECTOR)[0];
  const cumple = (r: ReglaTitulo) => (!r.en || r.en.some((p) => sub.startsWith(p))) && r.patron.test(r.cabeza ? cabeza : normalizado) && !r.excepto?.test(normalizado);
  const aviso = REGLAS_TITULO.find((r) => r.aviso && cumple(r));
  if (aviso) return { id: aviso.id, aviso: aviso.aviso };
  const destino = REGLAS_TITULO.find((r) => r.destino && r.destino !== sub && cumple(r));
  if (destino) return { id: destino.id, destino: destino.destino };
  const p = PRINCIPAL.find((x) => sub === x.en);
  if (p && !p.excepto?.test(normalizado)) {
    const tokens = cabeza.split(' ');
    const pieza = tokens.findIndex((t) => p.pieza.test(t)), aparato = tokens.findIndex((t) => p.aparato.test(t));
    if (pieza >= 0 && (aparato < 0 || pieza < aparato)) return { id: 'accesorio_antes_del_producto', aviso: `recambio_o_accesorio(${tokens[pieza]})` };
  }
  return null;
}
