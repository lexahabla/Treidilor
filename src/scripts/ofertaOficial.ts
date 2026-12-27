/**
 * TREIDILOR — PRECIO OFICIAL DE AMAZON EN LA FICHA (ver `lib/networks/amazon/ofertas.ts`)
 * Lo pone sobre «Ver precio en Amazon» con su fecha, su hora y la exoneración que pide la Licencia §2(i), y lo quita al caducar (1 h). No se
 * guarda en ningún almacén del navegador.
 */
interface Oferta { precio?: number; moneda?: string; condicion?: string; disponibilidad?: string; vendedor?: string; consultadoEn: string; caducaEn: string }

export function montarOfertaOficial(): void {
  const bloque = document.querySelector<HTMLElement>('[data-oferta-oficial]'), importe = bloque?.querySelector<HTMLElement>('.price-main'), nota = bloque?.querySelector<HTMLElement>('[data-oferta-nota]');
  const avisoBase = bloque?.querySelector<HTMLElement>('.price-disclaimer');
  if (!bloque || !importe || !nota) return;
  const propio = importe.textContent ?? ''; let hasta = 0, pidiendo = false;
  const linea = (texto: string, clase: string) => { const p = document.createElement('p'); p.className = clase; p.textContent = texto; nota.append(p); };
  const quitar = () => { hasta = 0; importe.textContent = propio; importe.classList.add('is-consulta'); nota.replaceChildren(); nota.hidden = true; if (avisoBase) avisoBase.hidden = false; };
  const poner = (o: Oferta) => {
    hasta = Date.parse(o.caducaEn); nota.replaceChildren();
    if (o.precio !== undefined) { importe.textContent = new Intl.NumberFormat('es-ES', { style: 'currency', currency: o.moneda ?? 'EUR' }).format(o.precio); importe.classList.remove('is-consulta'); } else { importe.textContent = propio; importe.classList.add('is-consulta'); }
    const detalle = [o.condicion, o.disponibilidad, o.vendedor && `Vendido por ${o.vendedor}`].filter(Boolean).join(' · ');
    if (detalle) linea(detalle, 'oferta-detalle');
    const cuando = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(o.consultadoEn));
    linea(`${o.precio !== undefined ? 'Precio' : 'Disponibilidad'} en Amazon.es: ${cuando} (hora peninsular española).`, 'oferta-sello');
    linea('Los precios y disponibilidad del Producto son precisos en la fecha y hora indicados y están sujetos a cambios. Se aplicará a la compra del producto el precio e información de disponibilidad que aparezca en Amazon.es en el momento de la compra.', 'oferta-legal');
    if (o.vendedor) linea('PARTE DEL CONTENIDO QUE APARECE EN ESTE SITIO PROCEDE DE AMAZON. ESTE CONTENIDO SE OFRECE EN SU CONDICIÓN ACTUAL Y PODRÁ MODIFICARSE O ELIMINARSE EN CUALQUIER MOMENTO.', 'oferta-legal');
    nota.hidden = false; if (avisoBase) avisoBase.hidden = true;
  };
  const pedir = async () => {
    if (pidiendo) return; pidiendo = true;
    try {
      const asin = bloque.dataset.ofertaOficial!, r = await fetch(`/api/amazon/ofertas?asins=${asin}`, { cache: 'no-store' });
      const o = r.ok ? ((await r.json()) as { ofertas: Record<string, Oferta> }).ofertas[asin] : undefined;
      if (o && Date.parse(o.caducaEn) > Date.now()) poner(o); else quitar();
    } catch { if (hasta <= Date.now()) quitar(); } finally { pidiendo = false; }
  };
  const revisar = () => { if (!hasta || document.hidden) return; if (hasta <= Date.now()) quitar(); if (hasta - Date.now() < 3 * 60_000) void pedir(); };
  void pedir();
  window.setInterval(() => { if (hasta && hasta <= Date.now()) quitar(); revisar(); }, 60_000);
  document.addEventListener('visibilitychange', revisar);
  window.addEventListener('pageshow', revisar);
}
