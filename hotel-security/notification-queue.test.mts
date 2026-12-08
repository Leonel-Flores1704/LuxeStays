import { copyUrl } from './copy-url.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { queueNotice, deliverNotices } from './notification-queue.mjs';

const require = createRequire(import.meta.url);
const url=copyUrl();
process.env.DATABASE_URL = url.href;
const db = new (require('../pagos-service/node_modules/@prisma/client').PrismaClient)();
const originalFetch = globalThis.fetch;
const keys = [];
globalThis.fetch = async (_url, init) => {
  keys.push(init.headers['Idempotency-Key']);
  return new Response(null, { status: keys.length === 1 ? 503 : 201 });
};
try {
  await db.$transaction(async tx => {
    // A connection-local table keeps all other queued events outside this test.
    await tx.$executeRawUnsafe(readFileSync('hotel-security/notification-queue.sql','utf8').trim().replace('CREATE TABLE','CREATE TEMPORARY TABLE').replace(/;$/,''));
    try {
      const event = { tipo:'PAGO_EXITOSO', reservacionId:17, usuarioId:'4', paraAdmin:false };
      await queueNotice(tx,event);
      await queueNotice(tx,event);
      await deliverNotices(tx);
      const count = async () => Number((await tx.$queryRawUnsafe('SELECT COUNT(*) AS n FROM hotel_notification_queue'))[0].n);
      assert.equal(await count(),1);
      await deliverNotices(tx);
      assert.equal(keys.length,1);
      await tx.$executeRawUnsafe('UPDATE hotel_notification_queue SET nextAttempt=NOW(3)');
      await deliverNotices(tx);
      assert.deepEqual(keys,['PAGO_EXITOSO:17:huesped:4','PAGO_EXITOSO:17:huesped:4']);
      assert.equal(await count(),0);
    } finally {
      await tx.$executeRawUnsafe('DROP TEMPORARY TABLE hotel_notification_queue');
    }
  });
  console.log('PASS aviso duplicado, fallo 503, espera y entrega simulada con la misma clave');
} finally {
  globalThis.fetch = originalFetch;
  await db.$disconnect();
}

