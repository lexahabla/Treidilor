/**
 * TREIDILOR — Plegables accesibles del panel «Tráfico y ventas» (navegador).
 * Marcado (BloquePlegable.astro): [data-plegable] > cabecera > [data-plegable-boton] (botón nativo
 * con aria-expanded/aria-controls) + [data-plegable-cuerpo]. Plegar sólo oculta: el contenido, sus
 * filtros y su orden siguen en el DOM y no se recarga nada. Recuerda el estado en la sesión.
 */
import { clavePlegable, estadoInicialPlegable, textoBotonPlegable } from '../lib/tablaLimitada';

function leer(clave: string): string | null {
  try { return window.sessionStorage.getItem(clave); } catch { return null; }
}
function guardar(clave: string, valor: string): void {
  try { window.sessionStorage.setItem(clave, valor); } catch { /* modo privado: sin memoria */ }
}

/** Botón y cuerpo PROPIOS del plegable (no los de plegables anidados). */
function partes(raiz: HTMLElement): { boton: HTMLButtonElement | null; cuerpo: HTMLElement | null } {
  const id = raiz.dataset.plegable || '';
  return {
    boton: raiz.querySelector<HTMLButtonElement>(`[data-plegable-boton="${CSS.escape(id)}"]`),
    cuerpo: raiz.querySelector<HTMLElement>(`[data-plegable-cuerpo="${CSS.escape(id)}"]`),
  };
}

export function aplicarPlegable(raiz: HTMLElement, abierto: boolean, persistir = true): void {
  const { boton, cuerpo } = partes(raiz);
  if (!boton || !cuerpo) return;
  boton.setAttribute('aria-expanded', String(abierto));
  cuerpo.hidden = !abierto;
  raiz.dataset.abierto = abierto ? '1' : '0';
  const estado = boton.querySelector('[data-plegable-estado]');
  if (estado) estado.textContent = textoBotonPlegable(abierto);
  if (persistir && raiz.id) guardar(clavePlegable(raiz.id), abierto ? '1' : '0');
  if (abierto) raiz.dispatchEvent(new CustomEvent('plegable:abierto', { bubbles: true, detail: { id: raiz.id } }));
}

export function iniciarPlegables(ambito: ParentNode = document): void {
  ambito.querySelectorAll<HTMLElement>('[data-plegable]').forEach((raiz) => {
    if (raiz.dataset.plegableListo === '1') return;
    raiz.dataset.plegableListo = '1';
    const { boton } = partes(raiz);
    if (!boton) return;
    const porDefecto = raiz.dataset.abiertoDefecto !== '0';
    aplicarPlegable(raiz, estadoInicialPlegable(raiz.id ? leer(clavePlegable(raiz.id)) : null, porDefecto), false);
    // <button> nativo: Enter y Espacio ya generan «click» (teclado incluido).
    boton.addEventListener('click', () => aplicarPlegable(raiz, boton.getAttribute('aria-expanded') !== 'true'));
  });
}
