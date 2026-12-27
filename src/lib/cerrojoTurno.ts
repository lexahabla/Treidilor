/**
 * TREIDILOR — TURNO DE UN PROCESO PERIÓDICO (compartido entre contenedores durante un despliegue)
 * Un archivo con el identificador de quien trabaja y un latido: si el proceso muere, caduca solo. Lo usan los vigilantes de eBay y de Amazon;
 * el catálogo se sigue protegiendo aparte con `tomarCerrojo()`.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { dataFile } from './paths';

const CADUCA_MS = 90_000;
export interface Turno { tomar(): string | null; esMio(id: string): boolean; soltar(id: string): void }

export function crearTurno(archivo: string): Turno {
  let latido: ReturnType<typeof setInterval> | null = null;
  const esMio = (id: string): boolean => { try { return fs.readFileSync(dataFile(archivo), 'utf-8') === id; } catch { return false; } };
  return {
    esMio,
    tomar() {
      const ruta = dataFile(archivo), id = randomUUID();
      for (let i = 0; i < 2; i++) {
        try { fs.writeFileSync(ruta, id, { flag: 'wx' }); latido = setInterval(() => { try { const d = new Date(); fs.utimesSync(ruta, d, d); } catch { /* retirado */ } }, 20_000); latido.unref?.(); return id; }
        catch { try { if (Date.now() - fs.statSync(ruta).mtimeMs > CADUCA_MS) fs.rmSync(ruta, { force: true }); else return null; } catch { /* lo soltaron */ } }
      }
      return null;
    },
    soltar(id) { if (latido) clearInterval(latido); latido = null; if (esMio(id)) try { fs.rmSync(dataFile(archivo), { force: true }); } catch { /* ya no está */ } },
  };
}
