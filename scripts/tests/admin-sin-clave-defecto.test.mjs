// Sin ADMIN_PASSWORD válida no existe ninguna cuenta de administrador: no hay contraseña por defecto.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupIsolatedData } from './_helpers.mjs';

const DATOS = setupIsolatedData('treidilor-sinclave-');
delete process.env.ADMIN_PASSWORD;
const U = await import('../../src/lib/userStore.ts');

test('sin variable, con el valor de ejemplo o corta: no se crea administrador ni entra la antigua clave', () => {
  for (const valor of [undefined, '', 'corta', 'cambia-esta-contraseña']) {
    fs.rmSync(path.join(DATOS, 'users.json'), { force: true }); U.invalidateUsersCache();
    if (valor === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = valor;
    assert.equal(U.listUsers().length, 0, String(valor));
    for (const clave of ['Upayp1b4', valor ?? 'x']) assert.equal(U.findValidCredentials(process.env.ADMIN_USERNAME, clave), null);
  }
});

test('con una contraseña configurada se crea la cuenta maestra', () => {
  fs.rmSync(path.join(DATOS, 'users.json'), { force: true }); U.invalidateUsersCache();
  process.env.ADMIN_PASSWORD = 'una-clave-larga-de-prueba';
  assert.ok(U.findValidCredentials(process.env.ADMIN_USERNAME, 'una-clave-larga-de-prueba'));
  assert.equal(U.findValidCredentials(process.env.ADMIN_USERNAME, 'Upayp1b4'), null);
});
