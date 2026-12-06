/**
 * ==============================================================================
 * TREIDILOR — MÓDULO EDITORIAL · MODELO
 * ==============================================================================
 * Guías de compra, comparativas y selecciones. Un artículo NO copia productos: los referencia por id y los datos (precio, comercio,
 * disponibilidad, enlace) se resuelven en cada lectura desde el catálogo (`resolver.ts`). Nada de lo que aquí se guarda es un dato comercial.
 *
 * Origen de cada sección (obligatorio): distingue lo que dice el fabricante o la tienda, lo que son datos comprobados del catálogo y lo que
 * es análisis de la redacción. El módulo no admite «pruebas propias», valoraciones, reseñas ni ventas: no existen datos que las respalden.
 * ==============================================================================
 */

export const SCHEMA_EDITORIAL = 1;
export const TIPOS_ARTICULO = ['guia', 'comparativa', 'seleccion'] as const;
export type TipoArticulo = (typeof TIPOS_ARTICULO)[number];
export const ESTADOS_ARTICULO = ['borrador', 'revision', 'aprobado', 'publicado', 'archivado'] as const;
export type EstadoArticulo = (typeof ESTADOS_ARTICULO)[number];
export const ORIGENES_SECCION = ['fabricante', 'datos', 'editorial'] as const;
export type OrigenSeccion = (typeof ORIGENES_SECCION)[number];

export const ETIQUETA_TIPO: Record<TipoArticulo, string> = { guia: 'Guía de compra', comparativa: 'Comparativa', seleccion: 'Selección' };
export const ETIQUETA_ORIGEN: Record<OrigenSeccion, string> = {
  fabricante: 'Información del fabricante o de la tienda',
  datos: 'Datos comprobados del catálogo',
  editorial: 'Análisis editorial',
};

export interface Seccion {
  id: string;
  titulo: string;
  /** Párrafos separados por una línea en blanco. Texto plano: no se interpreta HTML. */
  texto: string;
  origen: OrigenSeccion;
  /** Productos del catálogo que ilustran la sección (ids). */
  productos?: string[];
}

export interface Comparativa {
  /** 2 a 4 productos del catálogo (ids). */
  productos: string[];
  /** Nombres de las características a contrastar; cada celda sale de las especificaciones del catálogo («No consta» si falta). */
  caracteristicas: string[];
  /** Por producto: limitaciones y para quién es adecuado. Texto de la redacción, no datos. */
  analisis: Record<string, { limitaciones: string; paraQuien: string }>;
}

export interface VersionArticulo {
  n: number;
  guardadaEn: string;
  autor: string;
  estado: EstadoArticulo;
  /** Instantánea del contenido (sin el historial). */
  contenido: Contenido;
}

/** Lo que se versiona: todo salvo el estado de publicación y el historial. */
export interface Contenido {
  tipo: TipoArticulo;
  titulo: string;
  seoTitulo?: string;
  resumen: string;
  categoriaId?: string;
  /** Imagen propia (ruta que empieza por «/») con su texto alternativo; si no hay, se usa la del primer producto. */
  imagen?: string;
  imagenAlt?: string;
  secciones: Seccion[];
  comparativa?: Comparativa;
}

export interface Articulo extends Contenido {
  id: string;
  slug: string;
  estado: EstadoArticulo;
  creadoEn: string;
  actualizadoEn: string;
  publicadoEn?: string;
  /** Publicación programada: la ejecuta el mantenimiento diario si el artículo está aprobado y supera los controles. */
  programadoPara?: string;
  revision: number;
  origen: 'manual' | 'propuesta';
  /** Marca de revisión que deja el mantenimiento (producto retirado, precio caducado…). */
  avisos?: string[];
  versiones: VersionArticulo[];
}

export interface PropuestaTema {
  id: string;
  creadaEn: string;
  tipo: TipoArticulo;
  titulo: string;
  motivo: string;
  categoriaId?: string;
  productos: string[];
  /** pendiente | descartada | convertida */
  estado: 'pendiente' | 'descartada' | 'convertida';
}

export interface DocumentoEditorial {
  schema: number;
  articulos: Articulo[];
  propuestas: PropuestaTema[];
}

export const MAX_VERSIONES = 20;
export const MAX_SECCIONES = 12;
export const MAX_TEXTO_SECCION = 6000;
