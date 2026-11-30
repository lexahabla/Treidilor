/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · TIPOS (contrato del Grupo 3)
 * ==============================================================================
 * `Candidato` es el contrato fijado en CONTRATO.md (30/11/2026): un producto
 * DESCUBIERTO en la caché de afiliados (`affiliate-catalog.json`) que todavía
 * no es una ficha del catálogo. Una oferta = un candidato: las ofertas de la
 * MISMA referencia en comercios/redes distintos son candidatos SEPARADOS (nunca
 * se fusionan por parecido de título).
 *
 * `ResultadoClasificacion` replica la firma de `clasificarProducto` del Grupo 1
 * (`src/lib/taxonomia/clasificar.ts`) para no depender de que exista todavía.
 * ==============================================================================
 */

export type ConfianzaClasificacion = 'segura' | 'probable' | 'dudosa' | 'sin_clasificar';

/** Entrada de `clasificarProducto` (Grupo 1). */
export interface EntradaClasificacion {
  titulo: string;
  categoriaOrigen?: string | null;
  subcategoriaOrigen?: string | null;
  categoryId?: string | null;
  red?: string | null;
  marca?: string | null;
  atributos?: Record<string, string>;
}

/** Salida de `clasificarProducto` (Grupo 1). */
export interface ResultadoClasificacion {
  categoriaId: string | null;
  subcategoriaId: string | null;
  familiaId: string | null;
  confianza: ConfianzaClasificacion;
  motivo: string;
}

export type EstadoCandidato = 'descubierto' | 'valido' | 'revision' | 'descartado' | 'importado' | 'publicado';

export interface Candidato {
  /** `red:sourceId:mercado` (sourceId normalizado con `normalizeSourceId`). */
  clave: string;
  red: string;
  /** ISO-3166 alfa-2 del país de VENTA (dominio del anuncio). null = no determinable. */
  mercado: string | null;
  moneda: string | null;
  comercio: string;
  anunciante?: string | null;
  sourceId: string;
  gtin?: string | null;
  titulo: string;
  precio: number | null;
  precioOriginal?: number | null;
  enlaceAfiliado: string | null;
  imagen: string | null;
  atributos?: Record<string, string>;
  categoriaOrigen?: string | null;
  clasificacion?: ResultadoClasificacion;
  /** true = el anuncio se vende/envía en su mercado; null = no verificable con los datos. */
  envioAMercado?: boolean | null;
  disponible?: boolean | null;
  origen: { archivo: string; sincronizadoEn: string | null };
  estado: EstadoCandidato;
  /** Códigos legibles (motivos de descarte/revisión y avisos `aviso:*`). */
  motivos: string[];
}

/* ───────────────────────────── POLÍTICA ───────────────────────────── */

export interface ReglaPolitica {
  /** Si false, el ámbito (red/categoría/mercado) nunca entra en un lote. */
  permitido?: boolean;
  /** Confianza mínima de clasificación para entrar en un lote. */
  confianzaMinima?: ConfianzaClasificacion;
  /** Identificador de fuente obligatorio y válido (siempre recomendado). */
  exigirIdentificador?: boolean;
  /** Origen verificable (archivo de caché con fecha de sincronización). */
  exigirFuenteVerificable?: boolean;
  /** Enlace de afiliado válido para la red. */
  exigirEnlaceAfiliado?: boolean;
  /** Disponibilidad y envío al mercado verificados (null → revisión). */
  exigirDisponibilidadMercado?: boolean;
  /** Antigüedad máxima de la sincronización (días). */
  maxDiasSincronizacion?: number;
  /** Límite diario propio del ámbito (además del global). */
  limiteDiario?: number;
}

export interface Politica {
  version: 1;
  /** Interruptor de la política: autoimportar (además del interruptor global de entorno). */
  autoimportacion: boolean;
  /**
   * Autopublicación: cualquier ficha escrita en products.json es PÚBLICA (catalog.ts no tiene borradores),
   * así que importar = publicar. Con false, un lote real NO escribe en el catálogo.
   */
  autopublicacion: boolean;
  /** Productos nuevos por día como máximo (global, piloto = 5). */
  limiteDiario: number;
  /** Mercados de venta admitidos (ISO-3166). */
  mercados: string[];
  /** Reglas por defecto y por ámbito (más restrictiva gana). */
  porDefecto: ReglaPolitica;
  porRed: Record<string, ReglaPolitica>;
  porCategoria: Record<string, ReglaPolitica>;
  porMercado: Record<string, ReglaPolitica>;
  /** Las excepciones (candidatos en revisión) van a la cola `import-review.json` del motor JSON. */
  colaRevision: 'import-review.json';
  actualizadaEn: string | null;
}

/* ───────────────────────────── LOTES ───────────────────────────── */

export type OrigenLote = 'abastecimiento' | 'build-catalog';
export type EstadoLote = 'aplicado' | 'revertido' | 'revertido_parcial' | 'fallido';

export interface CambioProducto {
  productId: string;
  /** Ficha ANTES del lote (null = la creó el lote). */
  antes: Record<string, unknown> | null;
  /** Ficha tal como la dejó el lote. */
  despues: Record<string, unknown>;
}

export interface Lote {
  /** Clave idempotente: `abast-AAAAMMDD` (abastecimiento) o `bc-<job>-<desde>-<hasta>` (build-catalog). */
  clave: string;
  origen: OrigenLote;
  estado: EstadoLote;
  creadoEn: string;
  actualizadoEn: string;
  /** Día (AAAA-MM-DD, UTC) al que cuenta el límite diario. */
  dia: string;
  candidatos: string[];
  resultados: Array<{ clave: string; resultado: string; productId?: string; motivos: string[] }>;
  cambios: CambioProducto[];
  /** Copias de seguridad de `import-backups` usadas por el motor (si las hubo). */
  copias: string[];
  auditoria: Array<{ en: string; accion: string; detalle: string }>;
  reversion?: { en: string; revertidos: string[]; conservados: Array<{ productId: string; motivo: string }> };
}
