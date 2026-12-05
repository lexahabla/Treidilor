/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · RELEVO DEL CONTENEDOR (despliegue ↔ ciclos)
 * ==============================================================================
 * El servicio despliega en `start-first`: el contenedor antiguo sólo se retira
 * cuando el NUEVO se declara sano. El nuevo, al arrancar:
 *   1. escribe su BLOQUEO en el volumen compartido (ningún ciclo puede empezar);
 *   2. comprueba si hay ciclos vivos y, mientras los haya, responde 503 al
 *      healthcheck (no hay relevo: la web la sigue sirviendo el antiguo);
 *   3. cuando no queda ninguno, se declara listo y el bloqueo caduca solo.
 * Los ciclos registran su latido y DESPUÉS miran el bloqueo; el relevo escribe
 * el bloqueo y DESPUÉS mira los latidos: al menos uno de los dos ve al otro.
 * Un bloqueo sin latido (contenedor muerto) deja de valer en un minuto.
 * ==============================================================================
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataFile } from '../paths';

const CARPETA = 'abastecimiento-relevo';
export const LATIDO_RELEVO_MS = 5_000;
/** Un bloqueo o un ciclo sin latido durante este tiempo está abandonado. */
export const ABANDONO_MS = 60_000;
/** Tras declararse listo, el bloqueo sigue vigente mientras se retira el contenedor antiguo. */
export const COLA_MS = 120_000;

interface Bloqueo { id: string; desde: string; latidoEn: string; hasta: string | null }

const carpeta = () => dataFile(CARPETA);

function bloqueos(): Bloqueo[] {
  let nombres: string[] = [];
  try { nombres = fs.readdirSync(carpeta()).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out: Bloqueo[] = [];
  for (const n of nombres) try { out.push(JSON.parse(fs.readFileSync(path.join(carpeta(), n), 'utf-8')) as Bloqueo); } catch { /* a medio escribir */ }
  return out;
}

const vigente = (b: Bloqueo, ahora: number) => (b.hasta ? ahora < Date.parse(b.hasta) : ahora - Date.parse(b.latidoEn) < ABANDONO_MS);

/** ¿Hay un despliegue relevando el contenedor? (retira de paso los bloqueos caducados o abandonados) */
export function hayRelevo(ahora = new Date()): boolean {
  let hay = false;
  for (const b of bloqueos()) {
    if (vigente(b, ahora.getTime())) hay = true;
    else try { fs.rmSync(path.join(carpeta(), `${b.id}.json`), { force: true }); } catch { /* otro lo retiró */ }
  }
  return hay;
}

/** Ciclos con latido reciente, leídos directamente del volumen (sin dependencias, para el arranque). */
function ciclosVivos(ahora: number): string[] {
  const dir = dataFile('abastecimiento-actividad');
  let nombres: string[] = [];
  try { nombres = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out: string[] = [];
  for (const n of nombres) {
    try { const t = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf-8')) as { tipo: string; latidoEn: string }; if (ahora - Date.parse(t.latidoEn) < ABANDONO_MS) out.push(t.tipo); }
    catch { out.push('ilegible'); } // ante la duda, se espera
  }
  return out;
}

export interface Relevo { listo: () => boolean; esperando: () => string[]; detener: () => void }

export function crearRelevo(opciones: { latidoMs?: number; colaMs?: number; registrar?: (m: string) => void } = {}): Relevo {
  const latido = opciones.latidoMs ?? LATIDO_RELEVO_MS;
  const decir = opciones.registrar ?? ((m: string) => console.log(`[Relevo] ${m}`));
  const b: Bloqueo = { id: randomUUID(), desde: new Date().toISOString(), latidoEn: new Date().toISOString(), hasta: null };
  const ruta = path.join(carpeta(), `${b.id}.json`);
  let listo = false, pendientes: string[] = [], reloj: ReturnType<typeof setInterval> | null = null, avisado = '';
  const escribir = () => { fs.mkdirSync(carpeta(), { recursive: true }); fs.writeFileSync(`${ruta}.tmp`, JSON.stringify(b)); fs.renameSync(`${ruta}.tmp`, ruta); };
  const parar = () => { if (reloj) clearInterval(reloj); reloj = null; };
  const paso = () => {
    try {
      b.latidoEn = new Date().toISOString();
      escribir();                                   // 1 · primero el bloqueo
      pendientes = ciclosVivos(Date.now());         // 2 · después los ciclos
      if (pendientes.length) {
        const texto = pendientes.join(', ');
        if (texto !== avisado) { decir(`ciclo en marcha (${texto}): el relevo espera.`); avisado = texto; }
        return;
      }
      listo = true; parar();
      b.hasta = new Date(Date.now() + (opciones.colaMs ?? COLA_MS)).toISOString(); escribir();
      if (avisado) decir('sin ciclos en marcha: relevo permitido.');
    } catch (error) {
      // Sin poder coordinar no se releva: el contenedor antiguo sigue sirviendo.
      pendientes = ['error_de_coordinacion'];
      console.error('[Relevo] No se pudo coordinar:', (error as Error).message);
    }
  };
  paso();
  if (!listo) { reloj = setInterval(paso, latido); reloj.unref?.(); }
  return { listo: () => listo, esperando: () => [...pendientes], detener: () => { parar(); try { fs.rmSync(ruta, { force: true }); } catch { /* ya no está */ } } };
}

let propio: Relevo | null = null;
/** Una vez por proceso del servidor en producción. Fuera de producción no hay relevo. */
export function relevoDelProceso(): Relevo | null {
  if (process.env.NODE_ENV !== 'production') return null;
  return (propio ??= crearRelevo());
}
