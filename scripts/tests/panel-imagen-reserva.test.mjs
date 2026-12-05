// Miniaturas del catálogo del panel: si fallan la imagen y su reserva, los intentos deben terminar.
// Se ejecuta el `onerror` real de la página contra una imagen simulada. Sin red ni navegador.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PANEL = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'pages', 'upayp1b4.astro'), 'utf8');
const TOPE = 25;

/** Monta una miniatura simulada con el manejador de la página y falla cada carga que indique `falla`. */
function cargarMiniatura(falla) {
  const etiquetas = [...PANEL.matchAll(/<img\b[^\n]*class="thumb-img"[^\n]*\bonerror="([^"]*)"/g)];
  assert.equal(etiquetas.length, 1, 'se espera una sola miniatura con manejador de error');
  const pedidas = [];
  let pendiente = 'https://img.invalid/principal.jpg';
  const img = {
    dataset: {},
    onerror: new Function(etiquetas[0][1]),
    set src(valor) {
      pedidas.push(valor);
      pendiente = valor;
    },
  };
  let fallos = 0;
  while (pendiente !== null && falla(pendiente) && img.onerror && fallos < TOPE) {
    pendiente = null;
    fallos += 1;
    img.onerror.call(img);
  }
  return { img, pedidas, fallos, externas: pedidas.filter((url) => /^https?:/.test(url)) };
}

test('IMAGEN-todo-falla: un solo intento de reserva externa y estado final sin imagen', () => {
  const { img, pedidas, fallos, externas } = cargarMiniatura((url) => url.startsWith('http'));
  assert.ok(fallos < TOPE, 'los reintentos no terminan');
  assert.equal(externas.length, 1);
  assert.match(externas[0], /^https:\/\/images\.unsplash\.com\//);
  assert.equal(pedidas.length, 2);
  assert.match(pedidas[1], /^data:image\//);
  assert.equal(img.dataset.estado, 'sin-imagen');
  assert.equal(img.onerror, null);
});

test('IMAGEN-reserva-funciona: se usa la reserva y no se marca como error', () => {
  const { img, pedidas } = cargarMiniatura((url) => url.includes('img.invalid'));
  assert.equal(pedidas.length, 1);
  assert.equal(img.dataset.estado, undefined);
});

test('IMAGEN-ni-la-imagen-local-carga: aun así no hay más intentos', () => {
  const { img, pedidas, fallos } = cargarMiniatura(() => true);
  assert.equal(fallos, 2);
  assert.equal(pedidas.length, 2);
  assert.equal(img.onerror, null);
});
