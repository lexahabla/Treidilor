/**
 * TREIDILOR — FOTOS OFICIALES DE AMAZON EN EL NAVEGADOR (ver `lib/networks/amazon/imagenes.ts`)
 * Sólo pide las de productos que están a la vista, de 10 en 10. El enlace no se guarda en ningún almacén: vive en esta página, se renueva
 * antes de caducar y, si no se puede, vuelve la ilustración propia.
 */
interface Imagen { url: string; enlace: string; caducaEn: string }
const RENOVAR_ANTES_MS = 30 * 60_000;
const LOTE = 10;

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
  const ilustracion = (img: HTMLImageElement) => {
    vence.delete(img);
    if (!img.dataset.ilustracion) return;
    img.src = img.dataset.ilustracion;
    img.alt = img.dataset.altIlustracion ?? '';
    nota(img);
  };
  const oficial = (img: HTMLImageElement, i: Imagen) => {
    img.dataset.ilustracion ??= img.getAttribute('src') ?? '';
    img.dataset.altIlustracion ??= img.alt;
    img.referrerPolicy = 'no-referrer';
    img.src = i.url;
    img.alt = img.dataset.altIlustracion.replace(/^Ilustración:\s*/, '');
    vence.set(img, Date.parse(i.caducaEn));
    nota(img, i.enlace);
  };

  const pedir = async () => {
    espera = 0;
    const lote = [...cola];
    cola.clear();
    const asins = [...new Set(lote.map((i) => i.dataset.imagenOficial!))];
    for (let n = 0; n < asins.length; n += LOTE) {
      const parte = asins.slice(n, n + LOTE);
      try {
        const r = await fetch(`/api/amazon/imagenes?asins=${parte.join(',')}`, { cache: 'no-store' });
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
