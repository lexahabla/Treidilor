/**
 * Simulación del importador para el Agente 03 (`import:simulate`): ejecuta el MISMO motor de importación en modo `dryRun` y devuelve qué ocurriría con cada registro.
 * No importa, no modifica productos, no guarda informes, no crea copias de seguridad y no escribe en la cola de revisión (`processChunk` con `dryRun:true` no escribe).
 */
import crypto from 'node:crypto';
import { processChunk } from './jsonImport/service';

type Any = Record<string, any>;
export const SIMULATE_LIMITS = Object.freeze({ records: 100, bodyBytes: 512 * 1024, field: 80 });
const DEFAULT_KEYS = ['platform', 'currency', 'sellerName', 'condition', 'category', 'capturedAt'] as const;

export type SimulateResult = { ok: true; simulated: true; wouldChange: boolean; results: unknown[] } | { ok: false; status: number; code: string; message: string };

export function simulateImport(body: unknown): SimulateResult {
  const fail = (status: number, code: string, message: string): SimulateResult => ({ ok: false, status, code, message });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'peticion_no_valida', 'El cuerpo debe ser un objeto con «records».');
  const { records, defaults, ...resto } = body as Any;
  if (Object.keys(resto).length) return fail(400, 'campos_no_permitidos', `Campos no permitidos: ${Object.keys(resto).slice(0, 5).join(', ')}.`);
  if (!Array.isArray(records) || records.length < 1 || records.length > SIMULATE_LIMITS.records) return fail(400, 'registros_no_validos', `«records» debe tener de 1 a ${SIMULATE_LIMITS.records} registros.`);
  if (records.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) return fail(400, 'registros_no_validos', 'Cada registro debe ser un objeto.');
  const d: Any = {};
  if (defaults !== undefined) {
    if (!defaults || typeof defaults !== 'object' || Array.isArray(defaults)) return fail(400, 'defaults_no_validos', '«defaults» debe ser un objeto.');
    for (const [k, v] of Object.entries(defaults)) {
      if (!(DEFAULT_KEYS as readonly string[]).includes(k) || typeof v !== 'string' || v.length > SIMULATE_LIMITS.field) return fail(400, 'defaults_no_validos', `«defaults.${k}» no es válido.`);
      d[k] = v;
    }
  }
  const out = processChunk({ batchId: `sim-${crypto.randomBytes(6).toString('hex')}`, records, defaults: d, dryRun: true, indexOffset: 0 });
  return { ok: true, simulated: true, wouldChange: out.changed, results: out.results };
}
