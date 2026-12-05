#!/usr/bin/env node
/**
 * Antes de desplegar: si hay un ciclo automático EN MARCHA, espera a que termine; si no lo hay, sale al instante.
 * No define ventanas horarias. Uso:  node scripts/esperar-ciclo.mjs && git push …
 *   --url <https://…/api/health>   --maximo <minutos, por defecto 15>   --pausa <segundos, por defecto 15>
 * Salida: 0 = se puede desplegar · 1 = no se pudo comprobar o el ciclo no terminó a tiempo.
 */
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const url = arg('url', 'https://treidilor.com/api/health');
const limite = Date.now() + Number(arg('maximo', '15')) * 60_000;
const pausa = Number(arg('pausa', '15')) * 1000;

let fallos = 0;
for (;;) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'TreidilorVerificacion-bot/1.0' }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const a = (await r.json()).automatizacion;
    fallos = 0;
    if (!a) throw new Error('la versión desplegada no informa de los ciclos');
    // El bloqueo de un relevo recién terminado dura unos minutos: sólo importa mientras haya ciclos o despliegue.
    if (!a.activa && !a.despliegueEnCurso) { console.log('Sin ciclos ni despliegue en marcha: se puede desplegar.'); process.exit(0); }
    console.log(a.activa ? `Ciclo en marcha (${a.trabajos.join(', ')} desde ${a.desde}): esperando…` : 'Hay otro despliegue relevando el contenedor: esperando…');
  } catch (error) {
    fallos += 1;
    console.error(`No se pudo consultar ${url}: ${error.message}`);
    if (fallos >= 3) { console.error('No se despliega a ciegas.'); process.exit(1); }
  }
  if (Date.now() >= limite) { console.error('El ciclo no terminó en el plazo: no se despliega.'); process.exit(1); }
  await new Promise((ok) => setTimeout(ok, pausa));
}
