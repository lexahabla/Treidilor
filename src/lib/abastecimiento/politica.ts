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
 * informa en `errores`.
 * ==============================================================================
 */
import { hasAffiliateTracking, withEbayCampaign } from '../purchaseUrl';
import { ARCHIVO_POLITICA, escribirJson, leerJson } from './almacen';
import type { Candidato, ConfianzaClasificacion, Politica, ReglaPolitica } from './tipos';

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
  for (const k of ['maxDiasSincronizacion', 'limiteDiario'] as const) {
    if (raw[k] === undefined) continue;
    const n = raw[k];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LIMITE_MAXIMO) r[k] = n; else errores.push(`${ruta}.${k}: entero 0-${LIMITE_MAXIMO}`);
  }
  return r;
}

function leerMapa(raw: unknown, ruta: string, errores: string[]): Record<string, ReglaPolitica> {
  const out: Record<string, ReglaPolitica> = {};
  if (raw === undefined) return out;
  if (!esObj(raw)) { errores.push(`${ruta}: no es un objeto`); return out; }
  for (const [k, v] of Object.entries(raw)) out[k.trim()] = leerRegla(v, `${ruta}.${k}`, errores);
  return out;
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
  p.porDefecto = { ...base.porDefecto, ...leerRegla(raw.porDefecto, 'porDefecto', errores) };
  p.porRed = leerMapa(raw.porRed, 'porRed', errores);
  p.porCategoria = leerMapa(raw.porCategoria, 'porCategoria', errores);
  p.porMercado = leerMapa(raw.porMercado, 'porMercado', errores);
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
export function reglaEfectiva(p: Politica, c: Pick<Candidato, 'red' | 'mercado' | 'clasificacion'>): Required<Omit<ReglaPolitica, 'limiteDiario'>> {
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
  };
  let confianza = 0;
  for (const r of reglas) {
    if (r.permitido === false) efectiva.permitido = false;
    if (r.confianzaMinima) confianza = Math.max(confianza, ORDEN_CONFIANZA.indexOf(r.confianzaMinima));
    for (const k of ['exigirIdentificador', 'exigirFuenteVerificable', 'exigirEnlaceAfiliado', 'exigirDisponibilidadMercado'] as const) if (r[k]) efectiva[k] = true;
    if (typeof r.maxDiasSincronizacion === 'number') efectiva.maxDiasSincronizacion = Math.min(efectiva.maxDiasSincronizacion, r.maxDiasSincronizacion);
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
  return { admitido: motivos.length === 0, motivos };
}

/** Interruptor GLOBAL de entorno (apagado por defecto). */
export function autoimportacionGlobalActiva(): boolean {
  return String(process.env.CATALOG_AUTOIMPORT_ENABLED ?? '').trim().toLowerCase() === 'true';
}

/** ¿El enlace de salida de este candidato lleva seguimiento de afiliado reconocible? (eBay: con la campaña que añadiría la salida). */
export function atribucionVerificada(c: Pick<Candidato, 'red' | 'enlaceAfiliado'>): boolean {
  if (!c.enlaceAfiliado) return false;
  const salida = c.red === 'ebay' ? withEbayCampaign(c.enlaceAfiliado) : c.enlaceAfiliado;
  return hasAffiliateTracking(salida);
}
