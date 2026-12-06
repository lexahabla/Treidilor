// LABORATORIO: crea en un directorio de datos AISLADO (TRADYLOR_DATA_DIR) un cliente de automatización con el alcance exclusivo `comercio:read` y escribe su token en un archivo (modo 600).
// Nunca imprime el token. No toca ningún dato real: aborta si el directorio no parece de laboratorio.
import fs from 'node:fs';
import path from 'node:path';
const dir = process.env.TRADYLOR_DATA_DIR; const salida = process.argv[2];
if (!dir || !/primer-ciclo|lab/i.test(dir) || !salida) { console.error('uso: TRADYLOR_DATA_DIR=<directorio de laboratorio> node crear-cliente-comercio.mjs <archivo-token>'); process.exit(2); }
process.env.AUTOMATION_API_ENABLED = 'true';
const { createClient } = await import('../../src/lib/automationApi.ts');
const r = createClient({ name: 'Laboratorio · Director · comercio:read', scopes: ['comercio:read'], ttlDays: 1 });
if (!r.ok) { console.error('no se pudo crear el cliente:', r.code); process.exit(1); }
fs.mkdirSync(path.dirname(salida), { recursive: true }); fs.writeFileSync(salida, r.token, { mode: 0o600 });
console.log(JSON.stringify({ id: r.client.id, scopes: r.client.scopes, expiresAt: r.client.expiresAt }));
