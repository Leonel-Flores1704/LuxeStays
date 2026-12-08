
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';

const require = createRequire(import.meta.url);
const jwt = require('../pagos-service/node_modules/jsonwebtoken') as typeof import('jsonwebtoken');
const database = new URL(process.env.SOA_TEST_DATABASE_URL ?? 'mysql://invalid/');
if (!/^\/soa_phase1_rehearsal_\d+$/.test(database.pathname)) {
  throw new Error('Las pruebas requieren la copia preparada de fase 1.');
}
process.env.DATABASE_URL = database.href;
process.env.JWT_SECRET = 'fixture-session-hmac-key-2026-test-only';
process.env.PAYMENTS_SERVICE_SECRET = 'fixture-payment-hmac-key-2026-test-only';
process.env.SOA_OPERATOR_USER_IDS = '9';
process.env.CONEKTA_API_BASE = 'https://conekta.invalid';
process.env.CONEKTA_SECRET_KEY = 'fixture';
process.env.PROFACT_API_URL = 'https://profact.invalid';
process.env.TIMBRA_CFDI_TOKEN = 'fixture';
process.env.TARIFAS_GRAPHQL_URL = 'https://rates.invalid/';
const keyDirectory = mkdtempSync(join(tmpdir(), 'soa-webhook-test-'));
const publicKeyPath = join(keyDirectory, 'public.pem');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
writeFileSync(publicKeyPath, publicKey.export({ type: 'spki', format: 'pem' }));
process.env.CONEKTA_PEM_PATH = publicKeyPath;

const nativeFetch = globalThis.fetch;
const calls: { url: URL; body: Record<string, string> }[] = [];
let paymentsUrl: string;
let invoicesUrl: string;
const servers: Server[] = [];

function bearer(userId: string, rol = 'ADMIN', tenantId: number | null = 1) {
  return 'Bearer ' + jwt.sign({ userId, rol, tenantId }, process.env.JWT_SECRET!, { expiresIn: '5m' });
}
const adminA = bearer('1');
const adminB = bearer('2', 'ADMIN', 2);
const guestA = bearer('3', 'HUESPED', null);

async function start(app: { listen: (port: number, host: string) => Server }) {
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test server address');
  return 'http://127.0.0.1:' + address.port;
}

function request(base: string, route: string, authorization?: string, body?: object) {
  return nativeFetch(base + route, {
    headers: {
      ...(authorization ? { authorization } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  });
}

before(async () => {
  globalThis.fetch = async (value, init) => {
    const url = new URL(String(value));
    if (!['conekta.invalid', 'profact.invalid', 'rates.invalid'].includes(url.hostname)) {
      throw new Error('Salida de red bloqueada en la prueba: ' + url.hostname);
    }
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    if (url.hostname === 'rates.invalid') return Response.json({ data: { cotizarTarifa: { total: 1190 } } });
    if (url.hostname === 'conekta.invalid' && JSON.stringify(body.metadata).includes('204')) throw new Error('Respuesta perdida simulada');
    if (url.hostname === 'conekta.invalid') return Response.json({ message: 'Rechazo simulado' }, { status: 422 });
    if (url.pathname.endsWith('/TimbraCFDI')) return Response.json({ Codigo: 1, Mensaje: 'Rechazo simulado' });
    return Response.json({ Codigo: 0, Mensaje: 'Consulta simulada' });
  };
  paymentsUrl = await start((await import('../pagos-service/index.js')).app);
  invoicesUrl = await start((await import('../facturacion-service/index.js')).app);
});

after(async () => {
  globalThis.fetch = nativeFetch;
  await Promise.all(servers.map(server => new Promise<void>((resolve, reject) =>
    server.close(error => error ? reject(error) : resolve()))));
  unlinkSync(publicKeyPath);
  rmdirSync(keyDirectory);
});

test('orquestador y telemetría requieren operador explícito y rechazan acciones inválidas', async () => {
  const orchestrator = await import('../frontend-hotel/src/app/api/orchestrator/route.js');
  const telemetry = await import('../frontend-hotel/src/app/api/telemetry/route.js');
  const target = 'http://fixture.invalid';
  assert.equal((await orchestrator.GET(new Request(target))).status, 401);
  assert.equal((await telemetry.GET(new Request(target, { headers: { authorization: adminB } }))).status, 403);
  assert.equal((await orchestrator.POST(new Request(target, {
    method: 'POST', headers: { authorization: adminA }, body: JSON.stringify({ action: 'stop-all' })
  }))).status, 403);
  assert.equal((await orchestrator.POST(new Request(target, {
    method: 'POST', headers: { authorization: bearer('9', 'ADMIN', null) },
    body: JSON.stringify({ action: 'invalid', service: 'all' })
  }))).status, 400);
});

test('pagos permite el historial propio y bloquea cruces de hoteles y reservas sin hotel', async () => {
  const own = await request(paymentsUrl, '/api/pagos/estado/101', guestA);
  assert.equal(own.status, 200);
  assert.equal((await own.json()).status, 'paid');
  assert.equal((await request(paymentsUrl, '/api/pagos/estado/202', adminB)).status, 200);
  assert.equal((await request(paymentsUrl, '/api/pagos/estado/202', adminA)).status, 404);
  assert.equal((await request(paymentsUrl, '/api/pagos/estado/301', guestA)).status, 404);
  assert.equal((await request(paymentsUrl, '/api/pagos/estado/101')).status, 401);
});

test('checkout verifica el hotel antes de contactar al proveedor y el simulador está retirado', async () => {
  const start = calls.length;
  assert.equal((await request(paymentsUrl, '/api/pagos/crear-orden', adminA, { reservacionId: 203 })).status, 404);
  assert.equal((await request(paymentsUrl, '/api/pagos/procesar-tarjeta', adminA, {
    reservacionId: 203, tokenId: 'fixture'
  })).status, 404);
  assert.equal((await request(paymentsUrl, '/api/pagos/simular-pago-exitoso/203', adminB, {})).status, 404);
  assert.equal((await request(paymentsUrl, '/api/pagos/webhook', undefined, { type: 'order.paid' })).status, 401);
  assert.equal(calls.length, start);
  assert.equal((await request(paymentsUrl, '/api/pagos/crear-orden', adminB, { reservacionId: 203 })).status, 422);
  assert.equal(calls.filter(call => call.url.hostname === 'conekta.invalid').length, 1);
});

test('un webhook válido de una orden ya confirmada responde sin repetir efectos', async () => {
  const body = JSON.stringify({ type: 'order.paid', data: { object: { id: 'mock-order-a' } } });
  const digest = sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64');
  const before = calls.length;
  const response = await nativeFetch(paymentsUrl + '/api/pagos/webhook', {
    method: 'POST', headers: { 'Content-Type': 'application/json', digest: 'SHA-256=' + digest }, body
  });
  assert.equal(response.status, 200);
  assert.equal(calls.length, before);
});

test('XML, PDF y consulta de CFDI quedan limitados al hotel y al titular de la reservación', async () => {
  assert.equal((await request(invoicesUrl, '/api/facturacion/reservacion/101', guestA)).status, 200);
  assert.equal((await request(invoicesUrl, '/api/facturacion/reservacion/101', adminB)).status, 404);
  assert.equal((await request(invoicesUrl, '/api/facturacion/11/xml', adminB)).status, 404);
  assert.equal((await request(invoicesUrl, '/api/facturacion/11/pdf')).status, 401);
  assert.equal((await request(invoicesUrl, '/api/facturacion/33/xml', guestA)).status, 404);
  const pdf = await request(invoicesUrl, '/api/facturacion/11/pdf', guestA);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
  assert.equal((await request(invoicesUrl, '/api/facturacion/11/xml', adminA)).status, 200);
});

test('Profact recibe el emisor del hotel correcto y las operaciones ajenas no llaman al proveedor', async () => {
  const before = calls.length;
  const payload = {
    reservacionId: 202, rfc: 'DEMO010101C01', nombreRazonSocial: 'Prueba',
    codigoPostal: '00000', regimenFiscal: '601', usoCfdi: 'G03'
  };
  assert.equal((await request(invoicesUrl, '/api/facturacion/generar', adminA, payload)).status, 404);
  assert.equal((await request(invoicesUrl, '/api/facturacion/cancelar', adminB, { uuid: 'invoice-a', motivo: '02' })).status, 404);
  assert.equal((await request(invoicesUrl, '/api/facturacion/timbres', guestA)).status, 403);
  assert.equal((await request(invoicesUrl, '/api/facturacion/configurar-csd', adminB, {
    rfc: 'TEST010101A01', nombreRazonSocial: 'Prueba', codigoPostal: '00000', regimenFiscal: '601',
    cerBase64: 'fixture', keyBase64: 'fixture', contrasenaKey: 'fixture'
  })).status, 403);
  assert.equal(calls.length, before);
  assert.equal((await request(invoicesUrl, '/api/facturacion/timbres', adminA)).status, 200);
  assert.equal((await request(invoicesUrl, '/api/facturacion/timbres', adminB)).status, 200);
  assert.equal((await request(invoicesUrl, '/api/facturacion/generar', adminB, payload)).status, 400);
  const [quotaA, quotaB, issueB] = calls.slice(before);
  assert.equal(quotaA?.body.RfcEmisor, 'TEST010101A01');
  assert.equal(quotaB?.body.RfcEmisor, 'TEST010101B02');
  assert.match(Buffer.from(issueB?.body.XmlComprobanteBase64 ?? '', 'base64').toString(), /Rfc="TEST010101B02"/);
});


test('el plan y el estado actuales prevalecen sobre los datos de la sesión', async () => {
  const { PrismaClient } = require('../facturacion-service/node_modules/@prisma/client');
  const db = new PrismaClient();
  const providerCalls = calls.length;
  try {
    await db.tenant.update({ where: { id: 2 }, data: { plan: 'BRONZE' } });
    assert.equal((await request(invoicesUrl, '/api/facturacion/timbres', adminB)).status, 403);
    assert.equal((await request(invoicesUrl, '/api/facturacion/reservacion/202', adminB)).status, 403);
    assert.equal((await request(paymentsUrl, '/api/pagos/estado/202', adminB)).status, 200);
    await db.usuario.update({ where: { id: 2n }, data: { activo: false } });
    assert.equal((await request(paymentsUrl, '/api/pagos/estado/202', adminB)).status, 401);
    assert.equal(calls.length, providerCalls);
  } finally {
    await db.usuario.update({ where: { id: 2n }, data: { activo: true } });
    await db.tenant.update({ where: { id: 2 }, data: { plan: 'SILVER' } });
    await db.$disconnect();
  }
});

test('revisión histórica restringida y asignación limitada al hotel candidato', async () => {
  const route = '/api/revision-historica';
  const operator = bearer('9','ADMIN',null);
  assert.equal((await request(paymentsUrl,route,adminA)).status,403);
  const rows = await (await request(paymentsUrl,route,operator)).json();
  assert.equal(rows.length,23);
  assert.equal(rows.filter((r:{candidate:number|null})=>r.candidate).length,20);
  assert.equal((await request(paymentsUrl,route+'/1',operator,{evidence:'Archivo de ensayo'})).status,409);
  assert.equal((await request(paymentsUrl,route+'/4',operator,{evidence:'Archivo ficticio del ensayo'})).status,200);
  assert.equal((await request(invoicesUrl,'/api/facturacion/reservacion/4',adminA)).status,200);
  assert.equal((await request(invoicesUrl,'/api/facturacion/reservacion/4',adminB)).status,404);
  assert.equal((await request(paymentsUrl,route+'/4',operator,{evidence:'Segunda solicitud'})).status,409);
  const { PrismaClient } = require('../pagos-service/node_modules/@prisma/client');
  const db = new PrismaClient();
  try {
    await db.$transaction([
      db.reservacion.update({where:{id:4},data:{tenantId:null}}),
      db.$executeRaw`UPDATE hotel_history_review SET evidence=NULL,reviewedAt=NULL,operatorId=NULL WHERE reservationId=4`
    ]);
  } finally { await db.$disconnect(); }

});

test('una respuesta perdida seguida de reintentos concurrentes produce una sola solicitud remota', async () => {
  const count = () => calls.filter(c=>c.url.hostname==='conekta.invalid').length;
  const before = count();
  const pay = () => request(paymentsUrl,'/api/pagos/crear-orden',adminA,{reservacionId:204});
  assert.equal((await pay()).status,500);
  const repeats = await Promise.all([pay(),pay()]);
  assert.deepEqual(repeats.map(r=>r.status),[409,409]);
  assert.equal(count()-before,1);
  const status = await request(paymentsUrl,'/api/pagos/estado/204',adminA);
  assert.equal((await status.json()).status,'pending_reconciliation');
});
