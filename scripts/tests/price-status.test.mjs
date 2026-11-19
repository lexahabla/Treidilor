// C2 del Agente 04 · política de estado del precio (vista pura, sin red ni escrituras): verificado / pendiente / error / sin disponibilidad confirmada / sin precio.
import test from 'node:test';
import assert from 'node:assert/strict';

const { priceStatusOf, summarizePriceStatus, DEFAULT_MAX_AGE_DAYS } = await import('../../src/lib/priceStatus.ts');
const NOW = new Date('2026-11-19T12:00:00.000Z');
const dias = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const prod = (over = {}) => ({ id: 'p', price: 19.99, inStock: true, ...over });
const verificado = (n, extra = {}) => ({ extra: { refresh: { lastVerifiedAt: dias(n), lastAttemptAt: dias(n), status: 'ok', failures: 0, ...extra } } });

test('ACTUALIZADO Y VERIFICADO · verificación reciente, sin fallo posterior y disponibilidad confirmada', () => {
  const s = priceStatusOf(prod(verificado(3)), NOW);
  assert.equal(s.state, 'actualizado_verificado'); assert.equal(s.availability, 'confirmada'); assert.equal(s.needsRefresh, false); assert.equal(s.verifiedAgeDays, 3);
  assert.equal(priceStatusOf(prod({ lastPriceSync: dias(5) }), NOW).state, 'actualizado_verificado', '`lastPriceSync` también cuenta como verificación real');
});

test('PENDIENTE · verificación antigua, solo capturado/importado, o sin ninguna fecha', () => {
  const vieja = priceStatusOf(prod(verificado(45)), NOW); assert.equal(vieja.state, 'pendiente_actualizacion'); assert.equal(vieja.needsRefresh, true); assert.match(vieja.reason, /45 días/);
  const soloCaptura = priceStatusOf(prod({ extra: { priceReading: { capturedAt: dias(2), capturedAtInferred: false } } }), NOW); assert.equal(soloCaptura.state, 'pendiente_actualizacion'); assert.match(soloCaptura.reason, /capturado\/importado/);
  const nada = priceStatusOf(prod(), NOW); assert.equal(nada.state, 'pendiente_actualizacion'); assert.match(nada.reason, /ni fecha de captura/);
});

test('ERROR AL OBTENER · un fallo posterior a la última verificación pasa a error y conserva el precio como pendiente; un fallo ANTERIOR ya no cuenta', () => {
  const fallo = priceStatusOf(prod({ extra: { refresh: { lastVerifiedAt: dias(10), lastAttemptAt: dias(1), status: 'error', failures: 2, lastError: 'HTTP 503' } } }), NOW);
  assert.equal(fallo.state, 'error_obtencion'); assert.equal(fallo.lastError, 'HTTP 503'); assert.equal(fallo.needsRefresh, true);
  const sinVerificar = priceStatusOf(prod({ extra: { refresh: { lastAttemptAt: dias(1), status: 'error', failures: 1, lastError: 'cuota' } } }), NOW); assert.equal(sinVerificar.state, 'error_obtencion');
  const superado = priceStatusOf(prod({ extra: { refresh: { lastVerifiedAt: dias(1), lastAttemptAt: dias(5), status: 'error', failures: 3, lastError: 'viejo' } } }), NOW);
  assert.equal(superado.state, 'actualizado_verificado'); assert.equal(superado.lastError, null);
});

test('SIN DISPONIBILIDAD CONFIRMADA · agotado declarado o stock sin informar con precio verificado; nunca se supone que hay stock', () => {
  const agotado = priceStatusOf(prod({ inStock: false, ...verificado(2) }), NOW); assert.equal(agotado.state, 'sin_disponibilidad_confirmada'); assert.equal(agotado.availability, 'agotado'); assert.equal(agotado.needsRefresh, false);
  const sinDato = priceStatusOf({ id: 'p', price: 10, ...verificado(2) }, NOW); assert.equal(sinDato.state, 'sin_disponibilidad_confirmada'); assert.equal(sinDato.availability, 'no_confirmada'); assert.equal(sinDato.needsRefresh, true);
});

test('SIN PRECIO VÁLIDO · ausente, cero, negativo o no numérico: nunca se trata como 0 ni como gratis', () => {
  for (const price of [undefined, null, 0, -5, NaN, '19.99', Infinity]) assert.equal(priceStatusOf(prod({ price, ...verificado(1) }), NOW).state, 'sin_precio', String(price));
  assert.equal(priceStatusOf(null, NOW).state, 'sin_precio');
});

test('PLAZO · 30 días por defecto (igual que las advertencias del Agente 04) y configurable', () => {
  assert.equal(DEFAULT_MAX_AGE_DAYS, 30);
  assert.equal(priceStatusOf(prod(verificado(30)), NOW).state, 'actualizado_verificado'); assert.equal(priceStatusOf(prod(verificado(31)), NOW).state, 'pendiente_actualizacion');
  assert.equal(priceStatusOf(prod(verificado(31)), NOW, { maxAgeDays: 60 }).state, 'actualizado_verificado');
});

test('RESUMEN · cuenta cada estado y no modifica los productos', () => {
  const lista = [prod(verificado(1)), prod(verificado(60)), prod({ price: 0 }), prod({ inStock: false, ...verificado(1) })];
  const copia = JSON.stringify(lista);
  assert.deepEqual(summarizePriceStatus(lista, NOW), { actualizado_verificado: 1, pendiente_actualizacion: 1, error_obtencion: 0, sin_disponibilidad_confirmada: 1, sin_precio: 1 });
  assert.equal(JSON.stringify(lista), copia);
});
