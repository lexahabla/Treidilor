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
import { ebayCampaignId, hasAffiliateTracking, withEbayCampaign } from '../purchaseUrl';
import { ARCHIVO_POLITICA, escribirJson, leerJson } from './almacen';
import type { Candidato, ConfianzaClasificacion, ControlesCalidad, CriteriosPromocion, Escalon, Politica, ReglaPolitica, UmbralesParada } from './tipos';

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
  porLote: { maxPorModelo: 1, maxPorVendedor: 1, maxPorSubcategoria: 2 },
};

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
    presupuestoApiDiario: 0,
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
  if (raw.presupuestoApiDiario !== undefined) {
    if (entero(raw.presupuestoApiDiario, 0, 100_000)) p.presupuestoApiDiario = raw.presupuestoApiDiario; else errores.push('presupuestoApiDiario: entero ≥ 0');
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
export function motivosCalidad(p: Politica, c: Pick<Candidato, 'red' | 'titulo' | 'precio' | 'moneda'>, precioMinimo?: number): string[] {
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
  return m;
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
    const propia = campanaEbayConfigurada();
    if (!propia) return false;
    const salida = withEbayCampaign(c.enlaceAfiliado);
    try {
      const campids = new URL(salida).searchParams.getAll('campid');
      // Además del campid propio, el dominio tiene que ser de eBay (un parecido con nuestro campid no genera comisión).
      return hasAffiliateTracking(salida) && campids.length > 0 && campids.every((v) => v === propia);
    } catch { return false; }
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
