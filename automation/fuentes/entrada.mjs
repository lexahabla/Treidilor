/**
 * ENTRADA DE DATOS DE LAS PERSONAS para los agentes 02, 09 y 11 (módulo común). Estos agentes NO acceden a ninguna web ni API: analizan datos que APORTA una persona (con fuente y
 * fecha). Aquí solo se LEEN esos datos de forma acotada y segura (CSV/JSON pegado o subido): límites de tamaño, sin caracteres de control ni credenciales, errores por fila. No decide
 * nada, no inventa valores (una celda vacía es «no disponible») y no escribe: la validación de fondo la hace siempre el propio agente. Fuera de `automation/director/` (no forma parte
 * del paquete del Director).
 */
import { detectarSecreto } from '../director/ledger.mjs';

export const LIMITES = Object.freeze({ bytes: 256 * 1024, filas: 500, columnas: 40, celda: 600 });
export class ErrorEntrada extends Error { constructor(mensaje) { super(mensaje); this.name = 'ErrorEntrada'; } }

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Lee un CSV (separador «,» o «;», comillas dobles, saltos CRLF/LF). Devuelve filas como objetos por cabecera. Lanza ErrorEntrada si excede los límites. */
export function leerCsv(texto, limites = LIMITES) {
  if (typeof texto !== 'string') throw new ErrorEntrada('El contenido debe ser texto.');
  if (Buffer.byteLength(texto, 'utf8') > limites.bytes) throw new ErrorEntrada(`El archivo supera ${limites.bytes} bytes.`);
  const t = texto.replace(/^﻿/, '');
  if (CONTROL.test(t)) throw new ErrorEntrada('El archivo contiene caracteres de control.');
  const primera = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (primera.match(/;/g) ?? []).length > (primera.match(/,/g) ?? []).length ? ';' : ',';
  const filas = []; let fila = []; let celda = ''; let comillas = false;
  const cerrarCelda = () => { fila.push(celda); celda = ''; };
  const cerrarFila = () => { cerrarCelda(); if (fila.some((c) => c.trim() !== '')) filas.push(fila); fila = []; };
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (comillas) { if (c === '"') { if (t[i + 1] === '"') { celda += '"'; i += 1; } else comillas = false; } else celda += c; }
    else if (c === '"' && celda === '') comillas = true;
    else if (c === sep) cerrarCelda();
    else if (c === '\n') cerrarFila();
    else if (c === '\r') { /* se ignora: el \n cierra la fila */ }
    else celda += c;
    if (celda.length > limites.celda) throw new ErrorEntrada(`Una celda supera ${limites.celda} caracteres.`);
    if (filas.length > limites.filas + 1) throw new ErrorEntrada(`Se admiten como máximo ${limites.filas} filas.`);
  }
  if (comillas) throw new ErrorEntrada('Hay comillas sin cerrar.');
  if (celda !== '' || fila.length) cerrarFila();
  if (!filas.length) throw new ErrorEntrada('El archivo está vacío.');
  const cabecera = filas[0].map((h) => h.trim());
  if (cabecera.length > limites.columnas || new Set(cabecera).size !== cabecera.length || cabecera.some((h) => !/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(h))) throw new ErrorEntrada('La cabecera no es válida (nombres únicos, letras/números/_ y hasta ' + limites.columnas + ' columnas).');
  return { cabecera, filas: filas.slice(1).map((f, i) => { if (f.length > cabecera.length) throw new ErrorEntrada(`La fila ${i + 2} tiene más celdas que la cabecera.`); return Object.fromEntries(cabecera.map((h, j) => [h, (f[j] ?? '').trim()])); }) };
}

/** JSON acotado: tamaño, sintaxis y credenciales. */
export function leerJson(texto, limites = LIMITES) {
  if (typeof texto !== 'string') throw new ErrorEntrada('El contenido debe ser texto.');
  if (Buffer.byteLength(texto, 'utf8') > limites.bytes) throw new ErrorEntrada(`El archivo supera ${limites.bytes} bytes.`);
  let v; try { v = JSON.parse(texto); } catch { throw new ErrorEntrada('El JSON no es válido.'); }
  const s = detectarSecreto(JSON.stringify(v)); if (s) throw new ErrorEntrada(`El contenido parece incluir una credencial (${s}); no se acepta.`);
  return v;
}

export const celdaTexto = (v, max = 160) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null; };
export const celdaNumero = (v) => { const t = String(v ?? '').trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : NaN; };
export const celdaFecha = (v) => { const t = String(v ?? '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(t) && Number.isFinite(Date.parse(t)) ? t : null; };
export const celdaBool = (v) => { const t = String(v ?? '').trim().toLowerCase(); return ['si', 'sí', 'true', '1', 'yes'].includes(t) ? true : ['no', 'false', '0'].includes(t) ? false : null; };
export const secretoEn = (valor) => detectarSecreto(JSON.stringify(valor));
