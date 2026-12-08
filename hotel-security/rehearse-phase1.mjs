
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const url = new URL(process.env.SOA_REHEARSAL_DATABASE_URL ??
  read('../reservaciones-service/.env').match(/^\s*DATABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '');
const source = decodeURIComponent(url.pathname.slice(1));
if (source !== 'soa' || !['localhost', '127.0.0.1'].includes(url.hostname)) {
  throw new Error('El ensayo está limitado al esquema local soa.');
}
const target = 'soa_phase1_rehearsal_' + Date.now();
const mysql = process.env.SOA_MYSQL_CLIENT ?? 'C:/xampp/mysql/bin/mysql.exe';
const options = ['--no-defaults', '--protocol=TCP', '--connect-timeout=3', '--host=' + url.hostname,
  '--port=' + (url.port || 3306), '--user=' + decodeURIComponent(url.username),
  '--batch', '--raw', '--skip-column-names'];

function query(database, text) {
  const result = spawnSync(mysql, [...options, ...(database ? ['--database=' + database] : [])], {
    input: text, encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024,
    env: { ...process.env, MYSQL_PWD: decodeURIComponent(url.password) }
  });
  if (result.status !== 0) {
    const error = result.stderr?.match(/ERROR (\d+) \(([A-Z0-9]+)\)/)?.[0];
    throw new Error('Falló una consulta del ensayo: ' + (error ?? result.error?.code ?? result.status));
  }
  return result.stdout.trim();
}
function isolated(text) {
  if (!/^soa_phase1_rehearsal_\d+$/.test(target) || target === source) throw new Error('Destino inválido.');
  return query(target, text);
}

const fingerprint = "SELECT COUNT(*) FROM reservaciones WHERE tenantId IS NULL; " +
  "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='configuracion_emisor' AND COLUMN_NAME='tenantId';";
const before = query(source, fingerprint);
const tables = ['tenants', 'usuarios', 'habitaciones', 'reservaciones', 'conekta_payments', 'configuracion_emisor', 'facturas', 'temporadas','cupones'];
const ddl = tables.map((table) => {
  const row = query(source, 'SHOW CREATE TABLE ' + table);
  const statement = row.slice(row.indexOf('\t') + 1);
  if (!statement.startsWith('CREATE TABLE ' + String.fromCharCode(96) + table + String.fromCharCode(96))) {
    throw new Error('DDL inesperado para ' + table);
  }
  return statement + ';\n';
}).join('');
query(null, 'CREATE DATABASE ' + target + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;');
console.log('Copia aislada: ' + target);
isolated(ddl);
isolated(read('./phase1-fixtures.sql'));
isolated(read('../reservaciones-service/prisma/migrations/20261207_phase1_hotel_access/migration.sql'));
isolated([
  'INSERT INTO configuracion_emisor(tenantId,rfc,nombreRazonSocial,regimenFiscal,codigoPostal,fechaActualizacion) VALUES',
  "(1,'TEST010101A01','Emisor de prueba A','601','00000',NOW()),",
  "(2,'TEST010101B02','Emisor de prueba B','601','00000',NOW());"
].join('\n'));
assert.equal(isolated('SELECT COUNT(*) FROM facturas WHERE id=33;'), '1');
assert.equal(isolated('SELECT COUNT(*) FROM configuracion_emisor WHERE id=1 AND tenantId IS NULL;'), '1');
assert.equal(isolated([
  'START TRANSACTION;',
  'UPDATE reservaciones SET tenantId=1 WHERE id=301 AND habitacionId=11 AND tenantId IS NULL;',
  'SELECT COUNT(*) FROM facturas f JOIN reservaciones r ON r.id=f.reservacionId WHERE f.id=33 AND r.tenantId=1;',
  'SELECT COUNT(*) FROM reservaciones WHERE id=302 AND tenantId IS NULL;',
  'ROLLBACK;'
].join('\n')).replace(/\r/g, ''), '1\n1');
assert.equal(query(source, fingerprint), before);

isolated(read('./review-and-payments.sql'));
isolated(read('./reconcile.sql'));
isolated(read('./payment-review.sql'));
isolated(read('./reservation-quote.sql'));
isolated(read('./invoice-issue.sql'));
isolated(read('./notification-queue.sql'));
isolated(read('./rate-tenants.sql'));
isolated(read('./late-payment-review.sql'));
isolated(read('./historical-fixtures.sql'));
url.pathname = '/' + target;
const test = spawnSync(process.execPath, [fileURLToPath(new URL('../pagos-service/node_modules/tsx/dist/cli.mjs',import.meta.url)), '--test', 'hotel-security/phase1.test.mts'], {
  cwd: root, env: { ...process.env, SOA_TEST_DATABASE_URL: url.href }, stdio: 'inherit', timeout: 60000
});
assert.equal(query(source, fingerprint), before);
process.exitCode = test.status ?? 1;

