/**
 * Utilidades para insertar datos externos en HTML construido como texto. Puras (sin dependencias de Node):
 * sirven en el servidor y en los `<script>` que procesa Astro. Los `<script is:inline>` del panel tienen sus propias copias.
 */

const ENTIDADES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Texto apto para contenido o para un atributo entrecomillado. */
export function escapeHtml(valor: unknown): string {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ENTIDADES[c]);
}

/** URL apta para navegar: sólo http(s) o relativa; cualquier otro esquema (javascript:, data:…) devuelve ''. No escapa. */
export function urlHttp(valor: unknown): string {
  const texto = String(valor ?? '').trim();
  if (!texto) return '';
  try {
    const { protocol } = new URL(texto, 'https://treidilor.com');
    return protocol === 'http:' || protocol === 'https:' ? texto : '';
  } catch {
    return '';
  }
}
