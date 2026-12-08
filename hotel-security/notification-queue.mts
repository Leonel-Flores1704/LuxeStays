type Store = {
  $executeRaw(strings:TemplateStringsArray,...values:unknown[]):PromiseLike<number>;
  $queryRaw<T>(strings:TemplateStringsArray,...values:unknown[]):PromiseLike<T>;
};
type Notice = {hotelId?:number;titulo?:string;mensaje?:string;habitacionId?:number;monto?:number;tipo:string;reservacionId?:number;paraAdmin?:boolean;usuarioId?:string|number|null};
export async function queueNotice(db:Store,notice:Notice) {
  const key=[notice.tipo,notice.reservacionId,notice.paraAdmin?'admin':'huesped',notice.usuarioId??''].join(':');
  await db.$executeRaw`INSERT IGNORE INTO hotel_notification_queue(eventKey,payload) VALUES (${key},${JSON.stringify(notice)})`;
}
export async function deliverNotices(db:Store) {
  const rows=await db.$queryRaw<{eventKey:string;payload:string}[]>`SELECT eventKey,payload FROM hotel_notification_queue WHERE nextAttempt<=NOW(3) ORDER BY nextAttempt LIMIT 50`;
  for(const row of rows){
    const claimed=await db.$executeRaw`UPDATE hotel_notification_queue SET nextAttempt=DATE_ADD(NOW(3),INTERVAL 1 MINUTE) WHERE eventKey=${row.eventKey} AND nextAttempt<=NOW(3)`;
    if(!claimed)continue;
    try {
      const response=await fetch(new URL('/api/notificaciones/crear',process.env.NOTIFICACIONES_SERVICE_URL||'http://localhost:4007'),{
        method:'POST',signal:AbortSignal.timeout(5000),redirect:'error',body:row.payload,
        headers:{'Content-Type':'application/json','Idempotency-Key':row.eventKey,'Authorization':'Bearer '+(process.env.NOTIFICATIONS_SERVICE_SECRET??'')}
      });
      if(response.ok)await db.$executeRaw`DELETE FROM hotel_notification_queue WHERE eventKey=${row.eventKey}`;
    } catch { /* The leased row becomes eligible on the next sweep. */ }
  }
}
