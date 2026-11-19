#!/usr/bin/env node
/**
 * VALIDADOR DE PROCEDENCIA (D02) de los datos reales que aporta el propietario a los agentes 02, 09 y 11. Solo LEE un archivo local (fuera del repositorio), lo pasa por el adaptador
 * del agente y comprueba procedencia y fecha. No usa red, no escribe nada y NUNCA imprime el contenido: solo origen, recuentos y los motivos de lo que falta (referencia + campo).
 *   node scripts/automation/validar-fuentes-reales.mjs --agente 02 --archivo <afiliacion.csv> --capturado AAAA-MM-DD [--hoy AAAA-MM-DD]
 *   node scripts/automation/validar-fuentes-reales.mjs --agente 09 --archivo <competencia.csv>
 *   node scripts/automation/validar-fuentes-reales.mjs --agente 11 --archivo <nichos.json>
 * Código de salida: 0 = apto (real y completo) · 1 = no apto (sintético o incompleto) · 2 = uso incorrecto o archivo no admitido.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { datasetDesdeCsv } from '../../automation/fuentes/afiliacion.mjs';
import { datosDesdeCsv } from '../../automation/fuentes/competencia.mjs';
import { nichosDesdeJson } from '../../automation/fuentes/nichos.mjs';
import { procedenciaAfiliacion, procedenciaCompetencia, procedenciaNichos } from '../../automation/fuentes/procedencia.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
const salir = (m, c = 2) => { console.error(m); process.exit(c); };
if (!['02', '09', '11'].includes(args.agente) || !args.archivo) salir('Uso: validar-fuentes-reales.mjs --agente 02|09|11 --archivo <archivo fuera del repositorio> [--capturado AAAA-MM-DD] [--hoy AAAA-MM-DD]');
const archivo = path.resolve(args.archivo);
if (archivo.toLowerCase().startsWith(RAIZ.toLowerCase() + path.sep)) salir('El archivo de datos reales debe estar FUERA del repositorio.');
if (!fs.existsSync(archivo) || !fs.statSync(archivo).isFile()) salir('No existe el archivo indicado.');
const texto = fs.readFileSync(archivo, 'utf8');
const hoy = args.hoy ?? new Date().toISOString().slice(0, 10);

let resultado; let rechazos = [];
if (args.agente === '02') {
  const r = datasetDesdeCsv(texto, { capturadoEn: args.capturado });
  if (!r.dataset) { console.log(JSON.stringify({ agente: '02', origen: 'incompleto', apta: false, errores_del_adaptador: r.errores.slice(0, 20) }, null, 2)); process.exit(1); }
  resultado = procedenciaAfiliacion(r.dataset, { hoy });
} else if (args.agente === '09') {
  const r = datosDesdeCsv(texto);
  if (!r.datos) { console.log(JSON.stringify({ agente: '09', origen: 'incompleto', apta: false, errores_del_adaptador: [r.error] }, null, 2)); process.exit(1); }
  rechazos = r.rechazos; resultado = procedenciaCompetencia(r.datos, { hoy });
} else {
  const r = nichosDesdeJson(texto);
  if (!r.nichos) { console.log(JSON.stringify({ agente: '11', origen: 'incompleto', apta: false, errores_del_adaptador: r.errores.slice(0, 20) }, null, 2)); process.exit(1); }
  resultado = procedenciaNichos(r.nichos, { hoy });
}
console.log(JSON.stringify({ agente: args.agente, hoy, ...resultado, filas_rechazadas_por_el_adaptador: rechazos.slice(0, 20) }, null, 2));
process.exit(resultado.apta ? 0 : 1);
