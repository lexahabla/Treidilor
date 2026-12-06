/**
 * ==============================================================================
 * TREIDILOR — NAVEGACIÓN DEL PANEL · FUENTE ÚNICA
 * ==============================================================================
 * Siete áreas con sus entradas. Agrupa la navegación SIN mover código ni rutas: cada entrada apunta a la ruta real que ya existía
 * (`?section=` del panel principal o página propia). `AdminNav.astro` lo pinta; las pruebas (`admin-navegacion.test.mjs`) exigen que ninguna
 * ruta anterior desaparezca. `soloMaster` solo OCULTA el enlace: cada página sigue comprobando el permiso en el servidor.
 * ==============================================================================
 */

export interface EntradaMenu {
  /** Identificador `active` que pasan las páginas (y `data-admin-tab` en las secciones internas). */
  id: string;
  label: string;
  href: string;
  /** Solo se muestra al usuario master (el servidor sigue validándolo). */
  soloMaster?: boolean;
}
export interface AreaMenu {
  id: string;
  label: string;
  /** Destino al pulsar el área. */
  href: string;
  /** Grupo secundario y plegable. */
  avanzada?: boolean;
  entradas: EntradaMenu[];
}

export const AREAS: readonly AreaMenu[] = [
  { id: 'resumen', label: 'Resumen', href: '/upayp1b4/resumen', entradas: [{ id: 'resumen', label: 'Resumen ejecutivo', href: '/upayp1b4/resumen' }] },
  {
    id: 'catalogo', label: 'Catálogo', href: '/upayp1b4?section=products',
    entradas: [
      { id: 'products', label: 'Productos', href: '/upayp1b4?section=products' },
      { id: 'affiliates', label: 'Importar', href: '/upayp1b4?section=affiliates' },
      { id: 'categories', label: 'Categorías', href: '/upayp1b4?section=categories' },
    ],
  },
  {
    id: 'abastecimiento', label: 'Abastecimiento', href: '/upayp1b4/abastecimiento',
    entradas: [
      { id: 'abastecimiento', label: 'Abastecimiento', href: '/upayp1b4/abastecimiento' },
      { id: 'director-ia', label: 'Director IA', href: '/upayp1b4/director-ia', soloMaster: true },
    ],
  },
  { id: 'trafico', label: 'Tráfico y ventas', href: '/upayp1b4/trafico-ventas/', entradas: [{ id: 'analytics', label: 'Tráfico y ventas', href: '/upayp1b4/trafico-ventas/' }] },
  {
    id: 'marketing', label: 'Marketing', href: '/upayp1b4/marketing',
    entradas: [
      { id: 'marketing', label: 'Marketing', href: '/upayp1b4/marketing' },
      { id: 'editorial', label: 'Guías', href: '/upayp1b4/editorial' },
      { id: 'campanas', label: 'Campañas', href: '/upayp1b4/campanas' },
    ],
  },
  { id: 'portada', label: 'Portada', href: '/upayp1b4/portada', entradas: [{ id: 'portada', label: 'Portada', href: '/upayp1b4/portada' }] },
  {
    id: 'avanzadas', label: 'Herramientas avanzadas', href: '/upayp1b4?section=desarrollo-ia', avanzada: true,
    entradas: [
      { id: 'desarrollo-ia', label: 'Desarrollo IA', href: '/upayp1b4?section=desarrollo-ia' },
      { id: 'transparency', label: 'Transparencia y cumplimiento', href: '/upayp1b4?section=transparency' },
      { id: 'usuarios', label: 'Usuarios', href: '/upayp1b4/usuarios' },
    ],
  },
];

/**
 * Rutas del panel anteriores a la reorganización que DEBEN seguir existiendo (con su estado de acceso). `redirige` = la ruta responde con
 * una redirección heredada. Lo usan las pruebas de contrato.
 */
export const RUTAS_CONSERVADAS: ReadonlyArray<{ ruta: string; nota: string }> = [
  { ruta: '/upayp1b4?section=products', nota: 'Catálogo' }, { ruta: '/upayp1b4?section=affiliates', nota: 'Importar' }, { ruta: '/upayp1b4?section=categories', nota: 'Categorías' },
  { ruta: '/upayp1b4?section=transparency', nota: 'Transparencia' }, { ruta: '/upayp1b4?section=desarrollo-ia', nota: 'Desarrollo IA' }, { ruta: '/upayp1b4?section=analytics', nota: 'Tráfico y ventas heredada' },
  { ruta: '/upayp1b4/abastecimiento', nota: 'Abastecimiento' }, { ruta: '/upayp1b4/director-ia', nota: 'Director IA (master)' }, { ruta: '/upayp1b4/trafico-ventas/', nota: 'Tráfico y ventas' },
  { ruta: '/upayp1b4/trafico-ventas/guia', nota: 'Guía de métricas' }, { ruta: '/upayp1b4/marketing', nota: 'Marketing' }, { ruta: '/upayp1b4/marketing/usuarios', nota: 'Marketing · Usuarios' },
  { ruta: '/upayp1b4/marketing/market-map', nota: 'Marketing · Market Map' }, { ruta: '/upayp1b4/marketing/calendario', nota: 'Marketing · Calendario' }, { ruta: '/upayp1b4/marketing/market-action', nota: 'Marketing · Market Action' },
  { ruta: '/upayp1b4/marketing/tendencias', nota: 'Marketing · Tendencias' }, { ruta: '/upayp1b4/portada', nota: 'Portada' }, { ruta: '/upayp1b4/editorial', nota: 'Guías' }, { ruta: '/upayp1b4/campanas', nota: 'Campañas' },
  { ruta: '/upayp1b4/usuarios', nota: 'Usuarios' }, { ruta: '/upayp1b4/perfil', nota: 'Perfil' }, { ruta: '/upayp1b4/curation', nota: 'Redirección heredada a Tráfico y ventas' }, { ruta: '/upayp1b4/amazon-import', nota: 'Redirección heredada a Importar' },
];

export function areaDeActivo(activo: string): AreaMenu | undefined {
  return AREAS.find((a) => a.entradas.some((e) => e.id === activo)) ?? AREAS.find((a) => a.id === activo);
}

/** Áreas con sus entradas filtradas por permisos. Un área sin entradas visibles desaparece. */
export function areasVisibles(user: { master?: boolean } | null | undefined): AreaMenu[] {
  const master = Boolean(user?.master);
  return AREAS.map((a) => ({ ...a, entradas: a.entradas.filter((e) => !e.soloMaster || master) })).filter((a) => a.entradas.length > 0);
}

/** Todas las rutas (sin ancla) que el menú enlaza para un usuario. */
export const rutasDelMenu = (user: { master?: boolean } | null | undefined): string[] => areasVisibles(user).flatMap((a) => [a.href, ...a.entradas.map((e) => e.href)]);
