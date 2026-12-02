# TREIDILOR — GATES ABAS2 (cierre comercial, desarrollo local)

**Modo:** desarrollo local solo. **Sin commits, sin pushes, sin despliegue, sin escrituras en producción.**
**Worktree:** `.worktrees/abast2-integracion` — rama `entrega/abast2-integracion`, HEAD `b04c0d9` (publicado).
**Fecha:** 02/12/2026.

Cada gate tiene un `CHECK:` (comando ejecutable) y un `EXPECT:` (resultado esperado). Un gate se da por cumplido solo cuando el proceso sale con código 0 y el EXPECT se cumple.

---

## GATE A-1 — Taxonomía de 7 raíces aprobadas coincide con el código

CHECK: `node --experimental-transform-types --import ./scripts/register-ts.mjs -e "import { RAICES_APROBADAS } from './src/lib/taxonomia/arbol.ts'; console.log(RAICES_APROBADAS.map(n=>n.id).join(','))"`
EXPECT: imprime exactamente `electronica-tecnologia,electrodomesticos,hogar-cocina,jardin-bricolaje-herramientas,deportes-outdoor,motor-movilidad,belleza-salud-cuidado-personal` (7 ids, sin más ni menos)

---

## GATE A-2 — Página `/categorias` usa `getCategories()` y muestra raíces de categories.json

CHECK: `grep -n "getCategories\|roots\|parentId" src/pages/categorias.astro | head -20`
EXPECT: contiene `const categories = getCategories();`, `const roots = categories.filter((c) => !c.parentId);`, y renderiza `<a href="/?category=...` por cada raíz

---

## GATE A-3 — Redirecciones 301 requieren archivo activo y categoría origen vacía

CHECK: `node --experimental-transform-types --import ./scripts/register-ts.mjs -e "import { destinoRedireccion, cargarRedirecciones } from './src/lib/taxonomia/redirecciones.ts'; const m = cargarRedirecciones(); console.log('entradas activas:', m.size);" 2>&1 | tail -1`
EXPECT: imprime `entradas activas: 0` (sin archivo de redirecciones en el entorno local, comportamiento seguro por defecto)

---

## GATE B-1 — Análisis de duplicados es solo lectura (no escribe)

CHECK: `grep -n "writeFileSync\|writeProductsToFile\|exportar\|guardar\|aplica\b" src/lib/abastecimiento/duplicados.ts | head -20; echo "salida=$?"`
EXPECT: no contiene llamadas de escritura; solo `simularCorreccion` devuelve una copia con parche inverso

---

## GATE C-1 — `candidatos-revalidar.mjs` es solo lectura sobre copia temporal

CHECK: `grep -n "writeFileSync\|fs.copyFileSync\|fs.rmSync\|TRADYLOR_DATA_DIR = tmp" scripts/candidatos-revalidar.mjs | head -10`
EXPECT: copia a carpeta temporal (`fs.mkdtempSync`, `fs.copyFileSync`), borra la temporal al final (`fs.rmSync`), no toca `products.json` real

---

## GATE D-1 — Autopublicación OFF por defecto en política

CHECK: `node --experimental-transform-types --import ./scripts/register-ts.mjs -e "import { politicaPorDefecto } from './src/lib/abastecimiento/politica.ts'; const p = politicaPorDefecto(); console.log('autoimportacion:', p.autoimportacion, 'autopublicacion:', p.autopublicacion, 'escalonMaximo:', p.escalonMaximo);"`
EXPECT: imprime `autoimportacion: false autopublicacion: false escalonMaximo: 1`

---

## GATE D-2 — eBay sin campaña válida bloquea atribución

CHECK: `node --experimental-transform-types --import ./scripts/register-ts.mjs -e "import { campanaEbayConfigurada } from './src/lib/abastecimiento/politica.ts'; console.log('campaña:', JSON.stringify(campanaEbayConfigurada()));"`
EXPECT: imprime `campaña: ""` (vacía, sin `EBAY_CAMPAIGN_ID` en el entorno local)

---

## GATE E — Ningún cambio en Director/Ollama/iaMotor ni en main local

CHECK: `git diff main HEAD -- src/lib/directorIaConversacion.ts src/lib/iaMotor.ts automation/ src/pages/api/admin/director-ia/ 2>&1 | head -5; echo "---"; git merge-base --is-ancestor dab6f7b HEAD && echo "dab6f7b es ancestro de HEAD" || echo "NO es ancestro"`
EXPECT: diff vacío (sin cambios en Director/iaMotor) y `dab6f7b es ancestro de HEAD`

---

**Criterio de finalización:** todos los gates A-1, A-2, A-3, B-1, C-1, D-1, D-2, E deben tener CHECK con salida 0 y EXPECT cumplido. Cualquier gate que no pueda ejecutarse por falta de acceso se documenta como bloqueo sin darlo por cumplido.
