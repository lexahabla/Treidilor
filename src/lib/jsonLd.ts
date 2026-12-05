/** Serializa datos estructurados para un <script type="application/ld+json">: «<» se escapa para que ningún texto cierre la etiqueta. */
export function jsonLd(datos: unknown): string {
  return JSON.stringify(datos).replace(/</g, '\\u003c');
}
