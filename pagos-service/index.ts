import { paidReservationState } from './payment-state.js';
import { reconcile } from './reconcile.js';
import { conectarRabbitMQ, emitirLog, publicar } from './src/utils/rabbitmq.js';
import express from 'express';
import type { Request, Response } from 'express';
import cors from 'cors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { authenticate, configuredSecret, reservationScope, resourceId } from '../hotel-security/access.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '.env') });

// Solución para BigInt
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

const prisma = new PrismaClient();
export const app = express();

const PORT = Number(process.env.PORT || 4004);
const CONEKTA_API_BASE = process.env.CONEKTA_API_BASE || 'https://api.conekta.io';
const CONEKTA_SECRET_KEY = process.env.CONEKTA_SECRET_KEY;
const RESERVACIONES_GRAPHQL_URL = process.env.RESERVACIONES_GRAPHQL_URL || 'http://localhost:4002/';
const TARIFAS_GRAPHQL_URL = process.env.TARIFAS_GRAPHQL_URL || 'http://localhost:4006/';
const NOTIFICACIONES_SERVICE_URL = process.env.NOTIFICACIONES_SERVICE_URL || 'http://localhost:4007';

// Middleware CORS
app.use(cors());
app.use('/api/pagos', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Parser especial: para la ruta de Webhooks guardamos el rawBody necesario para verificar la firma RSA
app.use('/api/pagos/webhook', express.raw({ type: 'application/json' }));

// Para el resto de rutas usamos json estándar
app.use(express.json());

// --- UTILIDADES CRIPTOGRÁFICAS DE CONEKTA ---
function loadPublicKey(): string | null {
  const pemPath = process.env.CONEKTA_PEM_PATH || 'conekta.pem';
  const absPath = path.isAbsolute(pemPath) ? pemPath : path.resolve(__dirname, pemPath);
  if (fs.existsSync(absPath)) {
    const raw = fs.readFileSync(absPath, 'utf8');
    if (/BEGIN (RSA )?PUBLIC KEY/.test(raw)) {
      return raw.replace(/\\n/g, '\n');
    }
  }
  return null;
}

const PUBLIC_KEY = loadPublicKey();

function verifyDigest(rawBody: Buffer, digestHeader?: string): boolean {
  if (!Buffer.isBuffer(rawBody)) return false;
  if (!digestHeader || !PUBLIC_KEY) return false;

  let val = String(digestHeader).trim();
  const parts = val.split('=');
  const digest = parts.length >= 2 && parts[0]?.toLowerCase().startsWith('sha') ? parts.slice(1).join('=') : val;

  try {
    const signature = Buffer.from(digest, 'base64');
    return crypto.verify('RSA-SHA256', rawBody, PUBLIC_KEY, signature);
  } catch {
    return false;
  }
}

// Helper para consultar tarifas-service (:4006)
async function obtenerCotizacionTarifas(
  habitacionId: number,
  fechaEntrada: Date | string,
  fechaSalida: Date | string,
  codigoCupon?: string
) {
  try {
    const fEntrada = typeof fechaEntrada === 'string' ? fechaEntrada : fechaEntrada.toISOString().split('T')[0];
    const fSalida = typeof fechaSalida === 'string' ? fechaSalida : fechaSalida.toISOString().split('T')[0];
   // Construimos la query GraphQL para tarifas-service
   //consulta al servicio de tarifas con la query GraphQL Cotizar cotizarTarifa
    const graphqlQuery = {
      query: `
        query Cotizar($habitacionId: Int!, $fechaEntrada: String!, $fechaSalida: String!, $codigoCupon: String) {
          cotizarTarifa(
            habitacionId: $habitacionId
            fechaEntrada: $fechaEntrada
            fechaSalida: $fechaSalida
            codigoCupon: $codigoCupon
          ) {
            habitacionNombre
            noches
            subtotalBase
            descuento
            subtotalNeto
            tasaIva
            montoIva
            tasaIsh
            montoIsh
            tasaImpuestosTotal
            impuestosTotal
            total
            moneda
            cuponAplicado {
              codigo
              tipo
              valor
            }
          }
        }
      `,
      variables: {
        habitacionId,
        fechaEntrada: fEntrada,
        fechaSalida: fSalida,
        codigoCupon: codigoCupon || null
      }
    };

    const resp = await fetch(TARIFAS_GRAPHQL_URL, {
      signal:AbortSignal.timeout(5000),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(graphqlQuery)
    });

    const result = await resp.json();
    return result.data?.cotizarTarifa || null;
  } catch (err: any) {
    console.warn('[SOA Pagos] No se pudo obtener cotización de tarifas-service:', err.message);
    return null;
  }
}

// Helper para notificar a reservaciones-service
async function confirmarReservacionEnSOA(reservacionId: number, tenantId: number) {
  try {
    const secret = process.env.PAYMENTS_SERVICE_SECRET;
    if (!configuredSecret(secret) || secret === process.env.JWT_SECRET) throw new Error('Credencial interna de pagos sin configurar.');
    const token = jwt.sign(
      { scope: 'reservation:confirm-paid', reservationId: reservacionId, tenantId },
      secret,
      { issuer: 'pagos-service', audience: 'reservaciones-service', expiresIn: '1m' }
    );
    //Si Conekta contesta paid, pagos-service ejecuta la mutación GraphQL:
    const graphqlMutation = {
      query: `
        mutation ActualizarEstado($id: Int!, $estado: String!) {
          actualizarEstadoReservacion(id: $id, estado: $estado) {
            id
            estado
          }
        }
      `,
      variables: {
        id: reservacionId,
        estado: "CONFIRMADA"
      }
    };

    const resp = await fetch(RESERVACIONES_GRAPHQL_URL, {
      signal:AbortSignal.timeout(5000),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(graphqlMutation)
    });

    const result = await resp.json();
    if (!resp.ok || result.errors?.length || result.data?.actualizarEstadoReservacion?.estado !== 'CONFIRMADA') {
      throw new Error('Reservaciones no confirmó el pago.');
    }
    return result;
  } catch (error: any) {
    console.error(`[SOA Error] Error al notificar a reservaciones-service para la reservación #${reservacionId}:`, error.message);
    throw error;
  }
}

async function frozenRate(id:number) {
  const [row] = await prisma.$queryRaw<{snapshot:string}[]>`SELECT snapshot FROM reservation_quote WHERE reservationId=${id}`;
  if (!row) return null;
  const q=JSON.parse(row.snapshot);
  if(q.moneda!=='MXN' || !Number.isFinite(q.totalFinal) || q.totalFinal<=0) throw new Error('Cotización incompatible con el cobro en MXN.');
  return {total:q.totalFinal,noches:q.habitacion.noches,subtotalBase:q.desglose.base,descuento:q.desglose.descuentoAplicado,
    subtotalNeto:q.desglose.subtotalNeto,montoIva:q.desglose.impuestos.iva,montoIsh:q.desglose.impuestos.ish,
    impuestosTotal:q.desglose.impuestos.totalImpuestos,cuponAplicado:q.cupon};
}

async function authorizeReservation(req: Request, res: Response, value: unknown) {
  const secret = process.env.JWT_SECRET;
  const actor = configuredSecret(secret) ? await authenticate(req.headers.authorization,
    (token) => jwt.verify(token, secret, { algorithms: ['HS256'] }),
    (id) => prisma.usuario.findUnique({ where: { id } })) : null;
  if (!actor) {
    res.status(401).json({ error: 'Se requiere una sesión válida.' });
    return null;
  }
  const id = resourceId(value);
  if (!id) {
    res.status(400).json({ error: 'Identificador de reservación inválido.' });
    return null;
  }
  const scope = reservationScope(actor);
  const reservation = scope ? await prisma.reservacion.findFirst({ where: { id, ...scope } }) : null;
  if (!reservation?.tenantId || !await prisma.tenant.findFirst({
    where: { id: reservation.tenantId, activo: true }, select: { id: true }
  })) {
    res.status(404).json({ error: 'La reservación no fue encontrada.' });
    return null;
  }
  return { ...reservation, tenantId: reservation.tenantId };
}

async function claimPayment(id: number, channel: string, amount: number, tenantId: number, res: Response) {
  const existing = await prisma.conektaPayment.findFirst({
    where: { venta_id: id, status: { in: ['paid','pending','pre_authorized'] } }, orderBy: { id: 'desc' }
  });
  if (existing) {
    if (channel === 'checkout' && existing.status === 'pending' && existing.checkout_url) {
      res.json({checkoutUrl: existing.checkout_url, referencia: existing.reference});
    } else res.status(409).json({error:'La reserva ya tiene un pago registrado. Consulta su estado.'});
    return null;
  }
  const reference = 'hotel_' + id + '_' + crypto.randomUUID();
  // A reservation can have only one unresolved or successful order across both channels.
  const inserted = await prisma.$executeRaw`INSERT IGNORE INTO hotel_payment_attempt
    (reservationId, reference, channel, expectedAmount, tenantId,nextCheck) VALUES (${id}, ${reference}, ${channel}, ${amount}, ${tenantId},DATE_ADD(NOW(3),INTERVAL 1 MINUTE))`;
  if (inserted === 1) return reference;
  const [previous] = await prisma.$queryRaw<{channel:string; response:string|null}[]>`SELECT channel,response
    FROM hotel_payment_attempt WHERE reservationId=${id}`;
  if (previous?.channel === channel && previous.response) res.json(JSON.parse(previous.response));
  else res.status(409).json({error:'El intento previo está pendiente de conciliación. Consulta el estado antes de volver a pagar.'});
  return null;
}

function paymentConfigured(res: Response): boolean {
  if (CONEKTA_SECRET_KEY && configuredSecret(process.env.PAYMENTS_SERVICE_SECRET) &&
      process.env.PAYMENTS_SERVICE_SECRET !== process.env.JWT_SECRET) return true;
  res.status(503).json({ error: 'Servicio de pagos sin configurar.' });
  return false;
}

app.use(['/api/revision-historica','/api/revision-pagos'], (req, res, next) => {
  const db = new URL(process.env.DATABASE_URL || 'mysql://invalid/');
  if (!/^\/soa_phase1_rehearsal_\d+$/.test(db.pathname)) return res.sendStatus(404);
  try {
    const secret = process.env.JWT_SECRET;
    if (!configuredSecret(secret)) return res.sendStatus(401);
    const claims = jwt.verify((req.headers.authorization || '').replace(/^Bearer /i,''),secret,{algorithms:['HS256']});
    if (typeof claims !== 'object' || !claims.exp || claims.rol !== 'ADMIN' || claims.tenantId !== null ||
        typeof claims.userId !== 'string' || !/^[1-9]\d*$/.test(claims.userId) ||
        !(process.env.SOA_OPERATOR_USER_IDS || '').split(',').map(x=>x.trim()).includes(claims.userId)) return res.sendStatus(403);
    res.locals.operator = claims.userId;
    next();
  } catch { res.sendStatus(401); }
});
app.get('/api/revision-pagos', async (_req,res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT a.reservationId,a.reference,a.tenantId,a.expectedAmount,
      r.tenantId AS reservationHotel,a.reviewEvidence,a.reviewedAt, NULL AS issue, NULL AS paymentId,NULL AS disposition FROM hotel_payment_attempt a
      LEFT JOIN reservaciones r ON r.id=a.reservationId
      WHERE a.reviewedAt IS NOT NULL OR (a.response IS NULL AND (a.tenantId IS NULL OR a.expectedAmount IS NULL))
      UNION ALL SELECT r.id,p.reference,r.tenantId,p.amount,r.tenantId,v.evidence,v.reviewedAt,'paid_requires_review',p.id,v.disposition
      FROM conekta_payments p JOIN reservaciones r ON r.id=p.venta_id LEFT JOIN hotel_late_payment_review v ON v.paymentId=p.id AND v.tenantId=r.tenantId
      WHERE p.status='paid' AND (r.estado NOT IN ('APARTADA','CONFIRMADA','EN_CURSO') OR (r.estado='APARTADA' AND r.expiracionPago<=UTC_TIMESTAMP(3)))
      ORDER BY reservationId`;
    res.setHeader('Cache-Control','no-store').json(rows);
  } catch {res.sendStatus(503);}
});
app.post('/api/revision-pagos/tardios/:payment', async(req,res)=>{
  const payment=resourceId(req.params.payment);
  const {hotel,disposition,evidence}=req.body??{};
  if(!payment || !resourceId(hotel) || !['DEVOLUCION_DOCUMENTADA','AJUSTE_DOCUMENTADO'].includes(disposition) ||
     typeof evidence!=='string' || evidence.trim().length<8 || evidence.length>500) return res.sendStatus(400);
  try {
    const changed=await prisma.$executeRaw`INSERT IGNORE INTO hotel_late_payment_review(paymentId,tenantId,operatorId,disposition,evidence)
      SELECT p.id,r.tenantId,${res.locals.operator},${disposition},${evidence.trim()} FROM conekta_payments p
      JOIN reservaciones r ON r.id=p.venta_id WHERE p.id=${payment} AND r.tenantId=${hotel} AND p.status='paid'
      AND (r.estado NOT IN ('APARTADA','CONFIRMADA','EN_CURSO') OR (r.estado='APARTADA' AND r.expiracionPago<=UTC_TIMESTAMP(3)))`;
    if(changed) return res.sendStatus(201);
    const [same]=await prisma.$queryRaw<{paymentId:number}[]>`SELECT paymentId FROM hotel_late_payment_review
      WHERE paymentId=${payment} AND tenantId=${hotel} AND disposition=${disposition} AND evidence=${evidence.trim()} AND operatorId=${res.locals.operator}`;
    return res.sendStatus(same?200:409);
  } catch {return res.sendStatus(503);}
});
app.post('/api/revision-pagos/:id', async (req,res) => {
  const id = resourceId(req.params.id);
  const { hotel, cents, evidence } = req.body ?? {};
  if (!id || !resourceId(hotel) || !Number.isSafeInteger(cents) || cents<=0 || cents>2147483647 ||
      typeof evidence !== 'string' || evidence.trim().length<8 || evidence.length>500) return res.sendStatus(400);
  try {
    const updated = await prisma.$executeRaw`UPDATE hotel_payment_attempt a
      JOIN reservaciones r ON r.id=a.reservationId JOIN tenants t ON t.id=r.tenantId
      SET a.tenantId=r.tenantId,a.expectedAmount=${cents},a.reviewEvidence=${evidence.trim()},
          a.reviewedBy=${res.locals.operator},a.reviewedAt=NOW(3),a.nextCheck=NOW(3),a.leaseToken=NULL
      WHERE a.reservationId=${id} AND r.tenantId=${hotel} AND a.response IS NULL
        AND (a.tenantId IS NULL OR a.expectedAmount IS NULL)
        AND (a.tenantId IS NULL OR a.tenantId=r.tenantId)
        AND (a.expectedAmount IS NULL OR a.expectedAmount=${cents})`;
    res.sendStatus(updated ? 200 : 409);
  } catch {res.sendStatus(503);}
});

app.get('/api/revision-historica', async (_req,res) => {
  try { res.json(await prisma.$queryRaw`SELECT reservationId,roomId,candidate,evidence,reviewedAt FROM hotel_history_review ORDER BY reservationId`); }
  catch { res.sendStatus(503); }
});
app.post('/api/revision-historica/:id', async (req,res) => {
  const id = resourceId(req.params.id);
  const evidence = req.body?.evidence;
  if (!id || typeof evidence !== 'string' || evidence.trim().length < 3 || evidence.length > 500) return res.sendStatus(400);
  try {
    const changed = await prisma.$executeRaw`UPDATE hotel_history_review v
      JOIN reservaciones r ON r.id=v.reservationId AND r.habitacionId=v.roomId
      JOIN habitaciones h ON h.id=v.roomId AND h.tenantId=v.candidate
      JOIN tenants t ON t.id=v.candidate
      SET r.tenantId=v.candidate,v.evidence=${evidence.trim()},v.operatorId=${res.locals.operator},v.reviewedAt=NOW()
      WHERE v.reservationId=${id} AND r.tenantId IS NULL AND v.reviewedAt IS NULL`;
    res.sendStatus(changed ? 200 : 409);
  } catch { res.sendStatus(503); }
});

// --- RUTAS DEL SERVICIO DE PAGOS ---

// 1. Healthcheck
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'pagos-service', port: PORT });
});

// 2. Crear Orden de Pago en Conekta
app.post('/api/pagos/crear-orden', async (req: Request, res: Response) => {
  try {
    const { reservacionId, customerName, customerEmail, customerPhone, codigoCupon } = req.body;

    if (!reservacionId) {
      return res.status(400).json({ error: 'El parámetro reservacionId es requerido.' });
    }

    // Consultamos la reservación
    const reservacion = await authorizeReservation(req, res, reservacionId);
    if (!reservacion || !paymentConfigured(res)) return;

    if (reservacion.estado !== 'APARTADA' || reservacion.expiracionPago <= new Date()) {
      return res.status(400).json({ error: 'La reservación no está apartada para pago.' });
    }

    // Consultamos la habitación para el precio
    const habitacion = await prisma.habitacion.findFirst({
      where: { id: reservacion.habitacionId, tenantId: reservacion.tenantId }
    });

    if (!habitacion) {
      return res.status(404).json({ error: 'La habitación vinculada a la reservación no existe.' });
    }

    // Consultamos tarifas-service :4006 con temporadas, cupones e impuestos (19% IVA/ISH)
    const cotizacion = await frozenRate(reservacion.id) ?? await obtenerCotizacionTarifas(
      habitacion.id,
      reservacion.fechaEntrada,
      reservacion.fechaSalida,
      codigoCupon
    );

    const entrada = new Date(reservacion.fechaEntrada);
    const salida = new Date(reservacion.fechaSalida);
    const diffTime = Math.abs(salida.getTime() - entrada.getTime());
    const dias = cotizacion?.noches || Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
    const precioNoche = Number(habitacion.precio);
    
    // Total con impuestos hoteleros (19%) y descuento de cupón aplicado
    const montoTotal = cotizacion 
      ? Number(cotizacion.total) 
      : Math.round(dias * precioNoche * 1.19 * 100) / 100;
    const montoCentavos = Math.round(montoTotal * 100);

    const referencia = await claimPayment(reservacion.id, 'checkout', montoCentavos, reservacion.tenantId, res);
    if (!referencia) return;

    // Payload para la API de Conekta v2.0
    const conektaPayload = {
      currency: 'MXN',
      customer_info: {
        name: customerName || 'Huésped del Hotel',
        email: customerEmail || 'huesped@hotel.com',
        phone: customerPhone || '+525555555555'
      },
      line_items: [
        {
          name: `Reservación: ${habitacion.nombre} (${dias} noche${dias > 1 ? 's' : ''}${cotizacion?.cuponAplicado ? ` - Cupón: ${cotizacion.cuponAplicado.codigo}` : ''})`,
          unit_price: montoCentavos,
          quantity: 1
        }
      ],
      checkout: {
        type: 'Integration',
        allowed_payment_methods: ['card', 'cash', 'bank_transfer'],
        monthly_installments_enabled: false
      },
      metadata: {
        reservacionId: reservacion.id.toString(),
        habitacionId: habitacion.id.toString(),
        ref: referencia,
        codigoCupon: cotizacion?.cuponAplicado?.codigo || codigoCupon || ''
      }
    };

    const authHeader = `Basic ${Buffer.from(`${CONEKTA_SECRET_KEY}:`).toString('base64')}`;

    const conektaRes = await fetch(`${CONEKTA_API_BASE}/orders`, {
      method: 'POST',
      headers: {
        'Accept': 'application/vnd.conekta-v2.0.0+json',
        'Content-Type': 'application/json',
        'Authorization': authHeader
      },
      body: JSON.stringify(conektaPayload)
    });

    const conektaOrder = await conektaRes.json();

    if (!conektaRes.ok) {
      if (conektaRes.status === 422) {
        await prisma.$executeRaw`DELETE FROM hotel_payment_attempt WHERE reference=${referencia}`;
      }
      console.error('Error desde Conekta API:', conektaOrder);
      return res.status(conektaRes.status).json({
        error: 'Error al generar la orden en Conekta',
        detalles: conektaOrder
      });
    }

    const checkoutId = conektaOrder.checkout?.id || null;
    const checkoutUrl = conektaOrder.checkout?.url || null;

    // Guardamos en la tabla conekta_payments
    const pagoGuardado = await prisma.conektaPayment.create({
      data: {
        reference: referencia,
        conekta_order_id: conektaOrder.id,
        conekta_checkout_id: checkoutId,
        checkout_url: checkoutUrl,
        customer_name: customerName || 'Huésped del Hotel',
        customer_email: customerEmail || 'huesped@hotel.com',
        customer_phone: customerPhone || '+525555555555',
        payment_method: 'card',
        amount: montoCentavos,
        currency: 'MXN',
        status: 'pending',
        cart_snapshot: JSON.stringify({
          reservacionId: reservacion.id,
          habitacion: habitacion.nombre,
          dias,
          precioNoche, subtotalNeto:cotizacion?.subtotalNeto, montoIva:cotizacion?.montoIva, montoIsh:cotizacion?.montoIsh,
          subtotalBase: cotizacion?.subtotalBase || dias * precioNoche,
          descuento: cotizacion?.descuento || 0,
          cupon: cotizacion?.cuponAplicado?.codigo || codigoCupon || null,
          impuestos: cotizacion?.impuestosTotal || 0,
          montoTotal
        }),
        metadata: JSON.stringify(conektaPayload.metadata),
        raw_order: JSON.stringify(conektaOrder),
        venta_id: reservacion.id,
        usuario_id: Number(reservacion.usuarioId)
      }
    });

    const result = {
      success: true,
      pagoId: pagoGuardado.id,
      referencia,
      conektaOrderId: conektaOrder.id,
      conektaCheckoutId: checkoutId,
      checkoutUrl: checkoutUrl,
      montoTotal,
      montoCentavos,
      cuponAplicado: cotizacion?.cuponAplicado?.codigo || null
    };
    await prisma.$executeRaw`UPDATE hotel_payment_attempt SET response=${JSON.stringify(result)} WHERE reference=${referencia}`;
    res.json(result);
  } catch (error: any) {
    console.error('Error al crear orden de pago:', error);
    res.status(500).json({ error: 'No se pudo completar la operación de pago.' });
  }
});

// 2.1 Procesar Pago Directo con Tarjeta Tokenizada (Conekta Token)
app.post('/api/pagos/procesar-tarjeta', async (req: Request, res: Response) => {
  try {
    const { reservacionId, tokenId, customerName, customerEmail, customerPhone, codigoCupon } = req.body;

    if (!reservacionId || !tokenId) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos (reservacionId, tokenId).' });
    }
    //busca la reserva y habitación
    const reservacion = await authorizeReservation(req, res, reservacionId);
    if (!reservacion || !paymentConfigured(res)) return;

    if (reservacion.estado !== 'APARTADA' || reservacion.expiracionPago <= new Date()) {
      return res.status(400).json({ error: 'La reservación no está apartada para pago.' });
    }

    const habitacion = await prisma.habitacion.findFirst({
      where: { id: reservacion.habitacionId, tenantId: reservacion.tenantId }
    });

    if (!habitacion) {
      return res.status(404).json({ error: 'La habitación vinculada no existe.' });
    }

    // Consultamos tarifas-service :4006 con cupones e impuestos incluidos
    const cotizacion = await frozenRate(reservacion.id) ?? await obtenerCotizacionTarifas(
      habitacion.id,
      reservacion.fechaEntrada,
      reservacion.fechaSalida,
      codigoCupon
    );

    const entrada = new Date(reservacion.fechaEntrada);
    const salida = new Date(reservacion.fechaSalida);
    const diffTime = Math.abs(salida.getTime() - entrada.getTime());
    const dias = cotizacion?.noches || Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
    const precioNoche = Number(habitacion.precio);
    
    const montoTotal = cotizacion 
      ? Number(cotizacion.total) 
      : Math.round(dias * precioNoche * 1.19 * 100) / 100;
    const montoCentavos = Math.round(montoTotal * 100);

    const referencia = await claimPayment(reservacion.id, 'card', montoCentavos, reservacion.tenantId, res);
    if (!referencia) return;

    // Payload de Conekta con Cargo Inmediato
    const conektaPayload = {
      currency: 'MXN',
      customer_info: {
        name: customerName || 'Huésped del Hotel',
        email: customerEmail || 'huesped@hotel.com',
        phone: customerPhone || '+525555555555'
      },
      line_items: [
        {
          name: `Reservación: ${habitacion.nombre} (${dias} noche${dias > 1 ? 's' : ''}${cotizacion?.cuponAplicado ? ` - Cupón: ${cotizacion.cuponAplicado.codigo}` : ''})`,
          unit_price: montoCentavos,
          quantity: 1
        }
      ],
      charges: [
        {
          payment_method: {
            type: 'card',
            token_id: tokenId
          }
        }
      ],
      metadata: {
        reservacionId: reservacion.id.toString(),
        habitacionId: habitacion.id.toString(),
        ref: referencia,
        codigoCupon: cotizacion?.cuponAplicado?.codigo || codigoCupon || ''
      }
    };

    const authHeader = `Basic ${Buffer.from(`${CONEKTA_SECRET_KEY}:`).toString('base64')}`;
    // Llamada a la API de Conekta para crear la orden y procesar el pago
    //crea la orden/cargo en Conekta con POST /orders
    const conektaRes = await fetch(`${CONEKTA_API_BASE}/orders`, {
      method: 'POST',
      headers: {
        'Accept': 'application/vnd.conekta-v2.0.0+json',
        'Content-Type': 'application/json',
        'Authorization': authHeader
      },
      body: JSON.stringify(conektaPayload)
    });

    const conektaOrder = await conektaRes.json();

    if (!conektaRes.ok) {
      if (conektaRes.status === 422) {
        await prisma.$executeRaw`DELETE FROM hotel_payment_attempt WHERE reference=${referencia}`;
      }
      console.error('Error desde Conekta API al procesar tarjeta:', conektaOrder);
      const errorMsg = conektaOrder.details?.[0]?.message || conektaOrder.message || 'Error al procesar el pago con la tarjeta';
      return res.status(conektaRes.status).json({
        error: errorMsg,
        detalles: conektaOrder
      });
    }

    const chargeStatus = conektaOrder.payment_status || conektaOrder.charges?.data?.[0]?.status || 'unknown';
    const isPaid = chargeStatus === 'paid';

    // Guardamos en conekta_payments
    const pagoGuardado = await prisma.conektaPayment.create({
      data: {
        reference: referencia,
        conekta_order_id: conektaOrder.id,
        conekta_checkout_id: null,
        checkout_url: null,
        customer_name: customerName || 'Huésped del Hotel',
        customer_email: customerEmail || 'huesped@hotel.com',
        customer_phone: customerPhone || '+525555555555',
        payment_method: 'card',
        amount: montoCentavos,
        currency: 'MXN',
        status: isPaid ? 'paid' : chargeStatus,
        cart_snapshot: JSON.stringify({
          reservacionId: reservacion.id,
          habitacion: habitacion.nombre,
          dias,
          precioNoche, subtotalNeto:cotizacion?.subtotalNeto, montoIva:cotizacion?.montoIva, montoIsh:cotizacion?.montoIsh,
          subtotalBase: cotizacion?.subtotalBase || dias * precioNoche,
          descuento: cotizacion?.descuento || 0,
          cupon: cotizacion?.cuponAplicado?.codigo || codigoCupon || null,
          impuestos: cotizacion?.impuestosTotal || 0,
          montoTotal
        }),
        metadata: JSON.stringify(conektaPayload.metadata),
        raw_order: JSON.stringify(conektaOrder),
        venta_id: reservacion.id,
        usuario_id: Number(reservacion.usuarioId)
      }
    });

    const latest = isPaid ? await prisma.reservacion.findUniqueOrThrow({where:{id:reservacion.id}}) : reservacion;
    const state = isPaid ? paidReservationState(latest) : pagoGuardado.status;
    if (state === 'awaiting_confirmation') await confirmarReservacionEnSOA(reservacion.id, reservacion.tenantId);

    const result = {
      success: isPaid && state !== 'paid_requires_review',
      pagoId: pagoGuardado.id,
      status: state === 'awaiting_confirmation' ? 'paid' : state,
      conektaOrderId: conektaOrder.id,
      referencia,
      montoTotal,
      montoCentavos,
      cuponAplicado: cotizacion?.cuponAplicado?.codigo || null
    };
    await prisma.$executeRaw`UPDATE hotel_payment_attempt SET response=${JSON.stringify(result)} WHERE reference=${referencia}`;
    res.json(result);
  } catch (error: any) {
    console.error('Error al procesar tarjeta en Conekta:', error);
    res.status(500).json({ error: 'No se pudo completar la operación de pago.' });
  }
});

// 3. Webhook de Conekta (HTTP POST asíncrono)
app.post('/api/pagos/webhook', async (req: Request, res: Response) => {

  try {
    const rawBody = req.body as Buffer;
    const digestHeader = req.headers['digest'] as string | undefined;

    if (!verifyDigest(rawBody, digestHeader)) {
      console.warn('[Webhook Conekta] Firma inválida rechazada.');
      return res.status(401).json({ error: 'Firma no válida' });
    }

    const payload = JSON.parse(rawBody.toString('utf8'));
    const eventType = payload.type || '';
    const obj = payload.data?.object || {};
    const conektaOrderId = obj.order_id || obj.id;
    if (typeof conektaOrderId !== 'string' || !conektaOrderId) {
      return res.status(400).json({ error: 'Orden de pago inválida.' });
    }
    const candidates = await prisma.conektaPayment.findMany({
      where: { conekta_order_id: conektaOrderId }, take: 2
    });
    const pago = candidates[0];
    if (candidates.length !== 1 || !pago?.venta_id) return res.status(409).send('Orden sin vínculo único.');
    const reservation = await prisma.reservacion.findUnique({ where: { id: pago.venta_id } });
    if (!reservation?.tenantId || !await prisma.tenant.findFirst({
      where: { id: reservation.tenantId, activo: true }, select: { id: true }
    })) return res.status(409).send('Orden sin hotel activo.');

    if (eventType === 'order.paid' || eventType === 'charge.paid') {
      await prisma.conektaPayment.updateMany({where:{id:pago.id,status:{not:'paid'}},data:{status:'paid',updated_at:new Date()}});
      if (paidReservationState(reservation) === 'awaiting_confirmation') {
        await confirmarReservacionEnSOA(reservation.id,reservation.tenantId);
      }
    } else if (eventType === 'order.expired' || eventType === 'charge.expired') {
      await prisma.conektaPayment.updateMany({
        where: { id: pago.id, status:{not:'paid'} },
        data: { status: 'expired' }
      });
    }

    res.status(200).send('OK');
  } catch (error: any) {
    console.error('[Webhook Conekta Error]:', error);
    res.status(500).json({ error: 'No se pudo completar la operación de pago.' });
  }
});

// 5. Consultar Estado de Pago
app.get('/api/pagos/estado/:reservacionId', async (req: Request, res: Response) => {
  try {
    const reservation = await authorizeReservation(req, res, req.params.reservacionId);
    if (!reservation) return;
    const reservacionId = reservation.id;
    const pago = await prisma.conektaPayment.findFirst({
      where: { venta_id: reservacionId },
      orderBy: { created_at: 'desc' }
    });

    if (!pago) {
      const [attempt] = await prisma.$queryRaw<{reference:string}[]>`SELECT reference FROM hotel_payment_attempt WHERE reservationId=${reservation.id}`;
      if (attempt) return res.json({reservacionId:reservation.id,status:'pending_reconciliation',reference:attempt.reference});
      return res.status(404).json({ error: 'No se encontró registro de pago para esta reservación.' });
    }

    let status=pago.status==='paid' ? paidReservationState(reservation) : pago.status;
    if(status==='paid_requires_review'){
      const [review]=await prisma.$queryRaw<{paymentId:number}[]>`SELECT paymentId FROM hotel_late_payment_review
        WHERE paymentId=${pago.id} AND tenantId=${reservation.tenantId}`;
      if(review)status='paid_reviewed';
    }
    res.json({
      reservacionId,
      status,
      reference: pago.reference,
      amount: pago.amount,
      checkoutUrl: pago.checkout_url,
      updatedAt: pago.updated_at
    });
  } catch (error: any) {
    res.status(500).json({ error: 'No se pudo completar la operación de pago.' });
  }
});

// Iniciar servidor
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  if (process.env.CONEKTA_SIMULATOR_URL) {
    const confirmOnSimulator = async (reservationId: number, tenantId: number) => {
      const url = new URL('/reservations/confirm', process.env.CONEKTA_SIMULATOR_URL);
      if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Se requiere un simulador local');
      const result = await fetch(url, {method:'POST', redirect:'error', signal:AbortSignal.timeout(5000),
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({reservationId,tenantId})});
      if (!result.ok) throw new Error('Confirmación simulada pendiente');
    };
    const tick = () => reconcile(prisma, confirmOnSimulator).catch(() => console.warn("Conciliación temporalmente no disponible"));
    void tick();
    setInterval(tick, 30000).unref();
  }

  app.listen(PORT, () => {
    console.log(`===============================================`);
    console.log(`  Servicio SOA de Pagos (Conekta) Listo en:`);
    console.log(`  http://localhost:${PORT}`);
    console.log(`===============================================`);
  });



  void conectarRabbitMQ().then(() => { emitirLog('INFO', 'Pagos service started'); publicar('mensaje.pago.servicio_iniciado', { service: 'pagos', timestamp: new Date().toISOString() }); }).catch((error) => console.error('RabbitMQ initialization failed:', error));

}
