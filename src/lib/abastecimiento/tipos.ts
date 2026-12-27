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
import type { AutorizacionAnunciante } from '../comercio/autorizaciones';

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

/**
 * Comprobación comercial de UNA variante concreta, aportada por la fuente. Sin ella un candidato puede ser admisible
 * (calidad y clasificación) pero NUNCA se publica solo. Ninguna fuente conectada hoy la entrega.
 */
export interface VerificacionComercial {
  varianteId: string;
  varianteNombre: string;
  precio: number;
  moneda: string;
  disponibilidad: 'in_stock' | 'out_of_stock' | 'unknown';
  descripcion: string;
  fuente: string;
  verificadoEn: string;
  /** Estado del artículo que ha visto quien verifica (la API de AliExpress no lo da). */
  condicion?: string;
  /** Quien verifica ha comprobado que no es la ficha publicada a la que se parece. */
  descartaDuplicado?: boolean;
}

export interface Candidato {
  verificacion?: VerificacionComercial | null;
  /** Hechos que ha dado una API oficial sobre este anuncio (`comprobacion.ts`). No equivale a la verificación de una persona. */
  comprobacion?: import('./comprobacion').Comprobacion | null;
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
  /** Precio mínimo (EUR) para autopublicar en el ámbito (gana el MAYOR de los ámbitos aplicables). */
  precioMinimo?: number;
  /** Llamadas externas a la API de la red permitidas al día en el ámbito (gana el MENOR). */
  presupuestoApiDiario?: number;
}

/* ───────────────────── ESCALONES (crecimiento gradual) ───────────────────── */

export interface Escalon {
  /** Identificador estable (`piloto`, `escalon-2`…). */
  id: string;
  /** Productos nuevos al día como máximo en este escalón. */
  limiteDiario: number;
}

/** Criterios VERIFICABLES para proponer (o aplicar) el paso al escalón siguiente. */
export interface CriteriosPromocion {
  /** Lotes aplicados del escalón actual que se evalúan (ventana). */
  ventanaLotes: number;
  /** Días mínimos en el escalón actual sin paradas automáticas. */
  diasEstabilidad: number;
  /** Proporción máxima de lotes fallidos en la ventana (0-1). */
  tasaErrorMaxima: number;
  /** Duplicados creados por los lotes de la ventana (siempre 0 en la práctica). */
  duplicadosMaximos: number;
  /** Lotes revertidos en la ventana. */
  lotesRevertidosMaximos: number;
  /** Proporción mínima de fichas con atribución de afiliado verificada (0-1; 1 = 100 %). */
  atribucionMinima: number;
  /** Todos los lotes de la ventana deben tener verificación de integridad correcta. */
  integridadObligatoria: boolean;
}

/** Umbrales de la PARADA AUTOMÁTICA (cortacircuitos). */
export interface UmbralesParada {
  /** Variación de precio máxima frente a la caché verificada (0-1; 0,5 = 50 %). */
  variacionPrecioMaxima: number;
  /** Registros que el motor deja en revisión por lote antes de parar. */
  maxRevisionPorLote: number;
}

/** Controles de calidad que pidió el integrador tras analizar los 83 candidatos (30/11/2026). */
export interface ControlesCalidad {
  /** Precio mínimo (EUR) para autopublicar: por debajo, nunca (correas y fundas de 0,77-4,99 €). */
  precioMinimo: number;
  /** Marcas de alto riesgo de falsificación o de no ser nuevas (minúsculas, palabra completa en el título). */
  marcasPremium: string[];
  /** Redes en las que una marca premium manda el candidato a REVISIÓN (por defecto, eBay). */
  redesMarcaPremiumRevision: string[];
  /** Redes en las que un título que afirma «original/oficial/genuino» va a REVISIÓN (por defecto, eBay). */
  redesAfirmacionOriginalRevision: string[];
  /** Descuento declarado máximo creíble (0-1); por encima, revisión. */
  descuentoMaximo: number;
  /** Diversidad por lote. */
  porLote: { maxPorModelo: number; maxPorVendedor: number; maxPorSubcategoria: number };
}

/* ───────────────────── DESCUBRIMIENTO Y TAXONOMÍA ───────────────────── */

export interface PoliticaDescubrimiento {
  /** Además de CATALOG_DISCOVERY_ENABLED=true y de presupuestoApiDiario > 0. */
  activo: boolean;
  horaUTC: number;
  /** Redes que se consultan. */
  redes: Record<string, boolean>;
  /** Búsquedas por red en cada ronda diaria. */
  consultasPorRonda: Record<string, number>;
  /** Búsquedas garantizadas a cada categoría raíz en cada ronda. */
  minimoPorRaiz: number;
  /** Días antes de repetir una misma búsqueda. */
  enfriamientoDias: number;
  resultadosPorConsulta: number;
  erroresParaPausa: number;
  pausaHoras: number;
  /** Los descubiertos no publicados más antiguos se retiran de la caché. */
  retencionDias: number;
  maxCache: number;
  /** Páginas de un mismo término que se recorren antes de dejarlo descansar (rotacion.ts). */
  paginasMaximas: number;
  /** Peticiones por ronda (dentro de `consultasPorRonda`, nunca aparte) para renovar por identificador candidatos ya encontrados. */
  refrescosPorRonda: number;
  /** candidatos prioritarios que se comprueban por API en cada ronda, dentro de `consultasPorRonda` (0 = apagado) */
  comprobacionesPorRonda: number;
  /** Pide a la red precio mínimo y categoría oficial. Apagado: está sin comprobar con las API reales. */
  filtrosProveedor: boolean;
}

export interface PoliticaTaxonomia {
  /** Crear automáticamente las raíces aprobadas y las subcategorías que superen el umbral (ocultas mientras no tengan fichas). */
  crearCategorias: boolean;
  minimoCandidatos: number;
  minimoVendedores: number;
}

export interface PoliticaComercio {
  /** off: no hace nada. dry: investiga, puntúa y simula. auto: además publica. */
  modo: 'off' | 'dry' | 'auto';
  /** Puntuación mínima para publicar. El archivo sólo puede SUBIRLA. */
  umbralSeleccion: number;
  maxPorEjecucion: number;
  maxDiarias: number;
  horaUTC: number;
  consultasInvestigacion: number;
  consultasCompetencia: number;
  /** Consultas de demanda por tipo de producto en cada ciclo. */
  consultasTipo: number;
  /** El motor puede publicar la portada (sólo en modo auto). */
  portada: boolean;
  fichasPorCiclo: number;
  /** Permisos externos registrados (adhesiones, contenido). Vacío por defecto: sin registro, lo que depende de un permiso no funciona. */
  autorizaciones: AutorizacionAnunciante[];
}

export interface Politica {
  comercio: PoliticaComercio;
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
  /** Escalones de volumen (piloto 5 → 10 → 25 → 50). El límite efectivo es min(limiteDiario, escalón actual). */
  escalones: Escalon[];
  /** Escalón más alto PERMITIDO por el propietario (1 = sólo piloto: las promociones quedan como propuesta). */
  escalonMaximo: number;
  /** Si true, el programador sube de escalón solo cuando se cumplen TODOS los criterios (por defecto false). */
  promocionAutomatica: boolean;
  criteriosPromocion: CriteriosPromocion;
  parada: UmbralesParada;
  calidad: ControlesCalidad;
  descubrimiento: PoliticaDescubrimiento;
  taxonomia: PoliticaTaxonomia;
  /** El propietario ha confirmado que la campaña de eBay configurada es suya. Sin ello, el descubrimiento no busca en eBay. */
  /** Publicar exige variante, disponibilidad y descripción verificadas. El archivo no puede apagarlo. */
  exigirInformacionComercial?: boolean;
  ebayCampanaValidada: boolean;
  /** Llamadas externas a APIs permitidas al día (el circuito actual usa SOLO la caché: 0). */
  presupuestoApiDiario: number;
  /** Parte del presupuesto diario reservada a lo programado (descubrimiento, ciclo comercial, mantenimiento): lo manual no puede gastarla. */
  reservaProgramadaApi: number;
  /** Hora UTC a partir de la cual el programador ejecuta el lote del día. */
  horaEjecucionUTC: number;
  /** Supervisión: días tras los que un precio se considera caducado. */
  diasPrecioCaducado: number;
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
