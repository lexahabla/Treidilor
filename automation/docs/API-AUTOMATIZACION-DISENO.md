# Diseño de la API de automatización de Treidilor (Etapa 2.2)

> **Estado 12/11/2026:** implementada en local la parte de LECTURA (`catalog:read`, `me`, administración de clientes, límites, auditoría); desactivada por defecto. Ver `docs/api-automatizacion.md`. Lo demás de este diseño (propuestas, borradores, simulación de importación, estado de programadores) **sigue sin implementar**.

Objetivo: que n8n y los agentes **nunca necesiten `TRADYLOR_API_TOKEN`**, con permisos mínimos, límites, auditoría y aprobaciones.

## 1. Identidad y tokens
- Un **cliente** por integración (`n8n-lectura`, `n8n-investigacion`, `n8n-borradores`, `asistente-admin`).
- Token con formato `tai_<idCliente>_<secreto>`: **se muestra una sola vez**; en el servidor sólo se guarda su huella (SHA-256 con sal) en un fichero propio del volumen (`automation-clients.json`, atómico con `.bak`, fuera de git).
- Caducidad obligatoria (p. ej. 90 días), rotación y **revocación inmediata** desde el panel de administración (sesión admin + CSRF).
- Comparación en tiempo constante. Cabeceras obligatorias: `Authorization: Bearer`, `X-Agent`, `X-Execution-Id` (id de ejecución de n8n) y, en escrituras, `Idempotency-Key`.
- Opcional reforzado: firma HMAC con marca de tiempo (anti-repetición) y lista de redes/IP permitidas (red interna del VPS).

## 2. Alcances (scopes)
| Alcance | Permite |
|---|---|
| `catalog:read` | Feed de lectura **enriquecido** (observaciones verificadas, stock, subcategoría, estado del enlace, fechas) |
| `status:read` | Estado de los programadores internos (precios, alertas, recordatorios) y del servicio |
| `import:simulate` | `dryRun` del importador (nunca guarda) |
| `proposals:create` | Crear propuestas (con evidencias) |
| `research:write` | Guardar informes/notas |
| `drafts:write` | Crear borradores de historias/portada (siempre «borrador») |
| `tasks:read`, `tasks:write` | Registro de tareas del agente |
**No existen** para tokens de automatización: `catalog:write`, `prices:write`, `catalog:delete`, `portada:publish`, `portada:activate`, `versions:delete`, `users`, `credentials`, `ai-keys`. No es una casilla desactivada: **no hay endpoint** que los acepte. Una batería de pruebas recorre todas las rutas de automatización con cada token posible y falla si alguna borra, publica, activa o escribe precios.

## 3. Endpoints previstos (`/api/automation/v1`)
`GET /catalog` · `GET /status` · `POST /import/simulate` · `POST /proposals` · `GET /proposals/{id}` · `POST /research` · `POST /drafts/stories` · `POST /drafts/blocks` · `GET/POST /tasks`. Las **aprobaciones** NO están en esta API: se hacen en el panel (`/upayp1b4/…`, sesión admin + CSRF + confirmación; acciones destructivas con confirmación escrita).

## 4. Cola de propuestas y aprobación
Propuesta = `{id, agente, tipo, payload, vista previa/diff, evidencias (URL, captura, fecha), riesgo, estado, caducidad}`. Estados: `pendiente → aprobada → aplicada | fallida`, `rechazada`, `caducada`. Al aprobar, **Treidilor aplica** la propuesta con sus motores ya validados (simulación previa, reglas de identidad, tombstones, copia previa). Un agente nunca aplica. Los cambios de precio sólo salen de lecturas verificadas existentes; un agente puede proponer una corrección con evidencia, no escribirla.

## 5. Límites
Por token: ritmo por minuto (reutiliza `lib/rateLimit.ts`), cuota diaria (peticiones y registros), tamaño máximo de petición, **una escritura simultánea**, presupuesto en euros para servicios de pago (Apify/ScraperAPI/modelos). Interruptores: `AUTOMATION_ENABLED` (global, sin desplegar) y desactivación por cliente.

## 6. Auditoría
Registro de sólo añadir (`automation-audit.jsonl` en el volumen, con rotación): hora, cliente, alcance, ruta, resumen de parámetros (sin datos sensibles), resultado, id de ejecución de n8n, aprobador (si procede). Visible en el panel y para el Asistente IA.

## 7. Migración desde el token general
1) Desplegar la API con todo apagado. 2) Crear clientes y migrar los flujos. 3) Quitar `delete-all` (y `build-catalog`) del alcance del token general (cambio de comportamiento a coordinar). 4) Desactivar el token general cuando no lo use nadie.

## 8. Pruebas previstas
Matriz de alcances × rutas; token caducado/revocado/mal firmado; límites y cuotas; idempotencia; interruptor global; auditoría completa; propuestas (aprobar/rechazar/caducar/aplicar); no regresión de la web pública y del panel.

## 9. Estado de implementación (19/11/2026, SOLO LOCAL, sin despliegue)
Implementado, cada capacidad con su interruptor independiente (todos apagados por defecto y subordinados a `AUTOMATION_API_ENABLED`):
| Capacidad | Ruta | Alcance | Interruptor |
|---|---|---|---|
| Cola de propuestas (solo PENDIENTES; nada se aplica) | `POST /api/automation/v1/proposals`, `GET …/proposals/{id}` | `proposals:create` (**exclusivo**) | `AUTOMATION_PROPOSALS_ENABLED` |
| Simulación de importación (`dryRun`, sin escritura) | `POST …/import/simulate` | `import:simulate` (**exclusivo**) | `AUTOMATION_IMPORT_SIMULATE_ENABLED` |
| Catálogo v2 (aditivo sobre v1: historial, observaciones, señal) | `GET /api/automation/v2/catalog` | `catalog:read` | `AUTOMATION_READ_V2_ENABLED` |
| Analítica agregada (sin IP ni referentes) | `GET …/analytics?months=` | `analytics:read` | `AUTOMATION_READ_V2_ENABLED` |
| Portada pública activa | `GET …/portada` | `portada:read` | `AUTOMATION_READ_V2_ENABLED` |
Garantías: un token solo sirve para su alcance (matriz probada); `proposals:create` e `import:simulate` no se combinan con otros alcances (credenciales separadas; un almacén con alcances mezclados falla cerrado); `automation-catalog/1` no cambia; sin fuente disponible se devuelve `available:false`; la auditoría no registra tokens ni cargas. Queda pendiente (sin implementar): `status:read`, `research:write`, `drafts:*`, `tasks:*` y la **aprobación/aplicación** de propuestas en el panel. **Aplicación de propuestas (solo simulación):** `POST /api/admin/automation-proposals` con `action:'preview'` y `action:'apply'` (segunda acción tras la aprobación; `AUTOMATION_APPLY_ENABLED`, apagado por defecto): token de previsualización ligado a la versión de los datos, `confirm:true`, ventana de 7 días, permisos por tipo (`precio` y `correccion_catalogo`: administrador principal; `categoria`: administrador), idempotencia, control de duplicados y detención ante cualquier incertidumbre. Los ejecutores son SIMULADOS (no escriben datos comerciales); una aplicación real exigiría contrato, parche inverso y prueba de reversión propios. Verificado en n8n local aislado: alta 201, repetida 200, 403 por alcance, 401 por token, 429 por límite y, con el servidor caído, 3 intentos separados 2 s; **un HTTP 429/5xx no se reintenta** (el nodo usa `neverError`): el resumen marca `detener` y se repite a mano tras `Retry-After`. Plan de la batería conjunta: `automation/bateria-integral.json` (`scripts/automation/bateria-integral.mjs`). Workflow n8n asociado: `automation/workflows-propuestas/propuestas-entregar.local.json` (generador y comprobación propios en `scripts/automation/build-workflow-propuestas.mjs`; el lint de solo lectura no se ha modificado).

## 10. Borradores de agentes (`drafts:write`, D05) — local, apagado por defecto

- Alcance **exclusivo** `drafts:write` (credencial propia; no se combina con ningún otro) e interruptor **independiente** `AUTOMATION_DRAFTS_ENABLED` (apagado; subordinado a `AUTOMATION_API_ENABLED`).
- Rutas: `POST /api/automation/v1/drafts` (crea; `Idempotency-Key` obligatoria), `GET /api/automation/v1/drafts` (lista propia, sin cuerpo) y `GET /api/automation/v1/drafts/{id}`. No existe edición, borrado, publicación ni «aplicar».
- Escribe solo en `automation-drafts.json` (almacén propio, aparte de la cola de propuestas y de los borradores de la portada). `published` es siempre `false`.
- Contenido: texto plano (≤ 20 KiB), sin HTML, enlaces `http(s)` sin usuario/contraseña, etiquetas cortas; se rechazan secretos (422). Límites: 200 por cliente, 1000 en total, ritmo por minuto del cliente. Cada cliente ve solo lo suyo (404 si es ajeno).
- Pruebas: `scripts/tests/automation-borradores.test.mjs`. Publicar borradores seguiría siendo otra capacidad, con su propia decisión humana y autorización.

## 11. Moneda y precios auténticos (19/11/2026) — evolución ADITIVA

- `automation-catalog/1` NO cambia: `currency` sigue siendo «EUR» en todas las fichas (contrato congelado). Ese «EUR» es una **suposición** cuando la ficha no guarda moneda.
- `automation-catalog/2` añade a cada ficha, además de `history`, el bloque `currencyInfo`: `{ value, declared, verified, basis, assumedInV1 }`. `basis`: `fuente` (la lectura de la tienda trajo la moneda), `ficha`, `supuesta`, `legada` (observación antigua sin base) o `sin_lectura`. `verified` solo es `true` con una lectura de la fuente que la confirma.
- Las lecturas nuevas guardan `context.currencyBasis`. Una lectura de moneda **supuesta** no verifica descuentos ni suma a las lecturas verificadas del Agente 05 (mínimo 3). Las observaciones antiguas conservan su comportamiento.
- Ningún alta ni enriquecimiento fabrica ya un precio anterior, un descuento o un precio: `buildRealisticPricing` solo devuelve el precio conocido. La presentación usa únicamente descuentos verificados (`shownDiscount`).
