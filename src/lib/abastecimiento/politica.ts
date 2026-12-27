/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · POLÍTICA DE INCORPORACIÓN AUTOMÁTICA
 * ==============================================================================
 * `abastecimiento-politica.json` (carpeta de datos). Si no existe o está mal,
 * se usan los valores por defecto SEGUROS:
 *   - autoimportacion = false y autopublicacion = false (importar = publicar:
 *     toda ficha de products.json es pública, catalog.ts no tiene borradores);
 *   - piloto: 5 productos nuevos al día como máximo;
 *   - sólo mercado ES; clasificación al menos «probable»; identificador,
 *     fuente verificable (sincronizada hace ≤ 14 días), enlace de afiliado
 *     válido, envío al mercado verificado.
 * Reglas por red / categoría / mercado: se combinan con la por defecto y gana
 * SIEMPRE la más restrictiva (un ámbito no puede relajar otro).
 * Un valor no válido del archivo se ignora (se conserva el por defecto) y se
 * informa en `errores`; cualquier error BLOQUEA la escritura real
 * (`politica_con_errores` en `ejecutarLote`): la política falla cerrada.
 *
 * Ronda 2 (30/11/2026):
 *   - ESCALONES de volumen: piloto 5 → 10 → 25 → 50 al día. Por defecto sólo
 *     se permite el piloto (`escalonMaximo: 1`) y la promoción es una PROPUESTA
 *     (`promocionAutomatica: false`). Criterios en `escalones.ts`.
 *   - Umbrales de la PARADA AUTOMÁTICA (`parada`) y presupuesto diario de
 *     llamadas externas (`presupuestoApiDiario`, 0: el circuito usa la caché).
 *   - CONTROLES DE CALIDAD del integrador (`calidad`):
 *       · precio mínimo 5 € (por debajo, nunca autopublicación);
 *       · eBay + marca premium en el título → revisión;
 *       · eBay + «original/oficial/genuino» en el título → revisión;
 *       · por lote: 1 por modelo o título casi idéntico, 1 por vendedor y
 *         2 por subcategoría (se aplican en `lotes.ts`).
 *   - Por ámbito (red/categoría/mercado) también `precioMinimo` (gana el mayor)
 *     y `presupuestoApiDiario` (gana el menor). El resto de dimensiones ya las
 *     cubrían las reglas existentes: proveedor/categoría/país (`porRed`,
 *     `porCategoria`, `porMercado`), calidad del dato (identificador, imagen y
 *     precio válidos los exige `candidatos.ts`), antigüedad
 *     (`maxDiasSincronizacion`), validación del enlace (`exigirEnlaceAfiliado`
 *     + atribución verificada), volumen (`limiteDiario`) y confianza de la
 *     clasificación (`confianzaMinima`).
 * ==============================================================================
 */
import { estaEnEspanol } from '../comercio/idioma';
import { campanaEbayPropia, ebayCampaignId, hasAffiliateTracking, withEbayCampaign } from '../purchaseUrl';
import { ARCHIVO_POLITICA, escribirJson, leerJson } from './almacen';
import type { Candidato, ConfianzaClasificacion, ControlesCalidad, CriteriosPromocion, Escalon, Politica, PoliticaComercio, PoliticaDescubrimiento, PoliticaTaxonomia, ReglaPolitica, UmbralesParada } from './tipos';

/** Escalones propuestos: piloto 5 → 10 → 25 → 50 productos nuevos al día. */
export const ESCALONES_POR_DEFECTO: Escalon[] = [
  { id: 'piloto', limiteDiario: 5 },
  { id: 'escalon-2', limiteDiario: 10 },
  { id: 'escalon-3', limiteDiario: 25 },
  { id: 'escalon-4', limiteDiario: 50 },
];

export const CRITERIOS_POR_DEFECTO: CriteriosPromocion = {
  ventanaLotes: 5,
  diasEstabilidad: 7,
  tasaErrorMaxima: 0,
  duplicadosMaximos: 0,
  lotesRevertidosMaximos: 0,
  atribucionMinima: 1,
  integridadObligatoria: true,
};

export const PARADA_POR_DEFECTO: UmbralesParada = { variacionPrecioMaxima: 0.5, maxRevisionPorLote: 3 };

/** Marcas con riesgo de falsificación o de no ser nuevas en eBay (lista configurable en `calidad.marcasPremium`). */
export const MARCAS_PREMIUM_POR_DEFECTO = ['apple', 'airpods', 'iphone', 'ipad', 'samsung', 'galaxy', 'sony', 'bose', 'dyson', 'garmin', 'nintendo', 'playstation', 'xbox'];

export const CALIDAD_POR_DEFECTO: ControlesCalidad = {
  precioMinimo: 5,
  marcasPremium: MARCAS_PREMIUM_POR_DEFECTO,
  redesMarcaPremiumRevision: ['ebay'],
  redesAfirmacionOriginalRevision: ['ebay'],
  descuentoMaximo: 0.85,
  porLote: { maxPorModelo: 1, maxPorVendedor: 1, maxPorSubcategoria: 2 },
};

export const DESCUBRIMIENTO_POR_DEFECTO: PoliticaDescubrimiento = {
  activo: false,
  horaUTC: 3,
  redes: { aliexpress: true, ebay: false, awin: false, cj: false, admitad: false },
  consultasPorRonda: { aliexpress: 30, ebay: 10, awin: 1, cj: 10, admitad: 10 },
  minimoPorRaiz: 2,
  enfriamientoDias: 3,
  resultadosPorConsulta: 20,
  erroresParaPausa: 3,
  pausaHoras: 24,
  retencionDias: 45,
  maxCache: 6000,
  paginasMaximas: 5,
  refrescosPorRonda: 2,
  comprobacionesPorRonda: 0,
  filtrosProveedor: false,
};

export const TAXONOMIA_POR_DEFECTO: PoliticaTaxonomia = { crearCategorias: false, minimoCandidatos: 3, minimoVendedores: 2 };

export const COMERCIO_POR_DEFECTO: PoliticaComercio = { modo: 'off', umbralSeleccion: 80, maxPorEjecucion: 5, maxDiarias: 20, horaUTC: 4, consultasInvestigacion: 4, consultasTipo: 5, consultasCompetencia: 4, portada: false, fichasPorCiclo: 15, autorizaciones: [] };

/** Cada permiso exige fecha válida y la referencia de la confirmación recibida; cualquier defecto es error y bloquea (falla cerrada). */
function leerAutorizaciones(raw: unknown, errores: string[]): PoliticaComercio['autorizaciones'] {
  if (!Array.isArray(raw) || raw.length > 20) { errores.push('comercio.autorizaciones: lista de hasta 20 registros'); return []; }
  const fecha = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));
  const permiso = (v: unknown, ruta: string) => {
    const o = v as { en?: unknown; referencia?: unknown } | null;
    if (!o || typeof o !== 'object' || !fecha(o.en) || typeof o.referencia !== 'string' || o.referencia.trim().length < 10 || o.referencia.length > 300) { errores.push(`${ruta}: {en: fecha, referencia: texto de 10 a 300 caracteres}`); return undefined; }
    return { en: o.en as string, referencia: o.referencia.trim() };
  };
  const out: PoliticaComercio['autorizaciones'] = [];
  for (const [i, x] of raw.entries()) {
    const r = x as Record<string, unknown> | null;
    const ruta = `comercio.autorizaciones[${i}]`;
    if (!esObj(r) || typeof r.anunciante !== 'string' || !/^\d{1,10}$/.test(r.anunciante)) { errores.push(`${ruta}.anunciante: identificador numérico de Awin`); continue; }
    if (r.adhesion !== undefined && !fecha(r.adhesion)) errores.push(`${ruta}.adhesion: fecha ISO`);
    if (r.feedId !== undefined && (typeof r.feedId !== 'string' || !/^\d{1,10}$/.test(r.feedId))) errores.push(`${ruta}.feedId: numérico`);
    out.push({
      anunciante: r.anunciante,
      ...(fecha(r.adhesion) ? { adhesion: r.adhesion as string } : {}),
      ...(r.contenido !== undefined ? { contenido: permiso(r.contenido, `${ruta}.contenido`) } : {}),
      ...(typeof r.feedId === 'string' && /^\d{1,10}$/.test(r.feedId) ? { feedId: r.feedId } : {}),
    });
  }
  return out;
}

function leerComercio(raw: unknown, errores: string[]): PoliticaComercio {
  const c = { ...COMERCIO_POR_DEFECTO, autorizaciones: [] as PoliticaComercio['autorizaciones'] };
  if (raw === undefined) return c;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { errores.push('comercio: no es un objeto'); return c; }
  const r = raw as Record<string, unknown>;
  if (r.modo !== undefined) { if (r.modo === 'off' || r.modo === 'dry' || r.modo === 'auto') c.modo = r.modo; else errores.push('comercio.modo: off, dry o auto'); }
  if (r.portada !== undefined) { if (typeof r.portada === 'boolean') c.portada = r.portada; else errores.push('comercio.portada: true/false'); }
  if (r.autorizaciones !== undefined) c.autorizaciones = leerAutorizaciones(r.autorizaciones, errores);
  const rangos = { umbralSeleccion: [80, 100], maxPorEjecucion: [0, 5], maxDiarias: [0, 20], horaUTC: [0, 23], consultasInvestigacion: [0, 12], consultasCompetencia: [0, 8], consultasTipo: [0, 8], fichasPorCiclo: [0, 30] } as const;
  for (const [k, [min, max]] of Object.entries(rangos) as Array<[keyof typeof rangos, readonly [number, number]]>) {
    const v = r[k];
    if (v === undefined) continue;
    if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max) c[k] = v; else errores.push(`comercio.${k}: entero ${min}-${max}`);
  }
  return c;
}

/** Interruptor de publicación del motor comercial: descubrimiento encendido y `CATALOG_AUTOIMPORT_ENABLED` distinto de "false" (parada de emergencia por entorno). */
export function interruptorComercialActivo(): boolean {
  const v = (n: string) => String(process.env[n] ?? '').trim().toLowerCase();
  return v('CATALOG_DISCOVERY_ENABLED') === 'true' && v('CATALOG_AUTOIMPORT_ENABLED') !== 'false';
}

export const ORDEN_CONFIANZA: ConfianzaClasificacion[] = ['sin_clasificar', 'dudosa', 'probable', 'segura'];

export function politicaPorDefecto(): Politica {
  return {
    version: 1,
    autoimportacion: false,
    autopublicacion: false,
    limiteDiario: 5,
    mercados: ['ES'],
    porDefecto: {
      permitido: true,
      confianzaMinima: 'probable',
      exigirIdentificador: true,
      exigirFuenteVerificable: true,
      exigirEnlaceAfiliado: true,
      exigirDisponibilidadMercado: true,
      maxDiasSincronizacion: 14,
    },
    porRed: {},
    porCategoria: {},
    porMercado: {},
    colaRevision: 'import-review.json',
    escalones: ESCALONES_POR_DEFECTO.map((e) => ({ ...e })),
    escalonMaximo: 1,
    promocionAutomatica: false,
    criteriosPromocion: { ...CRITERIOS_POR_DEFECTO },
    parada: { ...PARADA_POR_DEFECTO },
    calidad: structuredClone(CALIDAD_POR_DEFECTO),
    descubrimiento: structuredClone(DESCUBRIMIENTO_POR_DEFECTO),
    taxonomia: { ...TAXONOMIA_POR_DEFECTO },
    ebayCampanaValidada: false,
    comercio: { ...COMERCIO_POR_DEFECTO },
    exigirInformacionComercial: true,
    presupuestoApiDiario: 0,
    reservaProgramadaApi: 70,
    horaEjecucionUTC: 6,
    diasPrecioCaducado: 14,
    actualizadaEn: null,
  };
}

const esObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const LIMITE_MAXIMO = 500;

function leerRegla(raw: unknown, ruta: string, errores: string[]): ReglaPolitica {
  const r: ReglaPolitica = {};
  if (!esObj(raw)) { if (raw !== undefined) errores.push(`${ruta}: no es un objeto`); return r; }
  for (const k of ['permitido', 'exigirIdentificador', 'exigirFuenteVerificable', 'exigirEnlaceAfiliado', 'exigirDisponibilidadMercado'] as const) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] === 'boolean') r[k] = raw[k] as boolean; else errores.push(`${ruta}.${k}: debe ser true/false`);
  }
  if (raw.confianzaMinima !== undefined) {
    if (ORDEN_CONFIANZA.includes(raw.confianzaMinima as ConfianzaClasificacion)) r.confianzaMinima = raw.confianzaMinima as ConfianzaClasificacion;
    else errores.push(`${ruta}.confianzaMinima: valor no válido`);
  }
  for (const k of ['maxDiasSincronizacion', 'limiteDiario', 'presupuestoApiDiario'] as const) {
    if (raw[k] === undefined) continue;
    const n = raw[k];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITE_MAXIMO) r[k] = n; else errores.push(`${ruta}.${k}: entero 0-${LIMITE_MAXIMO}`);
  }
  if (raw.precioMinimo !== undefined) {
    const n = raw.precioMinimo;
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100_000) r.precioMinimo = n; else errores.push(`${ruta}.precioMinimo: número ≥ 0`);
  }
  return r;
}

const entero = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const fraccion = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const listaTextos = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim().length > 0 && x.length <= 60);

/** Escalones: 1-10, ids únicos y límites ESTRICTAMENTE crecientes (1-LIMITE_MAXIMO). Inválidos → error (falla cerrada). */
function leerEscalones(raw: unknown, errores: string[]): Escalon[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 10) { errores.push('escalones: lista de 1 a 10 escalones'); return null; }
  const out: Escalon[] = [];
  for (const [i, e] of raw.entries()) {
    if (!esObj(e) || typeof e.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(e.id) || !entero(e.limiteDiario, 1, LIMITE_MAXIMO)) {
      errores.push(`escalones[${i}]: { id: [a-z0-9-], limiteDiario: entero 1-${LIMITE_MAXIMO} }`); return null;
    }
    if (out.some((o) => o.id === e.id)) { errores.push(`escalones[${i}]: id repetido`); return null; }
    if (out.length && (e.limiteDiario as number) <= out[out.length - 1].limiteDiario) { errores.push(`escalones[${i}]: el límite debe ser mayor que el del escalón anterior`); return null; }
    out.push({ id: e.id, limiteDiario: e.limiteDiario as number });
  }
  return out;
}

function leerCriterios(raw: unknown, errores: string[]): CriteriosPromocion {
  const c = { ...CRITERIOS_POR_DEFECTO };
  if (raw === undefined) return c;
  if (!esObj(raw)) { errores.push('criteriosPromocion: no es un objeto'); return c; }
  for (const k of ['ventanaLotes', 'diasEstabilidad', 'duplicadosMaximos', 'lotesRevertidosMaximos'] as const) {
    if (raw[k] === undefined) continue;
    if (entero(raw[k], k === 'ventanaLotes' ? 1 : 0, 365)) c[k] = raw[k] as number; else errores.push(`criteriosPromocion.${k}: entero`);
  }
  for (const k of ['tasaErrorMaxima', 'atribucionMinima'] as const) {
    if (raw[k] === undefined) continue;
    if (fraccion(raw[k])) c[k] = raw[k] as number; else errores.push(`criteriosPromocion.${k}: número entre 0 y 1`);
  }
  if (raw.integridadObligatoria !== undefined) {
    if (typeof raw.integridadObligatoria === 'boolean') c.integridadObligatoria = raw.integridadObligatoria; else errores.push('criteriosPromocion.integridadObligatoria: true/false');
  }
  return c;
}

function leerParada(raw: unknown, errores: string[]): UmbralesParada {
  const u = { ...PARADA_POR_DEFECTO };
  if (raw === undefined) return u;
  if (!esObj(raw)) { errores.push('parada: no es un objeto'); return u; }
  if (raw.variacionPrecioMaxima !== undefined) {
    if (fraccion(raw.variacionPrecioMaxima) && raw.variacionPrecioMaxima > 0) u.variacionPrecioMaxima = raw.variacionPrecioMaxima; else errores.push('parada.variacionPrecioMaxima: número >0 y ≤1');
  }
  if (raw.maxRevisionPorLote !== undefined) {
    if (entero(raw.maxRevisionPorLote, 0, LIMITE_MAXIMO)) u.maxRevisionPorLote = raw.maxRevisionPorLote; else errores.push('parada.maxRevisionPorLote: entero');
  }
  return u;
}

function leerCalidad(raw: unknown, errores: string[]): ControlesCalidad {
  const c = structuredClone(CALIDAD_POR_DEFECTO);
  if (raw === undefined) return c;
  if (!esObj(raw)) { errores.push('calidad: no es un objeto'); return c; }
  if (raw.precioMinimo !== undefined) {
    if (typeof raw.precioMinimo === 'number' && Number.isFinite(raw.precioMinimo) && raw.precioMinimo >= 0) c.precioMinimo = raw.precioMinimo; else errores.push('calidad.precioMinimo: número ≥ 0');
  }
  for (const k of ['marcasPremium', 'redesMarcaPremiumRevision', 'redesAfirmacionOriginalRevision'] as const) {
    if (raw[k] === undefined) continue;
    if (listaTextos(raw[k])) c[k] = (raw[k] as string[]).map((x) => x.trim().toLowerCase()); else errores.push(`calidad.${k}: lista de textos`);
  }
  if (raw.descuentoMaximo !== undefined) {
    if (fraccion(raw.descuentoMaximo) && raw.descuentoMaximo > 0) c.descuentoMaximo = raw.descuentoMaximo; else errores.push('calidad.descuentoMaximo: número >0 y ≤1');
  }
  if (raw.porLote !== undefined) {
    if (!esObj(raw.porLote)) errores.push('calidad.porLote: no es un objeto');
    else for (const k of ['maxPorModelo', 'maxPorVendedor', 'maxPorSubcategoria'] as const) {
      const v = raw.porLote[k];
      if (v === undefined) continue;
      if (entero(v, 1, LIMITE_MAXIMO)) c.porLote[k] = v; else errores.push(`calidad.porLote.${k}: entero 1-${LIMITE_MAXIMO}`);
    }
  }
  return c;
}

/** Sección `descubrimiento`: sólo un `true` explícito enciende algo; cualquier valor inválido es error (falla cerrada). */
function leerDescubrimiento(raw: unknown, errores: string[]): PoliticaDescubrimiento {
  const d = structuredClone(DESCUBRIMIENTO_POR_DEFECTO);
  if (raw === undefined) return d;
  if (!esObj(raw)) { errores.push('descubrimiento: no es un objeto'); return d; }
  if (raw.activo !== undefined) { if (typeof raw.activo === 'boolean') d.activo = raw.activo; else errores.push('descubrimiento.activo: true/false'); }
  if (raw.filtrosProveedor !== undefined) { if (typeof raw.filtrosProveedor === 'boolean') d.filtrosProveedor = raw.filtrosProveedor; else errores.push('descubrimiento.filtrosProveedor: true/false'); }
  const rangos = { horaUTC: [0, 23], minimoPorRaiz: [0, 20], enfriamientoDias: [0, 90], resultadosPorConsulta: [1, 50], erroresParaPausa: [1, 20], pausaHoras: [1, 720], retencionDias: [14, 365], maxCache: [100, 50_000], paginasMaximas: [1, 20], refrescosPorRonda: [0, 5], comprobacionesPorRonda: [0, 30] } as const;
  for (const [k, [min, max]] of Object.entries(rangos) as Array<[keyof typeof rangos, readonly [number, number]]>) {
    if (raw[k] === undefined) continue;
    if (entero(raw[k], min, max)) d[k] = raw[k] as number; else errores.push(`descubrimiento.${k}: entero ${min}-${max}`);
  }
  for (const k of ['redes', 'consultasPorRonda'] as const) {
    if (raw[k] === undefined) continue;
    const v = raw[k];
    if (!esObj(v)) { errores.push(`descubrimiento.${k}: no es un objeto`); continue; }
    for (const [red, x] of Object.entries(v)) {
      if (!(red in d[k])) errores.push(`descubrimiento.${k}.${red}: red sin búsqueda de catálogo`);
      else if (k === 'redes') { if (typeof x === 'boolean') d.redes[red] = x; else errores.push(`descubrimiento.redes.${red}: true/false`); }
      else if (entero(x, 0, 200)) d.consultasPorRonda[red] = x; else errores.push(`descubrimiento.consultasPorRonda.${red}: entero 0-200`);
    }
  }
  return d;
}

function leerTaxonomia(raw: unknown, errores: string[]): PoliticaTaxonomia {
  const t = { ...TAXONOMIA_POR_DEFECTO };
  if (raw === undefined) return t;
  if (!esObj(raw)) { errores.push('taxonomia: no es un objeto'); return t; }
  if (raw.crearCategorias !== undefined) { if (typeof raw.crearCategorias === 'boolean') t.crearCategorias = raw.crearCategorias; else errores.push('taxonomia.crearCategorias: true/false'); }
  if (raw.minimoCandidatos !== undefined) { if (entero(raw.minimoCandidatos, 2, 100)) t.minimoCandidatos = raw.minimoCandidatos; else errores.push('taxonomia.minimoCandidatos: entero 2-100 (nunca por un producto aislado)'); }
  if (raw.minimoVendedores !== undefined) { if (entero(raw.minimoVendedores, 1, 100)) t.minimoVendedores = raw.minimoVendedores; else errores.push('taxonomia.minimoVendedores: entero 1-100'); }
  return t;
}

function leerMapa(raw: unknown, ruta: string, errores: string[]): Record<string, ReglaPolitica> {
  const out: Record<string, ReglaPolitica> = {};
  if (raw === undefined) return out;
  if (!esObj(raw)) { errores.push(`${ruta}: no es un objeto`); return out; }
  for (const [k, v] of Object.entries(raw)) out[k.trim()] = leerRegla(v, `${ruta}.${k}`, errores);
  return out;
}

/**
 * `porDefecto` del archivo sólo puede ENDURECER las reglas seguras, nunca relajarlas: un `false` en una exigencia,
 * una confianza menor o más días de antigüedad se IGNORAN con error (y el error bloquea la escritura real: falla cerrada).
 */
function endurecerPorDefecto(seguro: ReglaPolitica, archivo: ReglaPolitica, errores: string[]): ReglaPolitica {
  const r: ReglaPolitica = { ...seguro };
  for (const k of ['exigirIdentificador', 'exigirFuenteVerificable', 'exigirEnlaceAfiliado', 'exigirDisponibilidadMercado'] as const) {
    if (archivo[k] === undefined) continue;
    if (archivo[k] === false && seguro[k] === true) errores.push(`porDefecto.${k}: no se puede relajar una exigencia segura`);
    else r[k] = archivo[k];
  }
  if (archivo.permitido !== undefined) {
    if (archivo.permitido === true && seguro.permitido === false) errores.push('porDefecto.permitido: no se puede relajar');
    else r.permitido = archivo.permitido;
  }
  if (archivo.confianzaMinima !== undefined) {
    if (ORDEN_CONFIANZA.indexOf(archivo.confianzaMinima) < ORDEN_CONFIANZA.indexOf(seguro.confianzaMinima ?? 'probable')) errores.push('porDefecto.confianzaMinima: no se puede bajar de la segura');
    else r.confianzaMinima = archivo.confianzaMinima;
  }
  if (archivo.maxDiasSincronizacion !== undefined) {
    if (archivo.maxDiasSincronizacion > (seguro.maxDiasSincronizacion ?? Number.POSITIVE_INFINITY)) errores.push('porDefecto.maxDiasSincronizacion: no se puede ampliar la antigüedad segura');
    else r.maxDiasSincronizacion = archivo.maxDiasSincronizacion;
  }
  for (const k of ['limiteDiario', 'precioMinimo', 'presupuestoApiDiario'] as const) if (archivo[k] !== undefined) r[k] = archivo[k];
  return r;
}

/** Valida un objeto de política (por ejemplo, el del archivo) sobre los valores por defecto. */
export function validarPolitica(raw: unknown): { politica: Politica; errores: string[] } {
  const base = politicaPorDefecto();
  const errores: string[] = [];
  if (raw === undefined || raw === null) return { politica: base, errores };
  if (!esObj(raw)) return { politica: base, errores: ['la política no es un objeto: se usan los valores por defecto'] };
  const p: Politica = { ...base };
  // Interruptores: SÓLO un `true` explícito los enciende.
  if (raw.autoimportacion !== undefined) { if (typeof raw.autoimportacion === 'boolean') p.autoimportacion = raw.autoimportacion; else errores.push('autoimportacion: debe ser true/false'); }
  if (raw.autopublicacion !== undefined) { if (typeof raw.autopublicacion === 'boolean') p.autopublicacion = raw.autopublicacion; else errores.push('autopublicacion: debe ser true/false'); }
  if (raw.limiteDiario !== undefined) {
    const n = raw.limiteDiario;
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITE_MAXIMO) p.limiteDiario = n; else errores.push(`limiteDiario: entero 0-${LIMITE_MAXIMO}`);
  }
  if (raw.mercados !== undefined) {
    const ok = Array.isArray(raw.mercados) && raw.mercados.every((m) => typeof m === 'string' && /^[A-Za-z]{2}$/.test(m));
    if (ok) p.mercados = (raw.mercados as string[]).map((m) => m.toUpperCase()); else errores.push('mercados: lista de códigos ISO-3166 de 2 letras');
  }
  p.porDefecto = endurecerPorDefecto(base.porDefecto, leerRegla(raw.porDefecto, 'porDefecto', errores), errores);
  p.porRed = leerMapa(raw.porRed, 'porRed', errores);
  p.porCategoria = leerMapa(raw.porCategoria, 'porCategoria', errores);
  p.porMercado = leerMapa(raw.porMercado, 'porMercado', errores);
  if (raw.escalones !== undefined) { const e = leerEscalones(raw.escalones, errores); if (e) p.escalones = e; }
  if (raw.escalonMaximo !== undefined) {
    if (entero(raw.escalonMaximo, 1, p.escalones.length)) p.escalonMaximo = raw.escalonMaximo; else errores.push(`escalonMaximo: entero 1-${p.escalones.length}`);
  }
  if (raw.promocionAutomatica !== undefined) {
    if (typeof raw.promocionAutomatica === 'boolean') p.promocionAutomatica = raw.promocionAutomatica; else errores.push('promocionAutomatica: debe ser true/false');
  }
  p.criteriosPromocion = leerCriterios(raw.criteriosPromocion, errores);
  p.parada = leerParada(raw.parada, errores);
  p.calidad = leerCalidad(raw.calidad, errores);
  p.descubrimiento = leerDescubrimiento(raw.descubrimiento, errores);
  p.taxonomia = leerTaxonomia(raw.taxonomia, errores);
  p.comercio = leerComercio(raw.comercio, errores);
  if (raw.ebayCampanaValidada !== undefined) { if (typeof raw.ebayCampanaValidada === 'boolean') p.ebayCampanaValidada = raw.ebayCampanaValidada; else errores.push('ebayCampanaValidada: true/false'); }
  if (raw.exigirInformacionComercial !== undefined && raw.exigirInformacionComercial !== true) errores.push('exigirInformacionComercial: no se puede relajar desde el archivo');
  if (raw.presupuestoApiDiario !== undefined) {
    if (entero(raw.presupuestoApiDiario, 0, 100_000)) p.presupuestoApiDiario = raw.presupuestoApiDiario; else errores.push('presupuestoApiDiario: entero ≥ 0');
  }
  if (raw.reservaProgramadaApi !== undefined) {
    if (entero(raw.reservaProgramadaApi, 0, 100_000)) p.reservaProgramadaApi = raw.reservaProgramadaApi; else errores.push('reservaProgramadaApi: entero ≥ 0');
  }
  if (raw.horaEjecucionUTC !== undefined) {
    if (entero(raw.horaEjecucionUTC, 0, 23)) p.horaEjecucionUTC = raw.horaEjecucionUTC; else errores.push('horaEjecucionUTC: entero 0-23');
  }
  if (raw.diasPrecioCaducado !== undefined) {
    if (entero(raw.diasPrecioCaducado, 1, 365)) p.diasPrecioCaducado = raw.diasPrecioCaducado; else errores.push('diasPrecioCaducado: entero 1-365');
  }
  p.actualizadaEn = typeof raw.actualizadaEn === 'string' ? raw.actualizadaEn : null;
  return { politica: p, errores };
}

export function cargarPolitica(): { politica: Politica; errores: string[]; existe: boolean } {
  const raw = leerJson<unknown>(ARCHIVO_POLITICA, undefined);
  return { ...validarPolitica(raw), existe: raw !== undefined };
}

/** Guarda una política (validada; los errores impiden guardar). */
export function guardarPolitica(raw: unknown): { ok: boolean; errores: string[]; politica?: Politica } {
  const { politica, errores } = validarPolitica(raw);
  if (errores.length) return { ok: false, errores };
  politica.actualizadaEn = new Date().toISOString();
  escribirJson(ARCHIVO_POLITICA, politica);
  return { ok: true, errores: [], politica };
}

/** Regla efectiva para un candidato: combinación MÁS RESTRICTIVA de todos los ámbitos aplicables. */
export function reglaEfectiva(p: Politica, c: Pick<Candidato, 'red' | 'mercado' | 'clasificacion'>): Required<Omit<ReglaPolitica, 'limiteDiario' | 'presupuestoApiDiario'>> {
  const reglas = [p.porDefecto, p.porRed[c.red], c.clasificacion?.categoriaId ? p.porCategoria[c.clasificacion.categoriaId] : undefined, c.mercado ? p.porMercado[c.mercado] : undefined]
    .filter(Boolean) as ReglaPolitica[];
  const base = politicaPorDefecto().porDefecto;
  const efectiva = {
    permitido: true,
    confianzaMinima: base.confianzaMinima!,
    exigirIdentificador: false,
    exigirFuenteVerificable: false,
    exigirEnlaceAfiliado: false,
    exigirDisponibilidadMercado: false,
    maxDiasSincronizacion: Number.POSITIVE_INFINITY,
    // Precio mínimo global de calidad; un ámbito sólo puede SUBIRLO (gana el mayor).
    precioMinimo: p.calidad?.precioMinimo ?? CALIDAD_POR_DEFECTO.precioMinimo,
  };
  let confianza = 0;
  for (const r of reglas) {
    if (r.permitido === false) efectiva.permitido = false;
    if (r.confianzaMinima) confianza = Math.max(confianza, ORDEN_CONFIANZA.indexOf(r.confianzaMinima));
    for (const k of ['exigirIdentificador', 'exigirFuenteVerificable', 'exigirEnlaceAfiliado', 'exigirDisponibilidadMercado'] as const) if (r[k]) efectiva[k] = true;
    if (typeof r.maxDiasSincronizacion === 'number') efectiva.maxDiasSincronizacion = Math.min(efectiva.maxDiasSincronizacion, r.maxDiasSincronizacion);
    if (typeof r.precioMinimo === 'number') efectiva.precioMinimo = Math.max(efectiva.precioMinimo, r.precioMinimo);
  }
  efectiva.confianzaMinima = ORDEN_CONFIANZA[confianza];
  return efectiva;
}

/** ¿Puede el candidato entrar en un lote automático? (sin contar límites diarios). */
export function evaluarCandidato(p: Politica, c: Candidato, ahora = new Date()): { admitido: boolean; motivos: string[] } {
  const motivos: string[] = [];
  if (c.estado !== 'valido') motivos.push(`estado_${c.estado}`);
  if (!c.mercado || !p.mercados.includes(c.mercado)) motivos.push('mercado_no_admitido');
  const r = reglaEfectiva(p, c);
  if (!r.permitido) motivos.push('ambito_no_permitido');
  const conf = c.clasificacion?.confianza ?? 'sin_clasificar';
  if (ORDEN_CONFIANZA.indexOf(conf) < ORDEN_CONFIANZA.indexOf(r.confianzaMinima)) motivos.push(`clasificacion_${conf}`);
  if (!c.clasificacion?.categoriaId) motivos.push('sin_categoria_destino');
  if (r.exigirIdentificador && !c.sourceId) motivos.push('sin_identificador');
  if (r.exigirEnlaceAfiliado && !c.enlaceAfiliado) motivos.push('sin_enlace_afiliado');
  // Atribución VERIFICABLE del enlace de SALIDA (el que recibe el comprador): mismo cálculo que la web (`withEbayCampaign`, que solo
  // añade `campid` si EBAY_CAMPAIGN_ID está configurado, y `hasAffiliateTracking`). Sin seguimiento reconocible no se publica solo.
  if (r.exigirEnlaceAfiliado && c.enlaceAfiliado && !atribucionVerificada(c)) motivos.push('atribucion_afiliada_no_verificada');
  if (r.exigirDisponibilidadMercado && (c.envioAMercado !== true || c.disponible === false)) motivos.push('disponibilidad_en_mercado_no_verificada');
  if (r.exigirFuenteVerificable) {
    const t = Date.parse(c.origen.sincronizadoEn ?? '');
    if (!Number.isFinite(t)) motivos.push('fuente_no_verificable');
    else if ((ahora.getTime() - t) / 86_400_000 > r.maxDiasSincronizacion) motivos.push('sincronizacion_antigua');
  }
  motivos.push(...motivosCalidad(p, c, r.precioMinimo));
  return { admitido: motivos.length === 0, motivos };
}

/* ───────────────────── PUERTA DE PUBLICACIÓN (05/12/2026) ───────────────────── */

export const DESCRIPCION_MINIMA = 80;
export const DIAS_VERIFICACION = 2;

/**
 * Requisitos para PUBLICAR sin una persona, además de ser admisible: variante identificada cuyo precio y moneda son los
 * del candidato, disponibilidad confirmada, descripción suficiente y comprobación reciente. Falla cerrada.
 */
export function motivosPublicacion(p: Politica, c: Pick<Candidato, 'precio' | 'moneda' | 'verificacion'>, ahora = new Date()): string[] {
  if (p.exigirInformacionComercial === false) return [];
  const v = c.verificacion;
  if (!v) return ['sin_verificacion_comercial'];
  const m: string[] = [];
  if (!String(v.varianteId ?? '').trim() || !String(v.varianteNombre ?? '').trim()) m.push('variante_no_identificada');
  if (typeof c.precio !== 'number' || typeof v.precio !== 'number' || Math.abs(v.precio - c.precio) >= 0.005 || v.moneda !== c.moneda) m.push('precio_no_corresponde_a_la_variante');
  if (v.disponibilidad !== 'in_stock') m.push('disponibilidad_no_confirmada');
  if (String(v.descripcion ?? '').trim().length < DESCRIPCION_MINIMA) m.push('informacion_comercial_insuficiente');
  else if (!estaEnEspanol(String(v.descripcion))) m.push('descripcion_no_esta_en_espanol');
  const t = Date.parse(v.verificadoEn ?? '');
  if (!String(v.fuente ?? '').trim() || !Number.isFinite(t) || t > ahora.getTime() + 3_600_000 || (ahora.getTime() - t) / 86_400_000 > DIAS_VERIFICACION) m.push('verificacion_caducada_o_sin_fuente');
  return m;
}

/* ───────────────────── CONTROLES DE CALIDAD (integrador, 30/11/2026) ───────────────────── */

/** Texto normalizado: minúsculas, sin tildes, sólo letras/dígitos separados por un espacio. */
export function normalizarTitulo(t: string): string {
  return String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const AFIRMA_ORIGINAL = /\b(original(es)?|oficial(es)?|genuin[oa]s?|genuine|official|authentic|autentic[oa]s?|originale|echt)\b/;

/** Marcas premium presentes en el título (palabra completa, sin tildes ni mayúsculas). */
export function marcasPremiumEnTitulo(titulo: string, marcas: string[]): string[] {
  const norm = ` ${normalizarTitulo(titulo)} `;
  return marcas.filter((m) => {
    const n = normalizarTitulo(m);
    return Boolean(n) && norm.includes(` ${n} `);
  });
}

/**
 * Reglas de calidad que impiden la AUTOpublicación (el candidato queda fuera del lote con su motivo y lo decide una persona):
 *   - precio por debajo del mínimo, o no comparable con el mínimo en EUR → nunca autopublicación;
 *   - marca premium en una red de riesgo (eBay) → `revision_marca_premium:<marca>`;
 *   - título que afirma «original/oficial/genuino» en una red de riesgo (eBay) → `revision_afirma_original`.
 * El candidato NO se descarta: sigue siendo visible en el panel como excluido del lote por ese motivo.
 */
export function motivosCalidad(p: Politica, c: Pick<Candidato, 'red' | 'titulo' | 'precio' | 'moneda'> & Partial<Pick<Candidato, 'precioOriginal' | 'atributos'>>, precioMinimo?: number): string[] {
  const m: string[] = [];
  const q = p.calidad ?? CALIDAD_POR_DEFECTO;
  const minimo = precioMinimo ?? q.precioMinimo;
  if (minimo > 0) {
    if (c.moneda !== 'EUR') m.push('precio_minimo_no_comparable_sin_eur');
    else if (typeof c.precio !== 'number' || c.precio < minimo) m.push('precio_bajo_minimo');
  }
  if (q.redesMarcaPremiumRevision.includes(c.red)) {
    const marcas = marcasPremiumEnTitulo(c.titulo, q.marcasPremium);
    if (marcas.length) m.push(`revision_marca_premium:${marcas[0]}`);
  }
  if (q.redesAfirmacionOriginalRevision.includes(c.red) && AFIRMA_ORIGINAL.test(normalizarTitulo(c.titulo))) m.push('revision_afirma_original');
  if (variantesAmbiguas(c.titulo)) m.push('revision_variantes_ambiguas');
  if (typeof c.precio === 'number' && typeof c.precioOriginal === 'number' && c.precioOriginal > 0 && (c.precioOriginal - c.precio) / c.precioOriginal > (q.descuentoMaximo ?? CALIDAD_POR_DEFECTO.descuentoMaximo)) m.push('precio_no_fiable:descuento');
  const anterior = Number(c.atributos?.precioAnterior);
  if (typeof c.precio === 'number' && anterior > 0 && Math.abs(c.precio - anterior) / anterior > (p.parada?.variacionPrecioMaxima ?? PARADA_POR_DEFECTO.variacionPrecioMaxima)) m.push('precio_no_fiable:variacion');
  return m;
}

/**
 * Título que anuncia varias opciones con precios distintos («1/2/4 piezas», «varios modelos»): el precio puede ser el de la opción
 * más barata. La API de AliExpress no informa de variantes: esto sólo detecta lo que el propio título declara.
 */
export function variantesAmbiguas(titulo: string): boolean {
  const t = String(titulo ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Cantidades con la unidad repetida («12 uds/15 uds»), medidas alternativas («50mm/75mm», «20/30w») o tres o más valores de una medida.
  if (/\b\d{1,4}\s*(uds?|pcs?|pzas?|piezas?|unidades|pares?)\s*[\/,]\s*\d{1,4}\s*(uds?|pcs?|pzas?|piezas?|unidades|pares?)\b/.test(t)) return true;
  if (/\b\d+([.,]\d+)?\s*(mm|cm|ml|m|w)\s*\/\s*\d+([.,]\d+)?\s*\2\b/.test(t) || /\b\d+([.,]\d+)?(\s*\/\s*\d+([.,]\d+)?)+\s*(mm|cm|ml|w)\b/.test(t)) return true;
  if (/(\b\d+\s*gb\s*\/\s*){2,}\d+\s*gb\b/.test(t)) return true;
  for (const unidad of ['mm', 'cm', 'ml']) {
    if (new Set([...t.matchAll(new RegExp(`\\b(\\d+(?:[.,]\\d+)?)\\s*${unidad}\\b`, 'g'))].map((x) => x[1])).size >= 3) return true;
  }
  return /\b\d{1,3}(\s*\/\s*\d{1,3})+\s*(pieza|pza|pcs|pc|unidad|ud|uds|pack|par|pares|rollos?)(es|s)?\b/.test(t)
    || /\b(varios|varias|multiples|diferentes|distint[oa]s)\s+(modelos|tamanos|tallas|opciones|versiones|medidas)\b/.test(t);
}

/** «Modelos» de un título: palabras con letras Y dígitos de 3+ caracteres (p. ej. `wh1000xm5`, `t500`, `190led`). */
export function modelosDeTitulo(titulo: string): string[] {
  return normalizarTitulo(titulo).split(' ').filter((t) => t.length >= 3 && /[a-z]/.test(t) && /\d/.test(t));
}

/** Títulos casi idénticos: índice de Jaccard de las palabras de 3+ letras ≥ 0,8. */
export function titulosCasiIdenticos(a: string, b: string): boolean {
  const pal = (t: string) => new Set(normalizarTitulo(t).split(' ').filter((x) => x.length >= 3));
  const ta = pal(a);
  const tb = pal(b);
  if (!ta.size || !tb.size) return normalizarTitulo(a) === normalizarTitulo(b);
  let comunes = 0;
  for (const t of ta) if (tb.has(t)) comunes++;
  return comunes / (ta.size + tb.size - comunes) >= 0.8;
}

/** Límite diario del escalón `n` (1 = piloto). Fuera de rango → el del PRIMER escalón (más restrictivo). */
export function limiteDeEscalon(p: Politica, n: number): number {
  const e = p.escalones[n - 1] ?? p.escalones[0];
  return e ? e.limiteDiario : 0;
}

/** Interruptor GLOBAL de entorno (apagado por defecto). */
export function autoimportacionGlobalActiva(): boolean {
  return String(process.env.CATALOG_AUTOIMPORT_ENABLED ?? '').trim().toLowerCase() === 'true';
}

/** ¿El enlace de salida de este candidato lleva seguimiento de afiliado reconocible? (eBay: con la campaña que añadiría la salida). */
export function atribucionVerificada(c: Pick<Candidato, 'red' | 'enlaceAfiliado'>): boolean {
  if (!c.enlaceAfiliado) return false;
  if (c.red === 'ebay' || /(^|\.)ebay\./i.test(hostDe(c.enlaceAfiliado))) {
    // eBay: el `campid` del enlace de SALIDA debe ser EXACTAMENTE nuestra campaña (EBAY_CAMPAIGN_ID válida).
    // Sin campaña configurada (o inválida) nunca se verifica, aunque el enlace traiga un campid (podría ser ajeno).
    // Además, el dominio tiene que ser de eBay (un parecido con nuestro campid no genera comisión).
    return campanaEbayPropia(withEbayCampaign(c.enlaceAfiliado));
  }
  return hasAffiliateTracking(c.enlaceAfiliado);
}

function hostDe(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

/** Campaña de eBay Partner Network configurada (mismo formato que acepta `withEbayCampaign`: 6-12 dígitos) o ''. */
export function campanaEbayConfigurada(): string {
  return ebayCampaignId();
}
