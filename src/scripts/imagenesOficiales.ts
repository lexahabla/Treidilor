/**
 * TREIDILOR — FOTOS OFICIALES DE AMAZON EN EL NAVEGADOR (ver `lib/networks/amazon/imagenes.ts`)
 * Sólo pide las de productos que están a la vista, de 10 en 10. El enlace no se guarda en ningún almacén: vive en esta página, se renueva
 * antes de caducar y, si no se puede, vuelve la ilustración propia.
 */
import { parametroTactil } from './amazonOficial';

interface Imagen { url: string; otras?: string[]; enlace: string; caducaEn: string }
const RENOVAR_ANTES_MS = 30 * 60_000;
const LOTE = 10;
const ATRIBUTOS = ['href', 'target', 'rel', 'aria-label', 'title', 'tabindex', 'aria-hidden'];

export function montarImagenesOficiales(): void {
  const imagenes = [...document.querySelectorAll<HTMLImageElement>('img[data-imagen-oficial]')];
  if (!imagenes.length) return;
  const vence = new Map<HTMLImageElement, number>();
  const cola = new Set<HTMLImageElement>();
  let espera = 0;

  /** En la ficha, la foto oficial va con su enlace a Amazon (Licencia §2(c)iii). */
  const nota = (img: HTMLImageElement, enlace?: string) => {
    const n = img.closest('.product-gallery')?.querySelector<HTMLElement>('.gallery-note'); if (!n) return;
    n.dataset.propia ??= n.textContent ?? '';
    if (!enlace) { n.textContent = n.dataset.propia; return; }
    const a = Object.assign(document.createElement('a'), { href: enlace, target: '_blank', rel: 'sponsored nofollow noopener', textContent: 'Ver el producto en Amazon' });
    n.replaceChildren('Foto de Amazon. ', a);
  };
  /** En una tarjeta, la foto oficial enlaza a Amazon y sólo a Amazon; el título y el resto de la tarjeta siguen llevando a nuestra ficha. */
  const enlazar = (img: HTMLImageElement, enlace?: string) => {
    const a = img.closest<HTMLAnchorElement>('a'); if (!a) return;
    a.dataset.propio ??= JSON.stringify(ATRIBUTOS.map((n) => a.getAttribute(n)));
    const nombre = img.alt || img.closest('article, li')?.querySelector('h3')?.textContent?.trim() || 'producto';
    const valores = enlace ? [enlace, '_blank', 'sponsored nofollow noopener', `Ver en Amazon: ${nombre}`, 'Ver en Amazon', null, null] : JSON.parse(a.dataset.propio) as Array<string | null>;
    ATRIBUTOS.forEach((n, i) => { const v = valores[i]; if (v === null) a.removeAttribute(n); else a.setAttribute(n, v); });
    a.classList.toggle('foto-amazon', Boolean(enlace));
  };
  /** Las demás vistas, en la galería de miniaturas de siempre (la página deja su plantilla sólo con el permiso abierto). */
  const miniaturas = (img: HTMLImageElement, urls: string[]) => {
    const caja = img.closest('.product-gallery')?.querySelector<HTMLElement>('[data-vistas-oficiales]'), plantilla = caja?.querySelector('template'); if (!caja || !plantilla) return;
    caja.querySelectorAll('.product-thumb').forEach((x) => x.remove());
    caja.hidden = urls.length < 2; if (caja.hidden) return;
    urls.forEach((url, n) => {
      const b = plantilla.content.firstElementChild!.cloneNode(true) as HTMLElement, foto = b.querySelector('img')!;
      foto.referrerPolicy = 'no-referrer'; foto.src = url; foto.onerror = () => b.remove();
      b.classList.toggle('is-active', n === 0); b.setAttribute('aria-label', `Ver imagen ${n + 1} de ${urls.length}`);
      b.addEventListener('click', () => { img.src = url; caja.querySelectorAll('.product-thumb').forEach((x) => x.classList.toggle('is-active', x === b)); });
      caja.append(b);
    });
  };
  const ilustracion = (img: HTMLImageElement) => {
    vence.delete(img); miniaturas(img, []);
    if (!img.dataset.ilustracion) return;
    img.src = img.dataset.ilustracion;
    img.alt = img.dataset.altIlustracion ?? '';
    nota(img); enlazar(img);
  };
  const oficial = (img: HTMLImageElement, i: Imagen) => {
    img.dataset.ilustracion ??= img.getAttribute('src') ?? '';
    img.dataset.altIlustracion ??= img.alt;
    img.referrerPolicy = 'no-referrer';
    img.src = i.url;
    img.alt = img.dataset.altIlustracion.replace(/^Ilustración:\s*/, '');
    vence.set(img, Date.parse(i.caducaEn));
    nota(img, i.enlace); enlazar(img, i.enlace); miniaturas(img, [i.url, ...(i.otras ?? [])]);
  };

  const pedir = async () => {
    espera = 0;
    const lote = [...cola];
    cola.clear();
    const asins = [...new Set(lote.map((i) => i.dataset.imagenOficial!))];
    for (let n = 0; n < asins.length; n += LOTE) {
      const parte = asins.slice(n, n + LOTE);
      try {
        const r = await fetch(`/api/amazon/imagenes?asins=${parte.join(',')}${parametroTactil()}`, { cache: 'no-store' });
        const d = r.ok ? (await r.json()) as { imagenes: Record<string, Imagen> } : { imagenes: {} };
        for (const img of lote) { const i = d.imagenes[img.dataset.imagenOficial!]; if (i && Date.parse(i.caducaEn) > Date.now()) oficial(img, i); }
      } catch { /* se queda la ilustración */ }
    }
  };
  const encolar = (img: HTMLImageElement) => { cola.add(img); if (!espera) espera = window.setTimeout(pedir, 150); };

  const vista = new IntersectionObserver((entradas) => {
    for (const e of entradas) if (e.isIntersecting) { vista.unobserve(e.target); encolar(e.target as HTMLImageElement); }
  }, { rootMargin: '200px' });
  for (const img of imagenes) {
    img.addEventListener('error', () => { if (vence.has(img)) ilustracion(img); });
    vista.observe(img);
  }

  const revisar = () => {
    if (document.hidden) return;
    for (const [img, hasta] of vence) {
      if (hasta <= Date.now()) { ilustracion(img); vista.observe(img); }
      else if (hasta - Date.now() < RENOVAR_ANTES_MS) encolar(img);
    }
  };
  window.setInterval(revisar, 5 * 60_000);
  document.addEventListener('visibilitychange', revisar);
  window.addEventListener('pageshow', revisar);
}
