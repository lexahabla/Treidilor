/**
 * TREIDILOR — Límite inicial de 10 filas en tablas y listas del panel (navegador).
 * Marcado: cualquier contenedor con [data-limite-filas] (tbody, ul…); sus hijos directos son las filas.
 * Las filas que otro filtro oculta con la clase «hidden» no cuentan; el límite usa el atributo
 * `hidden` (independiente de esa clase) y se recalcula solo cuando cambian los filtros
 * (MutationObserver). Controles: «Mostrar 10 más», «Mostrar todas (N)», «Mostrar menos»
 * y un recuento anunciado con aria-live.
 */
import { controlesLimite, siguienteLimite, LIMITE_INICIAL, type AccionLimite } from '../lib/tablaLimitada';

function crearBoton(texto: string, accion: AccionLimite): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lf-boton';
  b.dataset.limiteAccion = accion;
  b.textContent = texto;
  return b;
}

const elegible = (f: Element) => !f.classList.contains('hidden') && (f as HTMLElement).dataset.limiteExcluir !== '1';

export function iniciarLimitadores(ambito: ParentNode = document): void {
  ambito.querySelectorAll<HTMLElement>('[data-limite-filas]').forEach((cont) => {
    if (cont.dataset.limiteListo === '1') return;
    cont.dataset.limiteListo = '1';
    let limite = LIMITE_INICIAL;
    const nombre = cont.dataset.limiteEtiqueta || 'filas';

    const controles = document.createElement('div');
    controles.className = 'lf-controles';
    controles.setAttribute('role', 'group');
    controles.setAttribute('aria-label', `Cantidad de ${nombre} visibles`);
    const estado = document.createElement('span');
    estado.className = 'lf-estado';
    estado.setAttribute('aria-live', 'polite');
    const mas = crearBoton(`Mostrar ${LIMITE_INICIAL} más`, 'mas');
    const todas = crearBoton('Mostrar todas', 'todas');
    const menos = crearBoton('Mostrar menos', 'menos');
    controles.append(estado, mas, todas, menos);
    const ancla = cont.closest('[data-limite-ancla]') ?? cont.closest('table') ?? cont;
    ancla.insertAdjacentElement('afterend', controles);

    // `aplicar` sólo cambia el atributo `hidden`, que los observadores no vigilan: no hay bucles.
    const aplicar = () => {
      const filas = Array.from(cont.children) as HTMLElement[];
      const elegibles = filas.filter(elegible);
      const c = controlesLimite(elegibles.length, limite);
      filas.forEach((f) => { if (!elegible(f)) f.hidden = false; });
      elegibles.forEach((f, i) => { f.hidden = i >= c.visibles; });
      controles.hidden = !c.mostrar;
      estado.textContent = c.mostrar ? `${c.texto} ${nombre}` : '';
      mas.hidden = !c.mas;
      todas.hidden = !c.todas;
      todas.textContent = `Mostrar todas (${c.total})`;
      menos.hidden = !c.menos;
    };

    controles.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-limite-accion]');
      if (!b) return;
      const total = Array.from(cont.children).filter(elegible).length;
      limite = siguienteLimite(b.dataset.limiteAccion as AccionLimite, limite, total);
      aplicar();
      // Si el botón pulsado desaparece, el foco pasa al recuento (no se pierde).
      if (b.hidden) { estado.tabIndex = -1; estado.focus(); }
    });

    // Otros filtros (buscador, casillas) cambian la clase «hidden» o reordenan filas.
    let pendiente = false;
    new MutationObserver(() => {
      if (pendiente) return;
      pendiente = true;
      requestAnimationFrame(() => { pendiente = false; aplicar(); });
    }).observe(cont, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    aplicar();
  });
}
