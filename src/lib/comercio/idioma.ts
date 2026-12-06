/**
 * ==============================================================================
 * TREIDILOR — MOTOR COMERCIAL · IDIOMA DE LA DESCRIPCIÓN
 * ==============================================================================
 * Sin IA ni servicios externos: recuento de palabras gramaticales por frase.
 * Falla cerrada: un texto que no se reconoce claramente como español no vale
 * para publicarse solo. No traduce ni reescribe nada.
 * ==============================================================================
 */
const ES = new Set(['el', 'la', 'los', 'las', 'del', 'al', 'un', 'una', 'unos', 'unas', 'y', 'con', 'por', 'para', 'sin', 'que', 'en', 'es', 'son', 'su', 'sus', 'se', 'lo', 'le', 'más', 'muy', 'este', 'esta', 'estos', 'estas', 'como', 'pero', 'hasta', 'desde', 'entre', 'sobre', 'también', 'además', 'tu', 'tus', 'de', 'ni', 'ya', 'cada', 'según', 'está', 'están', 'incluye', 'ideal']);
// Palabras propias de otras lenguas (ninguna de la lista anterior).
const OTRAS = new Set([
  // inglés
  'the', 'and', 'with', 'for', 'is', 'are', 'of', 'to', 'your', 'you', 'it', 'its', 'this', 'that', 'from', 'on', 'an', 'be', 'can', 'has', 'have', 'which', 'when', 'while', 'up', 'or', 'by', 'as', 'at', 'our', 'will', 'more', 'all',
  // portugués
  'não', 'uma', 'um', 'os', 'das', 'dos', 'do', 'da', 'em', 'é', 'com', 'você', 'seu', 'sua', 'mais', 'ou', 'também', 'pelo', 'pela',
  // francés
  'les', 'des', 'et', 'avec', 'pour', 'une', 'est', 'dans', 'du', 'vous', 'votre', 'sur', 'aux', 'qui', 'au', 'ce', 'cette',
  // italiano
  'il', 'gli', 'della', 'delle', 'che', 'è', 'di', 'per', 'nel', 'sono', 'più', 'anche', 'tuo', 'alla',
  // alemán
  'und', 'der', 'die', 'das', 'mit', 'für', 'ist', 'ein', 'eine', 'sie', 'den', 'dem', 'auf', 'von', 'oder',
  // catalán
  'amb', 'els', 'perquè', 'seva', 'aquest',
]);
OTRAS.delete('también');

const palabras = (s: string) => s.toLowerCase().match(/[a-záéíóúüñàèìòùâêîôûãõçäöß]+/g) ?? [];

/** ¿El texto está en español? Exige palabras gramaticales españolas y que apenas haya frases de otra lengua. */
export function estaEnEspanol(texto: string): boolean {
  const frases = String(texto ?? '').split(/(?<=[.!?;:•|])\s+|\n+/).map(palabras).filter((f) => f.length);
  let total = 0, es = 0, ajenas = 0;
  for (const f of frases) {
    const e = f.filter((p) => ES.has(p)).length, o = f.filter((p) => OTRAS.has(p)).length;
    total += f.length; es += e;
    if (o >= 2 && o > e) ajenas += f.length;
  }
  return total >= 8 && es >= 3 && es / total >= 0.12 && ajenas / total <= 0.15;
}
