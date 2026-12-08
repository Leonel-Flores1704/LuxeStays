import { paidReservationState } from './payment-state.js';
import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';

type Attempt = { reservationId:number; reference:string; tenantId:number|null; expectedAmount:number|null };
type Order = {livemode?:boolean;id:string; payment_status:string; currency:string; amount:number; metadata:{ref:string;reservacionId:string}; checkout?:{url?:string}};

// Both adapters only read orders. Reconciliation writes are restricted to the rehearsal database.
export async function reconcile(db:PrismaClient, confirm:(id:number,hotel:number)=>Promise<unknown>) {
  const source = new URL(process.env.DATABASE_URL || 'mysql://invalid/');
  if (!['localhost','127.0.0.1'].includes(source.hostname) || !/^\/soa_phase1_rehearsal_\d+$/.test(source.pathname)) return;
  const sandbox = process.env.CONEKTA_RECONCILE_MODE === 'sandbox';
  const endpoint = sandbox ? new URL('https://api.conekta.io') : new URL(process.env.CONEKTA_SIMULATOR_URL || 'http://invalid/');
  if (sandbox && !process.env.CONEKTA_SANDBOX_READ_KEY) return;
  if (!sandbox && (endpoint.protocol !== 'http:' || !['localhost','127.0.0.1'].includes(endpoint.hostname))) return;
  const attempts = await db.$queryRaw<Attempt[]>`SELECT reservationId,reference,tenantId,expectedAmount
    FROM hotel_payment_attempt WHERE (response IS NULL OR JSON_UNQUOTE(JSON_EXTRACT(response,'$.status')) = 'pending' OR EXISTS(SELECT 1 FROM conekta_payments p WHERE p.reference=hotel_payment_attempt.reference AND p.status='pending')) AND tenantId IS NOT NULL AND expectedAmount > 0 AND nextCheck<=NOW(3) ORDER BY nextCheck LIMIT 25`;
  for (const attempt of attempts) {
    const lease = randomUUID();
    const claimed = await db.$executeRaw`UPDATE hotel_payment_attempt SET leaseToken=${lease},
      nextCheck=DATE_ADD(NOW(3),INTERVAL 2 MINUTE) WHERE reference=${attempt.reference} AND nextCheck<=NOW(3)`;
    if (!claimed) continue;
    try {
      const url = new URL('/orders',endpoint);
      url.searchParams.set(sandbox?'search':'reference',attempt.reference);
      const result = await fetch(url,{signal:AbortSignal.timeout(5000),redirect:'error',headers:sandbox?{Authorization:'Bearer '+process.env.CONEKTA_SANDBOX_READ_KEY,Accept:'application/vnd.conekta-v2.2.0+json'}:{}});
      if (!result.ok) continue;
      const { data } = await result.json() as {data:Order[]};
      if (!Array.isArray(data) || data.length !== 1) continue;
      const order = data[0];
      const reservation = await db.reservacion.findUnique({where:{id:attempt.reservationId}});
      if ((sandbox && order?.livemode !== false) || !order?.id || !reservation?.tenantId || reservation.tenantId !== attempt.tenantId ||
          order.metadata?.ref !== attempt.reference || String(order.metadata?.reservacionId) !== String(reservation.id) ||
          order.currency !== 'MXN' || !attempt.expectedAmount || order.amount !== attempt.expectedAmount ||
          !['paid','pending_payment','expired','canceled','declined'].includes(order.payment_status)) continue;
      if (['expired','canceled','declined'].includes(order.payment_status)) {
        await db.$transaction(async tx=>{
          const cleared=await tx.$executeRaw`DELETE FROM hotel_payment_attempt WHERE reference=${attempt.reference} AND leaseToken=${lease}
            AND NOT EXISTS(SELECT 1 FROM conekta_payments WHERE reference=${attempt.reference} AND status='paid')`;
          if(cleared) await tx.conektaPayment.updateMany({where:{reference:attempt.reference,status:'pending'},data:{status:order.payment_status}});
        });
        continue;
      }

      const status = order.payment_status === 'paid' ? 'paid' : 'pending';
      const existing = await db.conektaPayment.findUnique({where:{reference:attempt.reference}});
      if (existing && (existing.conekta_order_id !== order.id || existing.venta_id !== reservation.id ||
          existing.amount !== order.amount || (existing.status === 'paid' && status !== 'paid'))) continue;
      const payment = await db.conektaPayment.upsert({where:{reference:attempt.reference},
        create:{reference:attempt.reference,venta_id:reservation.id,usuario_id:Number(reservation.usuarioId),
          conekta_order_id:order.id,amount:order.amount,currency:order.currency,status,checkout_url:order.checkout?.url ?? null},
        update:status==='paid'?{status}:{} });
      const state = status === 'paid' ? paidReservationState(reservation) : status;
      if (state === 'awaiting_confirmation') {
        await confirm(reservation.id,reservation.tenantId);
        const confirmed=await db.reservacion.findUniqueOrThrow({where:{id:reservation.id}});
        if(confirmed.tenantId!==reservation.tenantId || paidReservationState(confirmed)!=='paid') continue;
      }
      const response = JSON.stringify({success:status==='paid' && state!=='paid_requires_review',status:state==='awaiting_confirmation'?'paid':state,pagoId:payment.id,referencia:attempt.reference,
        conektaOrderId:order.id,montoCentavos:order.amount,montoTotal:order.amount/100,checkoutUrl:payment.checkout_url});
      await db.$executeRaw`UPDATE hotel_payment_attempt SET response=${response},leaseToken=NULL
        WHERE reference=${attempt.reference} AND leaseToken=${lease}`;
    } catch { console.warn('Conciliación pendiente para reserva',attempt.reservationId); }
  }
}
