# Activación del descubrimiento automático

Cada paso requiere autorización propia. **Este documento no autoriza nada.**

## A1. Publicar apagado

Sin variables nuevas y sin archivo de política: no se crea ningún temporizador ni se hace ninguna búsqueda.

1. Commit en `entrega/descubrimiento` con los archivos listados en el plan de publicación y push de avance rápido a `origin/main` (autorización de un solo uso del árbol).
2. `/api/health`: `ok` y `sourceHash` igual al previsto.
3. Portada, catálogo, categorías, sitemap y fichas: 200, mismo número de fichas, menú igual que antes.
4. `GET /api/admin/abastecimiento/descubrimiento` sin sesión: 401.
5. Con sesión: Abastecimiento muestra «Descubrimiento» como **DETENIDA**.

## A2. Activar sólo el descubrimiento

Dentro del contenedor de la web, siempre como `-u 1000:1000`. `C` es el nombre del contenedor.

### 1. Comprobar el punto de partida y copiar

```sh
docker exec -u 1000:1000 $C sh -c 'ls /app/data/abastecimiento-politica.json 2>/dev/null; echo "autoimport=${CATALOG_AUTOIMPORT_ENABLED:-no definida} discovery=${CATALOG_DISCOVERY_ENABLED:-no definida}"'
docker exec -u 1000:1000 $C sh -c 'd=/app/data/copias-a2-$(date -u +%Y%m%dT%H%M%SZ); mkdir -p $d; cp /app/data/products.json /app/data/categories.json /app/data/affiliate-catalog.json $d/; echo $d'
```

Parar si ya existe el archivo de política o si alguna variable está definida.

### 2. Corregir la cubierta térmica (simular y después aplicar)

```sh
R='node --experimental-transform-types --import ./scripts/register-ts.mjs scripts/ficha-reasignar-categoria.mjs --datos /app/data --producto electrica-termica-para-coche-de-12v-de-f-f9f940 --titulo coche --desde hogar --raiz motor-movilidad'
docker exec -u 1000:1000 -w /app $C sh -c "$R"
docker exec -u 1000:1000 -w /app $C sh -c "$R --aplicar"
```

Efecto visible: la ficha pasa a «Motor y movilidad»; «Electrodomésticos» deja de aparecer en `/categorias` y aparece «Motor y movilidad» con 1 producto. La URL de la ficha no cambia. Reversión: el mismo guion con `--revertir <ruta que imprime>`.

### 3. Instalar la política (sin sobrescribir)

El archivo viaja dentro de la imagen (la carpeta `docs` se incluye):

```sh
docker exec -u 1000:1000 -w /app $C sh -c 'set -C; cat docs/descubrimiento/abastecimiento-politica.a2.json > /app/data/abastecimiento-politica.json'
docker exec -u 1000:1000 -w /app $C sh -c 'cmp docs/descubrimiento/abastecimiento-politica.a2.json /app/data/abastecimiento-politica.json && echo IGUAL'
```

### 4. Encender

En EasyPanel añadir `CATALOG_DISCOVERY_ENABLED=true` y desplegar. **No definir `CATALOG_AUTOIMPORT_ENABLED`.**
La primera ronda empieza unos 5 minutos después del arranque si ya son las 03:00 UTC o más tarde.

### 5. Comprobar la primera ronda

| Comprobación | Esperado |
|---|---|
| Registro del contenedor | Una línea `[Descubrimiento] Ronda desc-AAAAMMDD: 30 búsqueda(s)…` |
| Panel, «Peticiones hoy» | Como máximo 100; sólo `aliexpress` |
| `products.json` | Mismo número de fichas |
| Categorías | Las 7 raíces; subcategorías sólo con 3 candidatos de 2 vendedores; menú sin categorías vacías |
| Autopublicación efectiva | Desactivada |
| Redes en pausa | Ninguna |

### Detener o deshacer

| Acción | Cómo |
|---|---|
| Detener | Quitar `CATALOG_DISCOVERY_ENABLED` y desplegar, o poner `descubrimiento.activo: false` en la política |
| Categorías creadas | Quedan ocultas mientras no tengan fichas |
| Caché de afiliados | `affiliate-catalog.json.bak` y la copia del paso 1 |
| Corrección de la ficha | `--revertir` |

## Límites que conviene conocer

- El tope de 100 peticiones cubre el descubrimiento. La sincronización manual del panel no cuenta en él.
- La retención está en 90 días para no retirar en las primeras rondas los productos de eBay y Awin que la caché ya tiene y que el descubrimiento no renueva.
- A3 (importar un grupo) y A4 (importación y autopublicación) no se tratan aquí.
