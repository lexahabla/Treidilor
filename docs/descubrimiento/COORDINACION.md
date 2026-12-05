# Desarrollo y ciclos automáticos

No hay ventanas horarias. Se desarrolla, se prueba y se hace commit en cualquier momento. Sólo se espera para **desplegar** si en ese instante hay un ciclo en marcha.

```bash
node scripts/esperar-ciclo.mjs && git push origin <sha>:refs/heads/main
```

## Cómo se sabe que hay un ciclo
Cada ciclo (descubrimiento, circuito, motor comercial) escribe `abastecimiento-actividad/<id>.json` en la carpeta de datos y renueva su latido cada 15 s. `/api/health` publica `automatizacion: { activa, trabajos, desde }`.

## Si un despliegue o reinicio lo corta
El servicio despliega en modo `start-first` y da 10 s de gracia: el contenedor antiguo puede morir a mitad.

- El latido se para; a los 3 minutos el trabajo se da por cortado y su cerrojo queda libre.
- El programador vuelve a mirar a los 5 minutos del arranque y luego cada 30.
- Descubrimiento: la ronda continúa desde la última búsqueda confirmada.
- Motor comercial: el ciclo queda marcado `ciclo:interrumpido` y se repite (hasta 3 intentos al día). Una ficha que llegó al catálogo antes del corte se reconoce como publicada: no se reimporta, queda vigilada y cuenta para el límite del día.
- Lotes: el importador sólo crea fichas nuevas (identidad por origen), así que repetir no duplica.

## Límite conocido
Un ciclo que empiece entre la comprobación y el relevo del contenedor (menos de un minuto) puede cortarse. Lo cubre la recuperación.
