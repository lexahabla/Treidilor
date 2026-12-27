/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · TRIAJE DE CANDIDATOS (CATALOGO-UNIFICADO-03)
 * ==============================================================================
 * Dice de cada candidato qué está DEMOSTRADO, qué falta y quién puede resolverlo, y lo coloca en una de cuatro clases:
 *   A verificado               todo lo obligatorio está demostrado (equivale a «admisible» + puerta de publicación superada);
 *   B revision_humana          hay algo ambiguo, incompleto o contradictorio que sólo decide una persona;
 *   C rechazado                incumplimiento demostrado, repetido o no comercializable;
 *   D pendiente_actualizacion  dato caducado o falta una comprobación externa (existencias, variante, descripción).
 * NO añade reglas de calidad: traduce `veredictoDe` y `motivosPublicacion`, que siguen decidiendo qué se importa. Lo único propio es avisar
 * de que un candidato parece una ficha ya publicada. Un dato desconocido se dice como desconocido, nunca se supone. PURO: no lee ni escribe.
 * ==============================================================================
 */
import { modelosDeTitulo, motivosPublicacion, normalizarTitulo } from './politica';
import { veredictoDe } from './veredicto';
import { comprobacionVigente, type Hecho } from './comprobacion';
import type { Candidato, Politica } from './tipos';

export type Clase = 'verificado' | 'revision_humana' | 'rechazado' | 'pendiente_actualizacion';
export const LETRA: Record<Clase, 'A' | 'B' | 'C' | 'D'> = { verificado: 'A', revision_humana: 'B', rechazado: 'C', pendiente_actualizacion: 'D' };
export const ETIQUETA_CLASE: Record<Clase, string> = {
  verificado: 'Verificado', revision_humana: 'Revisión humana', rechazado: 'Rechazado', pendiente_actualizacion: 'Pendiente de comprobar',
};

/** `probado` = hay evidencia; `sin_dato` = nadie lo ha dicho; `dudoso` = hay señal en contra o ambigua; `incumple` = demostrado que no vale. */
export type EstadoRequisito = 'probado' | 'sin_dato' | 'dudoso' | 'caducado' | 'incumple';
/** Quién puede resolver lo que falta: el sistema con las fuentes que ya usa, o una persona que abra el anuncio. */
export type Resuelve = 'automatico' | 'persona';
export interface Requisito { id: string; nombre: string; estado: EstadoRequisito; obligatorio: boolean; evidencia: string; resuelve: Resuelve | null;
  /** quién lo dice (API, persona o reglas propias) y cuándo */
  procedencia: string; en: string | null }

export interface Triaje {
  /** null = ya es una ficha del catálogo: no se clasifica. */
  clase: Clase | null;
  motivos: string[];
  requisitos: Requisito[];
  posibleDuplicado: string | null;
}

/** Falta una comprobación externa: no hay nada ambiguo que decidir. */
const COMPROBACION_EXTERNA = /^(envio_al_mercado_no_verificado|disponibilidad_en_mercado_no_verificada|fuente_sin_fecha_de_sincronizacion|fuente_no_verificable|atribucion_afiliada_no_verificada)/;
/** Requisitos que aporta la persona que verifica. */
const DE_PERSONA = new Set(['variante', 'disponibilidad', 'descripcion', 'condicion']);
const esManual = (c: Pick<Candidato, 'verificacion'>) => String(c.verificacion?.fuente ?? '').startsWith('revision_manual:');

export function requisitosDe(c: Candidato, politica: Politica, ahora = new Date(), posibleDuplicado: string | null = null): Requisito[] {
  const motivos = [...c.motivos, ...veredictoDe(c, politica, ahora).motivos];
  const hay = (re: RegExp) => motivos.find((m) => re.test(m));
  const pub = new Set(motivosPublicacion(politica, c, ahora));
  const v = c.verificacion ?? null;
  const vigente = Boolean(v) && !pub.has('verificacion_caducada_o_sin_fuente');
  const fecha = String(c.origen?.sincronizadoEn ?? '').slice(0, 10);
  const k = comprobacionVigente(c, ahora);
  const api = `API de ${c.red}`; const cuando = c.origen?.sincronizadoEn ?? null;
  const propias = new Set(['categoria', 'descripcion', 'duplicado', 'retirado']); const deLaApi = new Set<string>();
  const out: Requisito[] = [];
  const add = (id: string, nombre: string, obligatorio: boolean, estado: EstadoRequisito, evidencia: string, resuelve: Resuelve) =>
    out.push({ id, nombre, estado, obligatorio, evidencia, resuelve: estado === 'probado' || estado === 'incumple' ? null : resuelve,
      ...(k && deLaApi.has(id) ? { procedencia: k.procedencia, en: k.en } : DE_PERSONA.has(id) && vigente ? { procedencia: v!.fuente, en: v!.verificadoEn } : propias.has(id) ? { procedencia: 'reglas de TREIDILOR', en: ahora.toISOString() } : { procedencia: api, en: cuando }) });
  /** Lo que ha dicho expresamente una API sobre este anuncio. Sólo cuenta si nadie lo ha verificado a mano. */
  const deApi = (id: string, h: Hecho | undefined): [EstadoRequisito, string] | null => (vigente || !h || h.estado === 'sin_respuesta' ? null
    : (deLaApi.add(id), [h.estado === 'probado' ? 'probado' : h.estado === 'en_contra' ? 'incumple' : 'dudoso', [h.valor, h.motivo].filter(Boolean).join(' · ')]));
  /** Requisito que sólo aporta la verificación comercial del anuncio. */
  const deVerificacion = (falta: string, valor: string): [EstadoRequisito, string] =>
    !v ? ['sin_dato', 'La fuente no lo informa'] : !vigente ? ['caducado', `Comprobado el ${v.verificadoEn.slice(0, 10)}`] : pub.has(falta) ? ['dudoso', falta] : ['probado', valor];
  const mal = (re: RegExp): [EstadoRequisito, string] | null => { const m = hay(re); return m ? ['incumple', m] : null; };
  const duda = (re: RegExp): [EstadoRequisito, string] | null => { const m = hay(re); return m ? ['dudoso', m] : null; };

  add('identidad', 'Anuncio identificado y coherente con su enlace', true, ...(mal(/^(sin_identificador|identificador_|sin_red|titulo_no_valido|producto_demo)/) ?? ['probado', c.clave] as [EstadoRequisito, string]), 'automatico');
  add('marca', 'Marca', false, ...(c.atributos?.marca ? ['probado', c.atributos.marca] : duda(/^revision_(marca_premium|afirma_original)/) ?? ['sin_dato', 'La fuente no la informa']) as [EstadoRequisito, string], 'persona');
  const modelos = modelosDeTitulo(c.titulo);
  add('modelo', 'Modelo', false, 'sin_dato', modelos.length ? `El título menciona: ${modelos.slice(0, 3).join(', ')}` : 'La fuente no lo informa', 'persona');
  add('gtin', 'Código GTIN/EAN', false, ...(c.gtin ? ['probado', c.gtin] : duda(/gtin/i) ?? ['sin_dato', 'La fuente no lo informa']) as [EstadoRequisito, string], 'persona');
  add('variante', 'Variante concreta', true, ...(duda(/^(revision_variantes_ambiguas|anuncio_con_variantes)/) ?? deApi('variante', k?.variante) ?? deVerificacion('variante_no_identificada', v?.varianteNombre ?? '')), 'persona');
  add('condicion', 'Artículo nuevo', false, ...(mal(/^segunda_mano/) ?? duda(/^condicion_no_verificable/) ?? (c.atributos?.condicion ? ['probado', c.atributos.condicion] : deApi('condicion', k?.condicion) ? deApi('condicion', k?.condicion) : v?.condicion && vigente ? ['probado', v.condicion] : ['sin_dato', 'La fuente no lo informa'])) as [EstadoRequisito, string], 'persona');
  add('vendedor', 'Vendedor identificado', false, ...(mal(/^anunciante_excluido/) ?? (c.comercio && c.comercio.toLowerCase() !== c.red ? ['probado', c.comercio] : ['sin_dato', 'Sólo consta la plataforma'])) as [EstadoRequisito, string], 'automatico');
  add('enlace', 'Enlace de afiliado reconocido', true, ...(mal(/^(sin_enlace|enlace_(?!sin_seguimiento))/) ?? duda(/^(enlace_sin_seguimiento|atribucion_)/) ?? ['probado', c.red]) as [EstadoRequisito, string], 'automatico');
  add('precio', 'Precio', true, ...(mal(/^precio_(no_valido|bajo_minimo)/) ?? duda(/^precio_no_fiable/) ?? (hay(/^sincronizacion_antigua/) ? ['caducado', `Leído el ${fecha}`] : v && vigente && pub.has('precio_no_corresponde_a_la_variante') ? ['dudoso', 'Ha cambiado desde la verificación'] : ['probado', `${c.precio} ${c.moneda} · API ${fecha}`])) as [EstadoRequisito, string], 'automatico');
  add('moneda', 'Moneda del mercado', true, ...(mal(/^sin_moneda/) ?? duda(/^(moneda_|precio_minimo_no_comparable)/) ?? ['probado', String(c.moneda)]) as [EstadoRequisito, string], 'automatico');
  add('disponibilidad', 'Existencias', true, ...(mal(/^sin_stock/) ?? (v && vigente && v.disponibilidad === 'out_of_stock' ? ['incumple', `Agotado el ${v.verificadoEn.slice(0, 10)}`] : deApi('disponibilidad', k?.existencias) ?? deVerificacion('disponibilidad_no_confirmada', 'Con existencias'))) as [EstadoRequisito, string], 'persona');
  add('envio', 'Se envía a su mercado', true, ...(k?.envio.estado === 'probado' ? (deLaApi.add('envio'), ['probado', k.envio.valor]) : c.envioAMercado === true ? ['probado', String(c.mercado)] : ['sin_dato', hay(/^envio_/) ?? 'La fuente no lo informa']) as [EstadoRequisito, string], 'automatico');
  const conf = c.clasificacion?.confianza ?? 'sin_clasificar';
  add('categoria', 'Subcategoría', true, ...(mal(/^fuera_de_taxonomia/) ?? (conf === 'segura' ? ['probado', String(c.clasificacion?.subcategoriaId ?? c.clasificacion?.categoriaId)] : conf === 'probable' && vigente && esManual(c) ? ['probado', 'Confirmada al verificar'] : ['dudoso', `${conf}: ${String(c.clasificacion?.motivo ?? '').slice(0, 120)}`])) as [EstadoRequisito, string], 'persona');
  add('descripcion', 'Descripción propia en español', true, ...(v && pub.has('descripcion_no_esta_en_espanol') ? ['dudoso', 'No está en español'] as [EstadoRequisito, string] : !v ? ['sin_dato', 'La escribe una persona al verificar'] as [EstadoRequisito, string] : deVerificacion('informacion_comercial_insuficiente', `${String(v?.descripcion ?? '').length} caracteres`)), 'persona');
  add('duplicado', 'No repite una ficha', true, ...(mal(/^duplicado_en_cache/) ?? (posibleDuplicado && !(vigente && v?.descartaDuplicado) ? ['dudoso', `Se parece a ${posibleDuplicado}`] : ['probado', 'Sin coincidencias'])) as [EstadoRequisito, string], 'persona');
  add('retirado', 'No fue retirado ni rechazado', true, ...(mal(/^(eliminado|rechazado)_por_el_administrador/) ?? ['probado', 'Sin retiradas']) as [EstadoRequisito, string], 'persona');
  add('antiguedad', 'Información reciente', true, ...(hay(/^(sincronizacion_antigua|fuente_)/) ? ['caducado', `Leído el ${fecha || 'sin fecha'}`] : ['probado', `Leído el ${fecha}`]) as [EstadoRequisito, string], 'automatico');
  return out;
}

export function triar(c: Candidato, politica: Politica, ahora = new Date(), posibleDuplicado: string | null = null): Triaje {
  const requisitos = requisitosDe(c, politica, ahora, posibleDuplicado);
  const r = (clase: Clase | null, motivos: string[]): Triaje => ({ clase, motivos, requisitos, posibleDuplicado });
  const { veredicto, motivos } = veredictoDe(c, politica, ahora);
  if (veredicto === 'publicado') return r(null, ['ya_publicado']);
  if (veredicto === 'rechazado') return r('rechazado', motivos);
  if (veredicto === 'caducado') return r('pendiente_actualizacion', motivos);
  if (veredicto === 'revision') return r(motivos.length && motivos.every((m) => COMPROBACION_EXTERNA.test(m)) ? 'pendiente_actualizacion' : 'revision_humana', motivos);
  // Admisible: lo que falte lo dice la puerta de publicación.
  const estado = (id: string) => requisitos.find((x) => x.id === id)!.estado;
  if (estado('disponibilidad') === 'incumple') return r('rechazado', ['agotado_comprobado']);
  if (estado('condicion') === 'incumple') return r('rechazado', ['condicion_no_nueva']);
  const dudas = [...(estado('duplicado') === 'dudoso' ? ['posible_duplicado_de_una_ficha'] : []), ...(estado('categoria') === 'dudoso' ? ['clasificacion_probable'] : [])];
  if (dudas.length) return r('revision_humana', dudas);
  const faltan = motivosPublicacion(politica, c, ahora);
  return faltan.length ? r('pendiente_actualizacion', faltan) : r('verificado', []);
}

/* ───────────────────────── nivel de comprobación ───────────────────────── */

export type Nivel = 'publicado' | 'verificado_por_persona' | 'automatica_completa' | 'automatica_parcial' | 'pendiente_humana' | 'informacion_insuficiente' | 'caducada' | 'incompatible' | 'duplicado' | 'rechazado';
export const ETIQUETA_NIVEL: Record<Nivel, string> = {
  publicado: 'Ya es una ficha', verificado_por_persona: 'Verificado por una persona', automatica_completa: 'Datos comprobados: falta tu descripción y confirmar', automatica_parcial: 'Comprobado en parte por la API',
  pendiente_humana: 'Pendiente de una persona', informacion_insuficiente: 'Faltan datos de la fuente', caducada: 'Datos caducados', incompatible: 'No encaja en la tienda', duplicado: 'Repetido', rechazado: 'Rechazado',
};
/** Hechos del anuncio que la búsqueda no trae y que una API o una persona tienen que demostrar. */
const HECHOS = ['variante', 'disponibilidad', 'condicion'] as const;

/** Resume un triaje en un solo nivel. «Automática completa» NO es publicable: faltan siempre la descripción propia y la confirmación de una persona. */
export function nivelDe(t: Triaje): { nivel: Nivel; motivo: string } {
  const r = (nivel: Nivel, motivo: string) => ({ nivel, motivo });
  const req = (id: string) => t.requisitos.find((x) => x.id === id)!;
  const primero = t.motivos[0] ?? '';
  if (t.clase === null) return r('publicado', primero);
  if (t.motivos.some((m) => m.startsWith('duplicado_en_cache')) || req('duplicado').estado === 'dudoso') return r('duplicado', req('duplicado').evidencia);
  if (t.clase === 'rechazado') return /^(fuera_de_taxonomia|segunda_mano|condicion_no_nueva|mercado_|moneda_)/.test(primero) ? r('incompatible', primero) : r('rechazado', primero);
  if (t.clase === 'verificado') return r('verificado_por_persona', '');
  const caduco = t.requisitos.find((x) => x.estado === 'caducado');
  if (caduco) return r('caducada', `${caduco.nombre}: ${caduco.evidencia}`);
  const ajenos = t.requisitos.filter((x) => x.obligatorio && x.estado !== 'probado' && x.id !== 'descripcion' && !(HECHOS as readonly string[]).includes(x.id));
  const deFuente = ajenos.find((x) => x.resuelve === 'automatico');
  if (deFuente) return r('informacion_insuficiente', `${deFuente.nombre}: ${deFuente.evidencia}`);
  const probados = HECHOS.filter((id) => req(id).estado === 'probado');
  // Lo dudoso que sólo decide una persona (p. ej. la subcategoría) también falta: impide llamarlo completo.
  const faltan = [...ajenos.map((x) => x.nombre), ...HECHOS.filter((id) => req(id).estado !== 'probado').map((id) => req(id).nombre)].map((x) => x.toLowerCase());
  if (!faltan.length) return r('automatica_completa', 'Variante, existencias y estado los ha dado la API');
  return probados.length ? r('automatica_parcial', `Falta: ${faltan.join(', ')}`) : r('pendiente_humana', `Falta: ${faltan.join(', ')}`);
}

const LO_RESUELVE_LA_VERIFICACION = new Set(['sin_verificacion_comercial', 'verificacion_caducada_o_sin_fuente', 'precio_no_corresponde_a_la_variante', 'clasificacion_probable']);
/** ¿Bastaría con que una persona abriera el anuncio y lo verificara? (o ya está verificado). Los posibles duplicados no: antes hay que decidir. */
export const soloFaltaVerificar = (t: Triaje): boolean => t.clase === 'verificado' || (t.clase !== null && t.clase !== 'rechazado' && t.motivos.length > 0 && t.motivos.every((m) => LO_RESUELVE_LA_VERIFICACION.has(m)));

/* ───────────────────────── mismo producto ───────────────────────── */

export interface Comparable { id: string; titulo: string; imagen?: string | null; gtin?: string | null; /** Sólo se comparan títulos dentro del mismo ámbito (subcategoría). */ ambito?: string | null }

const palabras = (t: string) => new Set(normalizarTitulo(t).split(' ').filter((x) => x.length >= 3));
/** Mismo criterio que `titulosCasiIdenticos` (Jaccard ≥ 0,8), con las palabras ya calculadas. */
const casiIdenticos = (a: Set<string>, b: Set<string>): boolean => {
  if (!a.size || !b.size || Math.min(a.size, b.size) / Math.max(a.size, b.size) < 0.8) return false;
  let comunes = 0;
  for (const t of a) if (b.has(t)) comunes += 1;
  return comunes / (a.size + b.size - comunes) >= 0.8;
};
/** Ruta de la foto principal sin tamaño: la misma foto en dos anuncios apunta al mismo artículo. En eBay el último tramo (`s-l500.jpg`) es sólo el tamaño. */
const foto = (u?: string | null): string => { try { return new URL(String(u)).pathname.replace(/_\d+x\d+[^/]*$/, '').replace(/\/s-l\d+\.\w+$/, '').replace(/\.(jpe?g|png|webp|avif)$/i, ''); } catch { return ''; } };

/** Agrupa los que parecen el MISMO producto (mismo GTIN, misma foto o título casi idéntico): id → id del grupo. No afirma identidad. */
export function agruparMismoProducto(items: Comparable[]): Map<string, string> {
  const padre = new Map(items.map((x) => [x.id, x.id]));
  const raiz = (id: string): string => { let r = id; while (padre.get(r) !== r) r = padre.get(r)!; padre.set(id, r); return r; };
  const unir = (a: string, b: string) => { const [x, y] = [raiz(a), raiz(b)].sort(); if (x !== y) padre.set(y, x); };
  const vistos = new Map<string, string>();
  const porAmbito = new Map<string, Array<{ id: string; p: Set<string> }>>();
  for (const x of items) {
    for (const k of [x.gtin ? `g:${x.gtin}` : '', foto(x.imagen) ? `f:${foto(x.imagen)}` : ''].filter(Boolean)) { const y = vistos.get(k); if (y) unir(x.id, y); else vistos.set(k, x.id); }
    const a = x.ambito ?? ''; const p = palabras(x.titulo); const lista = porAmbito.get(a) ?? [];
    for (const y of lista) if (casiIdenticos(p, y.p)) unir(x.id, y.id);
    lista.push({ id: x.id, p }); porAmbito.set(a, lista);
  }
  return new Map(items.map((x) => [x.id, raiz(x.id)]));
}

/** Ficha ya publicada a la que se parece cada candidato (mismo GTIN, foto o título casi idéntico). Es un aviso para una persona, no un rechazo. */
export function posiblesDuplicados(candidatos: Candidato[], fichas: Array<Record<string, any>>): Map<string, string> {
  const F = fichas.filter((p) => !p.retirado).map((p) => ({ id: String(p.id), p: palabras(String(p.title ?? '')), foto: foto(p.image), gtin: String(p.gtin ?? p.ean ?? '') }));
  const out = new Map<string, string>();
  for (const c of candidatos) {
    if (c.estado === 'publicado' || c.estado === 'descartado') continue;
    const p = palabras(c.titulo); const f = foto(c.imagen);
    const m = F.find((x) => (f && x.foto === f) || (c.gtin && x.gtin === c.gtin) || casiIdenticos(p, x.p));
    if (m) out.set(c.clave, m.id);
  }
  return out;
}
