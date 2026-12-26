/**
 * TREIDILOR — QUÉ PESA EN CADA ORDEN DEL CATÁLOGO, dicho a quien lo visita.
 * La puntuación comercial (`conversion_score`, lib/curation.ts) multiplica la comisión por las ventas u opiniones y por la valoración: es la que
 * ordena «Más destacados» y la que desempata en «Recomendados». Si cambia esa fórmula, hay que cambiar este texto y /metodologia#orden.
 */
export const COMISION_SIN_CARGO = 'Podemos recibir una comisión si compras desde un enlace de afiliación. Treidilor no añade ningún cargo al precio.';

export function notaDeOrden(orden: string): string {
  switch (orden) {
    case 'ranking': return 'Primero, precio verificado y demanda real. En el resto pesan las opiniones, la valoración y la comisión que puede pagarnos la tienda.';
    case 'precio_asc': case 'precio_desc': return 'Ordenado sólo por precio; la comisión no influye. Los productos cuyo precio se consulta en la tienda van al final.';
    case 'valoracion': return 'Ordenado por la valoración publicada; la comisión no influye.';
    case 'ventas': return 'Ordenado por ventas u opiniones publicadas; la comisión no influye.';
    case 'descuento': return 'Ordenado por descuento; la comisión no influye.';
    case 'nombre': case 'categoria': case 'comercio': case 'default': return 'La comisión no influye en este orden.';
    default: return 'En este orden pesan las ventas u opiniones, la valoración y la comisión que puede pagarnos la tienda.';
  }
}
