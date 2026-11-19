/**
 * ==============================================================================
 * TREIDILOR — BORRADORES DE AUTOMATIZACIÓN (`automation-draft/1`) · capacidad `drafts:write`
 * ==============================================================================
 * Un agente (07 marketing, 08 contenido…) deja un BORRADOR de texto en su propia bandeja. Es independiente de la cola de propuestas y de los borradores de la portada:
 *   · Alcance EXCLUSIVO `drafts:write` e interruptor propio `AUTOMATION_DRAFTS_ENABLED` (apagado por defecto, subordinado a `AUTOMATION_API_ENABLED`).
 *   · SOLO crear y consultar: no hay edición, borrado, publicación ni «aplicar». `published` es siempre false y no existe ningún camino que lo cambie.
 *   · Escribe únicamente en `automation-drafts.json`; nunca en catálogo, precios, categorías, portada, historias ni en la cola de propuestas.
 *   · Aislamiento: cada cliente ve solo SUS borradores (uno ajeno es indistinguible de uno inexistente: 404).
 *   · Idempotencia por (cliente, Idempotency-Key), límites de tamaño y de cantidad, rechazo de secretos y de enlaces con usuario/contraseña. Sin conexiones externas.
 *   · El contenido es TEXTO plano (sin HTML ejecutable): se rechazan las etiquetas, para que un borrador no pueda llegar a publicarse como código.
 * ==============================================================================
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { dataFile } from './paths';
import { canonicalJson, containsSecret } from './automationProposals';

export const DRAFT_KINDS = ['ficha', 'historia', 'campana', 'texto_seo', 'otro'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export const DRAFT_LIMITS = Object.freeze({ title: 200, bodyBytes: 20 * 1024, notes: 500, perClient: 200, total: 1000, listMax: 50, tags: 10, tag: 40 });

export interface Draft {
  id: string; clientId: string; agent: string; kind: DraftKind; title: string; body: string; tags: string[]; sources: string[]; notes: string | null;
  state: 'borrador'; published: false; createdAt: string; idempotencyKey: string; executionId: string | null; contentSha256: string; history: Array<{ at: string; event: 'creado'; by: string }>;
}
export type PublicDraft = Omit<Draft, 'idempotencyKey' | 'contentSha256' | 'clientId'>;
export type Fail = { ok: false; status: number; code: string; message: string };
const fail = (status: number, code: string, message: string): Fail => ({ ok: false, status, code, message });

const storePath = () => dataFile('automation-drafts.json');
type Doc = { schemaVersion: 1; drafts: Draft[] };
function readStore(): { status: 'ok'; doc: Doc } | { status: 'corrupt' } {
  const file = storePath();
  if (!fs.existsSync(file)) return { status: 'ok', doc: { schemaVersion: 1, drafts: [] } };
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (doc && doc.schemaVersion === 1 && Array.isArray(doc.drafts) && doc.drafts.every((d: any) => d && typeof d.id === 'string' && typeof d.clientId === 'string' && typeof d.idempotencyKey === 'string')) return { status: 'ok', doc };
  } catch { /* ilegible */ }
  return { status: 'corrupt' };
}
function writeStore(doc: Doc): void {
  const file = storePath();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc)}\n`, { mode: 0o600 });
  try { if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`); } catch { /* copia opcional */ }
  fs.renameSync(tmp, file);
}

const AGENT_RE = /^(0[0-9]|1[0-3])$/; const KEY_RE = /^[A-Za-z0-9._-]{8,80}$/; const EXEC_RE = /^[A-Za-z0-9._:-]{1,80}$/; const ID_RE = /^dr_[0-9a-f]{16}$/;
const isPlain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const TAG = /<\/?[a-z!][^>]*>/i;
const safeUrl = (raw: string): boolean => { try { const u = new URL(raw); return /^https?:$/.test(u.protocol) && !u.username && !u.password; } catch { return false; } };

export function validateDraftInput(raw: unknown): { ok: true; value: Pick<Draft, 'agent' | 'kind' | 'title' | 'body' | 'tags' | 'sources' | 'notes'> } | Fail {
  if (!isPlain(raw)) return fail(400, 'borrador_no_valido', 'El borrador debe ser un objeto.');
  const extra = Object.keys(raw).filter((k) => !['agent', 'kind', 'title', 'body', 'tags', 'sources', 'notes'].includes(k));
  if (extra.length) return fail(400, 'campos_no_permitidos', `Campos no permitidos: ${extra.slice(0, 5).join(', ')}.`);
  const agent = typeof raw.agent === 'string' ? raw.agent : '';
  if (!AGENT_RE.test(agent)) return fail(400, 'agente_no_valido', 'El agente debe ser un identificador 00–13.');
  if (!DRAFT_KINDS.includes(raw.kind as DraftKind)) return fail(400, 'tipo_no_valido', `Tipo: ${DRAFT_KINDS.join(', ')}.`);
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (title.length < 3 || title.length > DRAFT_LIMITS.title || /[\u0000-\u001f]/.test(title)) return fail(400, 'titulo_no_valido', `El título debe tener de 3 a ${DRAFT_LIMITS.title} caracteres, sin caracteres de control.`);
  const body = typeof raw.body === 'string' ? raw.body.replace(/\r\n/g, '\n').trim() : '';
  if (!body) return fail(400, 'cuerpo_no_valido', 'El cuerpo del borrador es obligatorio (texto).');
  if (Buffer.byteLength(body, 'utf8') > DRAFT_LIMITS.bodyBytes) return fail(413, 'cuerpo_demasiado_grande', `El cuerpo supera ${DRAFT_LIMITS.bodyBytes} bytes.`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body)) return fail(400, 'cuerpo_no_valido', 'El cuerpo contiene caracteres de control.');
  if (TAG.test(body) || TAG.test(title)) return fail(422, 'html_no_permitido', 'Los borradores son texto plano: no se admiten etiquetas HTML.');
  const tags = raw.tags === undefined ? [] : raw.tags;
  if (!Array.isArray(tags) || tags.length > DRAFT_LIMITS.tags || tags.some((t) => typeof t !== 'string' || !/^[\p{L}\p{N} _.-]{1,40}$/u.test(t))) return fail(400, 'etiquetas_no_validas', `Hasta ${DRAFT_LIMITS.tags} etiquetas de texto corto.`);
  const sources = raw.sources === undefined ? [] : raw.sources;
  if (!Array.isArray(sources) || sources.length > 10 || sources.some((s) => typeof s !== 'string' || s.length > 500 || !safeUrl(s))) return fail(400, 'fuentes_no_validas', 'Las fuentes deben ser hasta 10 URL http(s) sin usuario ni contraseña.');
  const notes = raw.notes === undefined || raw.notes === null ? null : typeof raw.notes === 'string' ? raw.notes.trim().slice(0, DRAFT_LIMITS.notes) : undefined;
  if (notes === undefined) return fail(400, 'notas_no_validas', 'Las notas deben ser texto.');
  if (containsSecret(`${title}\n${body}\n${(tags as string[]).join('\n')}\n${(sources as string[]).join('\n')}\n${notes ?? ''}`)) return fail(422, 'contenido_sensible', 'El contenido parece incluir una credencial o clave; no se guarda.');
  return { ok: true, value: { agent, kind: raw.kind as DraftKind, title, body, tags: tags as string[], sources: sources as string[], notes } };
}

const view = (d: Draft): PublicDraft => { const { idempotencyKey: _k, contentSha256: _h, clientId: _c, ...rest } = d; return rest; };

export type CreateDraftResult = { ok: true; created: boolean; draft: PublicDraft } | Fail;
export function createDraft(clientId: string, raw: unknown, meta: { idempotencyKey?: unknown; executionId?: unknown }, now: Date = new Date()): CreateDraftResult {
  const key = typeof meta.idempotencyKey === 'string' ? meta.idempotencyKey : '';
  if (!KEY_RE.test(key)) return fail(400, 'idempotency_key_obligatoria', 'Se exige la cabecera Idempotency-Key (8–80 caracteres: letras, números, . _ -).');
  const executionId = meta.executionId === undefined || meta.executionId === null || meta.executionId === '' ? null : String(meta.executionId);
  if (executionId !== null && !EXEC_RE.test(executionId)) return fail(400, 'ejecucion_no_valida', 'X-Execution-Id no es válido.');
  const v = validateDraftInput(raw);
  if (!v.ok) return v;
  const read = readStore();
  if (read.status !== 'ok') return fail(423, 'almacen_ilegible', 'El archivo de borradores está dañado y no se sobrescribe.');
  const hash = crypto.createHash('sha256').update(canonicalJson(v.value)).digest('hex');
  const same = read.doc.drafts.find((d) => d.clientId === clientId && d.idempotencyKey === key);
  if (same) return same.contentSha256 === hash ? { ok: true, created: false, draft: view(same) } : fail(409, 'idempotencia_conflicto', 'Esa Idempotency-Key ya se usó con otro borrador.');
  if (read.doc.drafts.filter((d) => d.clientId === clientId).length >= DRAFT_LIMITS.perClient) return fail(429, 'limite_borradores', `Máximo ${DRAFT_LIMITS.perClient} borradores por cliente.`);
  if (read.doc.drafts.length >= DRAFT_LIMITS.total) return fail(429, 'bandeja_llena', 'La bandeja de borradores está llena; el propietario debe revisarla.');
  const draft: Draft = { id: `dr_${crypto.randomBytes(8).toString('hex')}`, clientId, ...v.value, state: 'borrador', published: false, createdAt: now.toISOString(), idempotencyKey: key, executionId, contentSha256: hash, history: [{ at: now.toISOString(), event: 'creado', by: `cliente:${clientId}` }] };
  writeStore({ schemaVersion: 1, drafts: [...read.doc.drafts, draft] });
  return { ok: true, created: true, draft: view(draft) };
}

/** Un cliente solo ve SUS borradores; uno ajeno o inexistente es indistinguible (404). */
export function getDraft(clientId: string, id: string): { ok: true; draft: PublicDraft } | Fail {
  const read = readStore();
  if (read.status !== 'ok') return fail(423, 'almacen_ilegible', 'El archivo de borradores está dañado.');
  const d = ID_RE.test(id) ? read.doc.drafts.find((x) => x.id === id && x.clientId === clientId) : undefined;
  return d ? { ok: true, draft: view(d) } : fail(404, 'no_encontrada', 'Borrador no encontrado.');
}

export function listDrafts(clientId: string, limit: number = DRAFT_LIMITS.listMax): { ok: true; drafts: Array<Omit<PublicDraft, 'body'>> } | Fail {
  const read = readStore();
  if (read.status !== 'ok') return fail(423, 'almacen_ilegible', 'El archivo de borradores está dañado.');
  const n = Math.min(Math.max(Math.trunc(limit) || DRAFT_LIMITS.listMax, 1), DRAFT_LIMITS.listMax);
  return { ok: true, drafts: read.doc.drafts.filter((d) => d.clientId === clientId).slice(-n).reverse().map((d) => { const { body: _b, ...rest } = view(d); return rest; }) };
}
