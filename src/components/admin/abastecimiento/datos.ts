/**
 * ==============================================================================
 * TREIDILOR — PANEL DE ABASTECIMIENTO: CARGADOR DE DATOS (servidor, sólo lectura)
 * ==============================================================================
 * Lee, a través de `dataFile()`, los archivos del abastecimiento y los del catálogo:
 *   - abastecimiento-candidatos.json  (Grupo 3: candidatos por red/mercado y su estado)
 *   - abastecimiento-lotes.json       (Grupo 3: lotes automáticos, antes/después y reversión)
 *   - abastecimiento-politica.json    (Grupo 3: política; autopublicación FALSE por defecto)
 *   - affiliate-catalog.json          (caché de productos descubiertos por las redes)
 *   - products.json                   (catálogo importado en la web)
 *   - import-review.json              (cola de revisión existente)
 *   - build-catalog-job.json / pipeline-job.json (estado de los trabajos de importación)
 *
 * Reglas: NUNCA escribe; tolera la ausencia o el daño de cualquier archivo (estado explícito
 * por fuente) y NUNCA inventa cifras: lo que no se puede saber se devuelve como `null` y el
 * panel lo rotula «sin datos». La autopublicación sólo se considera ACTIVA si la política lo
 * dice expresamente con `true`.
 *
 * `construirResumen()` es pura (recibe los datos ya leídos) para poder probarla sin disco.
 * Mientras no exista la API GET /api/admin/abastecimiento del Grupo 3 en esta rama, el panel
 * usa este cargador; los formatos se leen de forma tolerante (array o envoltorio con clave).
 * ==============================================================================
 */
import fs from 'node:fs';
import { dataFile } from '../../../lib/paths';

/* ───────────────────────────── Constantes ───────────────────────────── */

/** Las siete categorías aprobadas (ids estables del contrato común). */
export const CATEGORIAS_APROBADAS: ReadonlyArray<{ id: string; nombre: string }> = [
  { id: 'electronica-tecnologia', nombre: 'Electrónica y tecnología' },
  { id: 'electrodomesticos', nombre: 'Electrodomésticos' },
  { id: 'hogar-cocina', nombre: 'Hogar y cocina' },
  { id: 'jardin-bricolaje-herramientas', nombre: 'Jardín, bricolaje y herramientas' },
  { id: 'deportes-outdoor', nombre: 'Deportes y outdoor' },
  { id: 'motor-movilidad', nombre: 'Motor y movilidad' },
  { id: 'belleza-salud-cuidado-personal', nombre: 'Belleza, salud y cuidado personal' },
];

export const ARCHIVOS = {
  candidatos: 'abastecimiento-candidatos.json',
  lotes: 'abastecimiento-lotes.json',
  politica: 'abastecimiento-politica.json',
  cache: 'affiliate-catalog.json',
  productos: 'products.json',
  revision: 'import-review.json',
  trabajoCatalogo: 'build-catalog-job.json',
  trabajoPipeline: 'pipeline-job.json',
  borrados: 'deleted-product-ids.json',
} as const;

export type NombreFuente = keyof typeof ARCHIVOS;
export type EstadoFuente = 'ok' | 'ausente' | 'danado';
/** Un trabajo «running» que no termina en este tiempo se marca como posible bloqueo. */
export const HORAS_BLOQUEO = 6;
export const MESES_EVOLUCION = 12;
export const SIN_DECLARAR = 'sin declarar';

export type EstadoCandidato = 'descubierto' | 'valido' | 'revision' | 'descartado' | 'importado' | 'publicado';

/* ───────────────────────────── Tipos de salida ───────────────────────────── */

export interface Totales {
  descubiertos: number | null;
  validos: number | null;
  importados: number | null;
  publicados: number | null;
  descartados: number | null;
  revision: number | null;
}

export interface FilaDesglose {
  red: string;
  anunciante: string;
  mercado: string;
  descubiertos: number;
  validos: number;
  importados: number;
  publicados: number;
  descartados: number;
  revision: number;
}

export interface FilaCobertura {
  id: string;
  nombre: string;
  candidatos: number;
  importados: number;
  publicados: number;
}

export interface FilaPais {
  mercado: string;
  candidatos: number;
  importados: number;
  publicados: number;
}

export interface FilaProveedor {
  red: string;
  productos: number;
  anunciantes: number;
  mercados: string[];
  ultimaSync: string | null;
  fallos: string[];
}

export type Reversion = 'disponible' | 'revertido' | 'no_disponible';

export interface FilaLote {
  id: string;
  fecha: string | null;
  red: string;
  mercado: string;
  categoria: string;
  productos: number;
  estado: string;
  reversion: Reversion;
  revertidoEn: string | null;
}

export interface FilaRevision {
  titulo: string;
  red: string;
  mercado: string;
  motivos: string[];
  fecha: string | null;
  origen: 'candidatos' | 'cola';
}

export interface FilaEvolucion {
  mes: string; // AAAA-MM
  descubiertos: number;
  importados: number;
  revertidos: number;
}

export interface EstadoTrabajo {
  nombre: string;
  estado: string;
  iniciado: string | null;
  terminado: string | null;
  procesados: number | null;
  total: number | null;
  errores: number;
  mensaje: string;
  posibleBloqueo: boolean;
}

export interface Autopublicacion {
  activa: boolean;
  origen: 'politica' | 'defecto';
  detalle: string;
  /** Reglas por proveedor/categoría/mercado que la activan expresamente. */
  excepciones: string[];
}

export interface ResumenAbastecimiento {
  generadoEn: string;
  fuentes: Record<NombreFuente, EstadoFuente>;
  /** De dónde sale el embudo: candidatos del Grupo 3 o, sin ellos, la caché y el catálogo. */
  origenEmbudo: 'candidatos' | 'cache' | 'ninguno';
  autopublicacion: Autopublicacion;
  totales: Totales;
  desglose: FilaDesglose[];
  motivosDescarte: Array<{ motivo: string; total: number }>;
  revision: FilaRevision[];
  coberturaCategorias: FilaCobertura[];
  sinCategoriaAprobada: { candidatos: number; importados: number; legados: Array<{ id: string; total: number }> };
  coberturaPaises: FilaPais[];
  proveedores: FilaProveedor[];
  lotes: FilaLote[];
  evolucion: FilaEvolucion[];
  catalogoTotal: number | null;
  trabajos: EstadoTrabajo[];
}

/** Nodo mínimo de la taxonomía del Grupo 1 (src/lib/taxonomia/arbol.ts) si está disponible. */
export interface NodoTaxonomiaMin {
  id: string;
  padre: string | null;
  nivel: number;
  legado?: string[];
}

export interface EntradasAbastecimiento {
  fuentes: Record<NombreFuente, EstadoFuente>;
  candidatos: unknown;
  lotes: unknown;
  politica: unknown;
  cache: unknown;
  productos: unknown;
  revision: unknown;
  trabajoCatalogo: unknown;
  trabajoPipeline: unknown;
  borrados: unknown;
}

/* ───────────────────────────── Utilidades ───────────────────────────── */

type Obj = Record<string, unknown>;
const esObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fechaValida = (v: unknown): string | null => {
  const s = txt(v);
  if (!s) return null;
  return Number.isNaN(Date.parse(s)) ? null : s;
};
const maxFecha = (a: string | null, b: string | null): string | null => {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
};

/** Lista desde un array o desde un envoltorio `{ <clave>: [...] }`. */
export function lista(v: unknown, ...claves: string[]): Obj[] {
  if (Array.isArray(v)) return v.filter(esObj);
  if (esObj(v)) {
    for (const c of claves) if (Array.isArray(v[c])) return (v[c] as unknown[]).filter(esObj);
  }
  return [];
}

function sumar<K extends string>(mapa: Map<K, number>, clave: K, n = 1) {
  mapa.set(clave, (mapa.get(clave) ?? 0) + n);
}

const ESTADOS: EstadoCandidato[] = ['descubierto', 'valido', 'revision', 'descartado', 'importado', 'publicado'];
const estadoCand = (c: Obj): EstadoCandidato => {
  const e = txt(c.estado) as EstadoCandidato;
  return ESTADOS.includes(e) ? e : 'descubierto';
};

/* ───────────────────────────── Categorías ───────────────────────────── */

const APROBADAS = new Set(CATEGORIAS_APROBADAS.map((c) => c.id));

/**
 * Devuelve la categoría aprobada (nivel 1) de un id. Acepta ids propios (`padre--sub--familia`)
 * y, si se dispone de la taxonomía del Grupo 1, los ids heredados declarados en `legado`.
 * Sin taxonomía, un id heredado (p. ej. `informatica`) NO se asigna a ninguna: se cuenta aparte.
 */
export function creaResolverCategoria(taxonomia: NodoTaxonomiaMin[] | null | undefined) {
  const porId = new Map<string, NodoTaxonomiaMin>();
  const porLegado = new Map<string, string>();
  for (const n of taxonomia ?? []) {
    if (!n || typeof n.id !== 'string') continue;
    porId.set(n.id, n);
    for (const l of n.legado ?? []) if (typeof l === 'string' && !porLegado.has(l)) porLegado.set(l, n.id);
  }
  const raiz = (id: string): string | null => {
    let actual: string | null = id;
    for (let i = 0; actual && i < 5; i++) {
      if (APROBADAS.has(actual)) return actual;
      const n = porId.get(actual);
      actual = n ? n.padre : null;
    }
    return null;
  };
  return (id: unknown): string | null => {
    const s = txt(id);
    if (!s) return null;
    if (APROBADAS.has(s)) return s;
    const prefijo = s.split('--')[0];
    if (APROBADAS.has(prefijo)) return prefijo;
    const directa = porId.has(s) ? raiz(s) : null;
    if (directa) return directa;
    const legado = porLegado.get(s);
    return legado ? raiz(legado) : null;
  };
}

/* ───────────────────────────── Política ───────────────────────────── */

export function leerAutopublicacion(politica: unknown, estado: EstadoFuente): Autopublicacion {
  if (estado !== 'ok' || !esObj(politica)) {
    return {
      activa: false,
      origen: 'defecto',
      detalle: estado === 'danado'
        ? 'El archivo de política está dañado: se aplica el valor por defecto (desactivada).'
        : 'No hay archivo de política: se aplica el valor por defecto (desactivada).',
      excepciones: [],
    };
  }
  const g = politica.autopublicacion;
  const activa = g === true || (esObj(g) && g.activa === true) || (esObj(politica.global) && politica.global.autopublicacion === true);
  const excepciones: string[] = [];
  for (const r of lista(politica.reglas)) {
    if (r.autopublicacion !== true) continue;
    const ambito = ['proveedor', 'red', 'categoria', 'mercado'].map((k) => (txt(r[k]) ? `${k}: ${txt(r[k])}` : '')).filter(Boolean).join(' · ');
    excepciones.push(ambito || 'regla sin ámbito');
  }
  for (const grupo of ['proveedores', 'categorias', 'mercados'] as const) {
    const m = politica[grupo];
    if (!esObj(m)) continue;
    for (const [clave, valor] of Object.entries(m)) {
      if (esObj(valor) && valor.autopublicacion === true) excepciones.push(`${grupo.slice(0, -1).replace(/e$/, '')}: ${clave}`);
    }
  }
  return {
    activa,
    origen: 'politica',
    detalle: activa
      ? 'La política activa expresamente la autopublicación.'
      : 'La política no activa la autopublicación (valor por defecto: desactivada).',
    excepciones,
  };
}

/* ───────────────────────────── Trabajos ───────────────────────────── */

function leerTrabajo(nombre: string, v: unknown, estado: EstadoFuente, ahora: Date): EstadoTrabajo | null {
  if (estado !== 'ok' || !esObj(v)) return null;
  const iniciado = fechaValida(v.startedAt);
  const est = txt(v.status) || 'desconocido';
  const posibleBloqueo = est === 'running' && !!iniciado && ahora.getTime() - Date.parse(iniciado) > HORAS_BLOQUEO * 3600_000;
  const total = num(v.total) ?? num(v.crossMerchantGroups);
  return {
    nombre,
    estado: est,
    iniciado,
    terminado: fechaValida(v.finishedAt),
    procesados: num(v.processed),
    total,
    errores: Array.isArray(v.errors) ? v.errors.length : num(v.failed) ?? 0,
    mensaje: txt(v.message),
    posibleBloqueo,
  };
}

/* ───────────────────────────── Construcción (pura) ───────────────────────────── */

export function construirResumen(
  e: EntradasAbastecimiento,
  opciones: { taxonomia?: NodoTaxonomiaMin[] | null; ahora?: Date } = {},
): ResumenAbastecimiento {
  const ahora = opciones.ahora ?? new Date();
  const categoriaDe = creaResolverCategoria(opciones.taxonomia);
  const candidatos = lista(e.candidatos, 'candidatos', 'items');
  const cache = lista(e.cache, 'products');
  // Lápidas del panel (deleted-product-ids.json): un producto borrado no cuenta como importado.
  const borrados = new Set(Array.isArray(e.borrados) ? (e.borrados as unknown[]).map(txt).filter(Boolean) : []);
  const productos = lista(e.productos, 'products').filter((p) => !borrados.has(txt(p.id)));
  const cola = lista(e.revision, 'items', 'revision');
  const lotesCrudos = lista(e.lotes, 'lotes', 'items');

  const hayCandidatos = e.fuentes.candidatos === 'ok' && candidatos.length > 0;
  const hayCache = e.fuentes.cache === 'ok' && cache.length > 0;
  const hayProductos = e.fuentes.productos === 'ok';
  const origenEmbudo: ResumenAbastecimiento['origenEmbudo'] = hayCandidatos ? 'candidatos' : hayCache ? 'cache' : 'ninguno';

  // Publicado en la web = está en products.json (sin lápida) con una categoría asignada.
  const publicadoEnWeb = (p: Obj) => !!txt(p.category_id);
  const colaPendiente = cola.filter((r) => txt(r.status) === 'pending');

  /* Totales del embudo */
  const totales: Totales = { descubiertos: null, validos: null, importados: null, publicados: null, descartados: null, revision: null };
  const desgloseMapa = new Map<string, FilaDesglose>();
  const fila = (red: string, anunciante: string, mercado: string) => {
    const k = `${red}\u0000${anunciante}\u0000${mercado}`;
    let f = desgloseMapa.get(k);
    if (!f) {
      f = { red, anunciante, mercado, descubiertos: 0, validos: 0, importados: 0, publicados: 0, descartados: 0, revision: 0 };
      desgloseMapa.set(k, f);
    }
    return f;
  };
  const motivos = new Map<string, number>();
  const revision: FilaRevision[] = [];

  if (hayCandidatos) {
    const t = { descubierto: 0, valido: 0, revision: 0, descartado: 0, importado: 0, publicado: 0 };
    for (const c of candidatos) {
      const est = estadoCand(c);
      t[est]++;
      const f = fila(txt(c.red) || SIN_DECLARAR, txt(c.anunciante) || txt(c.comercio) || SIN_DECLARAR, txt(c.mercado).toUpperCase() || SIN_DECLARAR);
      f.descubiertos++;
      if (est === 'valido') f.validos++;
      if (est === 'importado' || est === 'publicado') f.importados++;
      if (est === 'publicado') f.publicados++;
      if (est === 'descartado') {
        f.descartados++;
        const ms = Array.isArray(c.motivos) ? (c.motivos as unknown[]).map(txt).filter(Boolean) : [];
        if (ms.length === 0) sumar(motivos, 'sin motivo registrado');
        for (const m of ms) sumar(motivos, m);
      }
      if (est === 'revision') {
        f.revision++;
        revision.push({
          titulo: txt(c.titulo) || txt(c.clave) || '(sin título)',
          red: txt(c.red) || SIN_DECLARAR,
          mercado: txt(c.mercado).toUpperCase() || SIN_DECLARAR,
          motivos: Array.isArray(c.motivos) ? (c.motivos as unknown[]).map(txt).filter(Boolean) : [],
          fecha: esObj(c.origen) ? fechaValida(c.origen.sincronizadoEn) : null,
          origen: 'candidatos',
        });
      }
    }
    totales.descubiertos = candidatos.length;
    // «Válidos para importar» incluye los ya importados/publicados (pasaron la validación).
    totales.validos = t.valido + t.importado + t.publicado;
    totales.importados = t.importado + t.publicado;
    totales.publicados = t.publicado;
    totales.descartados = t.descartado;
    totales.revision = t.revision;
  } else if (hayCache) {
    for (const c of cache) {
      fila(txt(c.network) || SIN_DECLARAR, txt(c.merchantName) || SIN_DECLARAR, txt(c.market ?? c.mercado).toUpperCase() || SIN_DECLARAR).descubiertos++;
    }
    totales.descubiertos = cache.length;
  }

  // Cola de revisión existente (import-review.json): se suma siempre, rotulada aparte.
  if (e.fuentes.revision === 'ok') {
    for (const r of colaPendiente) {
      const clave = txt(r.offerKey);
      revision.push({
        titulo: txt(r.title) || clave || '(sin título)',
        red: clave.includes(':') ? clave.split(':')[0] : SIN_DECLARAR,
        mercado: SIN_DECLARAR,
        motivos: Array.isArray(r.reasons) ? (r.reasons as unknown[]).map(txt).filter(Boolean) : [],
        fecha: fechaValida(r.createdAt),
        origen: 'cola',
      });
    }
    totales.revision = (totales.revision ?? 0) + colaPendiente.length;
  }

  // Sin candidatos, importados/publicados salen del catálogo real (products.json).
  if (!hayCandidatos && hayProductos) {
    totales.importados = productos.length;
    totales.publicados = productos.filter(publicadoEnWeb).length;
  }

  /* Cobertura por categoría aprobada */
  const cobertura = new Map<string, FilaCobertura>(CATEGORIAS_APROBADAS.map((c) => [c.id, { ...c, candidatos: 0, importados: 0, publicados: 0 }]));
  const sinCat = { candidatos: 0, importados: 0, legados: new Map<string, number>() };
  for (const c of candidatos) {
    const cl = esObj(c.clasificacion) ? c.clasificacion : null;
    const cat = categoriaDe(cl?.categoriaId);
    if (cat) cobertura.get(cat)!.candidatos++;
    else sinCat.candidatos++;
  }
  if (hayProductos) {
    for (const p of productos) {
      const cat = categoriaDe(p.category_id);
      if (cat) {
        const f = cobertura.get(cat)!;
        f.importados++;
        if (publicadoEnWeb(p)) f.publicados++;
      } else {
        sinCat.importados++;
        sumar(sinCat.legados, txt(p.category_id) || '(sin categoría)');
      }
    }
  }

  /* Cobertura por país (mercado de venta) */
  const paises = new Map<string, FilaPais>();
  const pais = (m: string) => {
    let f = paises.get(m);
    if (!f) paises.set(m, (f = { mercado: m, candidatos: 0, importados: 0, publicados: 0 }));
    return f;
  };
  if (hayCandidatos) {
    for (const c of candidatos) {
      const f = pais(txt(c.mercado).toUpperCase() || SIN_DECLARAR);
      f.candidatos++;
      const est = estadoCand(c);
      if (est === 'importado' || est === 'publicado') f.importados++;
      if (est === 'publicado') f.publicados++;
    }
  } else if (hayProductos) {
    for (const p of productos) {
      const f = pais(txt(p.market ?? p.mercado).toUpperCase() || SIN_DECLARAR);
      f.importados++;
      if (publicadoEnWeb(p)) f.publicados++;
    }
  }

  /* Proveedores: última sincronización y fallos */
  const prov = new Map<string, { productos: number; anunciantes: Set<string>; mercados: Set<string>; ultimaSync: string | null; fallos: string[] }>();
  const p0 = (red: string) => {
    let f = prov.get(red);
    if (!f) prov.set(red, (f = { productos: 0, anunciantes: new Set(), mercados: new Set(), ultimaSync: null, fallos: [] }));
    return f;
  };
  if (hayCandidatos) {
    for (const c of candidatos) {
      const f = p0(txt(c.red) || SIN_DECLARAR);
      f.productos++;
      const an = txt(c.anunciante) || txt(c.comercio);
      if (an) f.anunciantes.add(an);
      if (txt(c.mercado)) f.mercados.add(txt(c.mercado).toUpperCase());
      if (esObj(c.origen)) f.ultimaSync = maxFecha(f.ultimaSync, fechaValida(c.origen.sincronizadoEn));
    }
  } else if (hayCache) {
    for (const c of cache) {
      const f = p0(txt(c.network) || SIN_DECLARAR);
      f.productos++;
      if (txt(c.merchantName)) f.anunciantes.add(txt(c.merchantName));
      f.ultimaSync = maxFecha(f.ultimaSync, fechaValida(c.syncedAt));
    }
  }
  // Fallos de sincronización declarados por el Grupo 3 (si el archivo de candidatos los trae).
  const sincs = esObj(e.candidatos) ? lista(e.candidatos.sincronizaciones) : [];
  for (const s of sincs) {
    const f = p0(txt(s.red) || SIN_DECLARAR);
    f.ultimaSync = maxFecha(f.ultimaSync, fechaValida(s.fin ?? s.finalizadaEn ?? s.inicio));
    const err = txt(s.error);
    if (err || txt(s.estado) === 'error' || txt(s.estado) === 'fallida') {
      f.fallos.push(`${fechaValida(s.fin ?? s.inicio)?.slice(0, 10) ?? 's/f'}${txt(s.mercado) ? ` · ${txt(s.mercado).toUpperCase()}` : ''}: ${err || 'sincronización fallida'}`);
    }
  }

  /* Lotes */
  const lotes: FilaLote[] = lotesCrudos.map((l, i) => {
    const estado = txt(l.estado) || 'desconocido';
    const revertidoEn = fechaValida(l.revertidoEn);
    const nProd = Array.isArray(l.productos) ? l.productos.length : num(l.productos) ?? num(l.total) ?? 0;
    const tieneAntes = l.antes !== undefined || (Array.isArray(l.productos) && (l.productos as unknown[]).some((p) => esObj(p) && p.antes !== undefined));
    const reversion: Reversion = estado === 'revertido' || revertidoEn ? 'revertido'
      : l.reversible === true || (l.reversible !== false && tieneAntes) ? 'disponible' : 'no_disponible';
    return {
      id: txt(l.id) || `lote-${i + 1}`,
      fecha: fechaValida(l.creadoEn ?? l.fecha ?? l.createdAt),
      red: txt(l.red ?? l.proveedor) || SIN_DECLARAR,
      mercado: txt(l.mercado).toUpperCase() || SIN_DECLARAR,
      categoria: txt(l.categoria ?? l.categoriaId) || '—',
      productos: nProd,
      estado,
      reversion,
      revertidoEn,
    };
  }).sort((a, b) => (Date.parse(b.fecha ?? '') || 0) - (Date.parse(a.fecha ?? '') || 0));

  /* Evolución mensual (últimos 12 meses, incluido el actual) */
  const meses: string[] = [];
  for (let i = MESES_EVOLUCION - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth() - i, 1));
    meses.push(d.toISOString().slice(0, 7));
  }
  const evo = new Map(meses.map((m) => [m, { mes: m, descubiertos: 0, importados: 0, revertidos: 0 }]));
  const alMes = (f: string | null) => (f ? evo.get(f.slice(0, 7)) : undefined);
  if (hayCandidatos) {
    for (const c of candidatos) {
      const f = fechaValida(c.descubiertoEn) ?? (esObj(c.origen) ? fechaValida(c.origen.sincronizadoEn) : null);
      const m = alMes(f);
      if (m) m.descubiertos++;
    }
  } else if (hayCache) {
    for (const c of cache) {
      const m = alMes(fechaValida(c.firstSeenAt));
      if (m) m.descubiertos++;
    }
  }
  for (const l of lotes) {
    const m = alMes(l.fecha);
    if (m && l.estado !== 'descartado' && l.estado !== 'fallido') m.importados += l.productos;
    const r = alMes(l.revertidoEn);
    if (r) r.revertidos += l.productos;
  }

  const trabajos = [
    leerTrabajo('Construcción del catálogo (build-catalog)', e.trabajoCatalogo, e.fuentes.trabajoCatalogo, ahora),
    leerTrabajo('Enriquecimiento del catálogo (pipeline)', e.trabajoPipeline, e.fuentes.trabajoPipeline, ahora),
  ].filter((t): t is EstadoTrabajo => !!t);

  const ordenDesc = <T extends { descubiertos: number }>(a: T, b: T) => b.descubiertos - a.descubiertos;

  return {
    generadoEn: ahora.toISOString(),
    fuentes: { ...e.fuentes },
    origenEmbudo,
    autopublicacion: leerAutopublicacion(e.politica, e.fuentes.politica),
    totales,
    desglose: [...desgloseMapa.values()].sort(ordenDesc),
    motivosDescarte: [...motivos.entries()].map(([motivo, total]) => ({ motivo, total })).sort((a, b) => b.total - a.total),
    revision: revision.sort((a, b) => (Date.parse(b.fecha ?? '') || 0) - (Date.parse(a.fecha ?? '') || 0)),
    coberturaCategorias: [...cobertura.values()],
    sinCategoriaAprobada: {
      candidatos: sinCat.candidatos,
      importados: sinCat.importados,
      legados: [...sinCat.legados.entries()].map(([id, total]) => ({ id, total })).sort((a, b) => b.total - a.total),
    },
    coberturaPaises: [...paises.values()].sort((a, b) => b.candidatos + b.importados - (a.candidatos + a.importados)),
    proveedores: [...prov.entries()].map(([red, f]) => ({
      red,
      productos: f.productos,
      anunciantes: f.anunciantes.size,
      mercados: [...f.mercados].sort(),
      ultimaSync: f.ultimaSync,
      fallos: f.fallos,
    })).sort((a, b) => b.productos - a.productos),
    lotes,
    evolucion: [...evo.values()],
    catalogoTotal: hayProductos ? productos.length : null,
    trabajos,
  };
}

/* ───────────────────────────── Lectura de disco ───────────────────────────── */

function leerArchivo(nombre: string): { estado: EstadoFuente; datos: unknown } {
  const ruta = dataFile(nombre);
  let texto: string;
  try {
    texto = fs.readFileSync(ruta, 'utf8');
  } catch {
    return { estado: 'ausente', datos: null };
  }
  try {
    return { estado: 'ok', datos: JSON.parse(texto.replace(/^﻿/, '')) };
  } catch {
    return { estado: 'danado', datos: null };
  }
}

/** Lee todas las fuentes (sólo lectura) y construye el resumen del panel. */
export function leerDatosAbastecimiento(opciones: { taxonomia?: NodoTaxonomiaMin[] | null; ahora?: Date } = {}): ResumenAbastecimiento {
  const fuentes = {} as Record<NombreFuente, EstadoFuente>;
  const datos = {} as Record<NombreFuente, unknown>;
  for (const [clave, archivo] of Object.entries(ARCHIVOS) as Array<[NombreFuente, string]>) {
    const r = leerArchivo(archivo);
    fuentes[clave] = r.estado;
    datos[clave] = r.datos;
  }
  return construirResumen({ fuentes, ...datos } as EntradasAbastecimiento, opciones);
}

/* ───────────────────────────── Formato ───────────────────────────── */

const fmtNum = new Intl.NumberFormat('es-ES');
export const formatoNumero = (n: number | null): string => (n === null ? 'sin datos' : fmtNum.format(n));
export function formatoFecha(iso: string | null): string {
  if (!iso) return 'sin fecha';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'sin fecha';
  return d.toLocaleString('es-ES', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' UTC';
}
export const ETIQUETA_REVERSION: Record<Reversion, string> = {
  disponible: 'Reversión disponible',
  revertido: 'Revertido',
  no_disponible: 'Sin reversión',
};
export const ETIQUETA_FUENTE: Record<EstadoFuente, string> = { ok: 'Disponible', ausente: 'No existe todavía', danado: 'Dañado (no se usa)' };
