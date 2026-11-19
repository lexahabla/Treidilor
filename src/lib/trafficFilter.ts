/**
 * Filtro de TRÁFICO AUTOMATIZADO para la analítica propia. Causa demostrada de que el seguimiento no lo distinguiera: ni `/api/analytics/event` ni `/api/redirect` miraban el agente de usuario, así que
 * rastreadores, monitores de disponibilidad, previsualizadores de enlaces y navegadores sin interfaz se contaban como visitas (rebote y «directo» inflados). No decide nada comercial: solo evita REGISTRAR
 * el evento; la navegación y la redirección funcionan igual. Si un visitante real quedara filtrado por error solo se pierde un evento de estadística, nunca una compra ni una redirección.
 */
const AUTOMATED =
  /bot\b|bot[\/;\s)]|crawl|spider|slurp|facebookexternalhit|embedly|preview|headlesschrome|phantomjs|puppeteer|playwright|selenium|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake|site24x7|better ?uptime|curl\/|wget\/|python-requests|python-urllib|aiohttp|httpclient|okhttp|go-http-client|java\/|libwww|node-fetch|axios\/|undici|postman|insomnia|n8n|scrapy/i;

/** `true` si el agente de usuario es de un programa (o falta): un navegador real siempre envía uno. */
export function isAutomatedUserAgent(userAgent: string | null | undefined): boolean {
  const ua = String(userAgent ?? '').trim();
  return ua.length < 12 || AUTOMATED.test(ua);
}
