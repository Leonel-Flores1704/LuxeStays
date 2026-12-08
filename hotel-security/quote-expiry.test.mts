import {randomBytes} from 'node:crypto';
import { copyUrl } from './copy-url.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {once} from 'node:events';
const require=createRequire(import.meta.url);
const u=copyUrl();
Object.assign(process.env,{DATABASE_URL:u.href,JWT_SECRET:randomBytes(32).toString('hex'),PAYMENTS_SERVICE_SECRET:randomBytes(32).toString('hex'),CONEKTA_SECRET_KEY:'fixture',CONEKTA_API_BASE:'http://provider.invalid',TIMBRA_CFDI_TOKEN:'fixture',PROFACT_API_URL:'http://fiscal.invalid'});
const db=new (require('../pagos-service/node_modules/@prisma/client').PrismaClient)();
const room=await db.habitacion.create({data:{tenantId:2,nombre:'Ensayo cotización',precio:1000}});
const quote={version:'2.0',habitacion:{id:room.id,nombre:room.nombre,noches:1,huespedes:1},moneda:'MXN',desglose:{base:1000,descuentoAplicado:100,subtotalNeto:900,impuestos:{iva:144,ish:27,totalImpuestos:171}},totalFinal:1071,cupon:{codigo:'QA'}};
let rates=0,amount=0,stamps=0,lookups=0,signedXml='',lost=false,lateReservation=0;
const uuid='00000000-0000-4000-8000-'+String(room.id).padStart(12,'0');
const lateRef='late-'+room.id;
const nativeFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const url=new URL(String(input));
 if(url.pathname==='/api/v2/habitaciones')return Response.json({data:[{...room,estado:'DISPONIBLE',tarifa:{precio:1000,moneda:'MXN'}}]});
 if(url.pathname==='/api/v2/calcular'){rates++;return Response.json(quote);}
 if(url.pathname==='/api/notificaciones/crear')return Response.json({success:true});
 if(url.hostname==='provider.invalid'){amount=JSON.parse(String(init?.body)).line_items[0].unit_price;return Response.json({id:'fixture-'+room.id,checkout:{url:'https://fixture.invalid'}});}
 if(url.pathname==='/orders' && url.hostname==='127.0.0.1')return Response.json({data:url.searchParams.get('reference')===lateRef?[{id:lateRef,payment_status:'paid',currency:'MXN',amount:107100,metadata:{ref:lateRef,reservacionId:String(lateReservation)}}]:[]});
 if(url.hostname==='fiscal.invalid'){
   if(url.pathname.endsWith('ObtieneCFDI')){lookups++;return Response.json({Codigo:0,Xml:signedXml});}
   stamps++;
   const xml=Buffer.from(JSON.parse(String(init?.body)).XmlComprobanteBase64,'base64').toString();
   assert.match(xml,/Total="1071.00"/);
   signedXml=xml.replace('</cfdi:Comprobante>',`<cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="${uuid}"/></cfdi:Complemento></cfdi:Comprobante>`);
   if(lost)throw Error('Respuesta perdida después del timbrado simulado');
   return Response.json({Codigo:0,Valores:{UUID:uuid},Xml:signedXml});
 }
 throw Error('Red externa bloqueada');
};
const {server}=await import('../reservaciones-service/index.js');
const {app:pay}=await import('../pagos-service/index.js');
const {app:bill}=await import('../facturacion-service/index.js');
const a=pay.listen(0,'127.0.0.1'),b=bill.listen(0,'127.0.0.1');
const auth='Bearer '+require('../pagos-service/node_modules/jsonwebtoken').sign({userId:'2',rol:'ADMIN',tenantId:2},process.env.JWT_SECRET,{expiresIn:'5m'});
async function post(s,path,data){return nativeFetch('http://127.0.0.1:'+s.address().port+path,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(data)});}
const ctx={usuarioId:'4',rol:'HUESPED',tenantId:2,hotelId:2};
const create=(total)=>server.executeOperation({query:'mutation($room:Int!,$total:Float!){iniciarReservacion(habitacionId:$room,fechaEntrada:"2030-01-01",fechaSalida:"2030-01-02",hotelId:2,totalAceptado:$total){id}}',variables:{room:room.id,total}},{contextValue:ctx}).then(r=>r.body.singleResult);
try{
 assert.ok((await create(999)).errors);
 const old=(await create(1071)).data.iniciarReservacion.id;
 await db.reservacion.update({where:{id:old},data:{expiracionPago:new Date(0)}});
 const late=await server.executeOperation({query:'mutation($id:Int!){actualizarEstadoReservacion(id:$id,estado:"CONFIRMADA"){estado}}',variables:{id:old}},{contextValue:{...ctx,rol:'ADMIN'}});
 assert.match(late.body.singleResult.errors[0].message,/venció/);
 const id=(await create(1071)).data.iniciarReservacion.id;
 await db.habitacion.update({where:{id:room.id},data:{precio:2000}});
 lateReservation=old;
 process.env.CONEKTA_SIMULATOR_URL='http://127.0.0.1:1';
 await db.$executeRaw`INSERT INTO hotel_payment_attempt(reservationId,reference,channel,expectedAmount,tenantId,nextCheck) VALUES (${old},${lateRef},'card',107100,2,'2000-01-01')`;
 const {reconcile}=await import('../pagos-service/reconcile.js');
 let lateConfirms=0;
 await reconcile(db,async()=>{lateConfirms++;});await reconcile(db,async()=>{lateConfirms++;});
 const [lateAttempt]=await db.$queryRaw`SELECT response FROM hotel_payment_attempt WHERE reservationId=${old}`;
 assert.equal(JSON.parse(lateAttempt.response).status,'paid_requires_review');assert.equal(lateConfirms,0);
 assert.equal(await db.conektaPayment.count({where:{reference:lateRef,status:'paid'}}),1);
 process.env.SOA_OPERATOR_USER_IDS='9';
 const operator='Bearer '+require('../pagos-service/node_modules/jsonwebtoken').sign({userId:'9',rol:'ADMIN',tenantId:null},process.env.JWT_SECRET,{expiresIn:'5m'});
 const payment=await db.conektaPayment.findUniqueOrThrow({where:{reference:lateRef}});
 const review=hotel=>nativeFetch('http://127.0.0.1:'+a.address().port+'/api/revision-pagos/tardios/'+payment.id,{method:'POST',headers:{Authorization:operator,'Content-Type':'application/json'},
    body:JSON.stringify({hotel,disposition:'AJUSTE_DOCUMENTADO',evidence:'Ajuste ficticio de ensayo con folio QA'})});
 assert.equal((await review(1)).status,409);
 assert.equal((await review(2)).status,201);
 assert.equal((await review(2)).status,200);
 assert.equal((await db.reservacion.findUniqueOrThrow({where:{id:old}})).estado,'APARTADA');
 const [notices]=await db.$queryRaw`SELECT COUNT(*) AS n FROM hotel_notification_queue WHERE eventKey LIKE ${'RESERVACION_APARTADA:'+id+':%'}`;
 assert.equal(Number(notices.n),2);
 const before=rates;
 assert.equal((await post(a,'/api/pagos/crear-orden',{reservacionId:id})).status,200);
 assert.equal(amount,107100);assert.equal(before,rates);
 await db.conektaPayment.updateMany({where:{venta_id:id},data:{status:'paid'}});
 await db.reservacion.update({where:{id},data:{estado:'CONFIRMADA'}});
 const fiscal={reservacionId:id,rfc:'DEMO010101C01',nombreRazonSocial:'Cliente prueba',codigoPostal:'00000',regimenFiscal:'601',usoCfdi:'G03'};
 lost=true;
 assert.equal((await post(b,'/api/facturacion/generar',fiscal)).status,409);
 assert.equal((await post(b,'/api/facturacion/generar',fiscal)).status,409);
 const recovery={...fiscal,uuid,evidencia:'Consulta al PAC ficticio del hotel 2'};
 assert.equal((await post(b,'/api/facturacion/recuperar',{...recovery,uuid:'11111111-1111-1111-1111-111111111111'})).status,409);
 const issued=await post(b,'/api/facturacion/recuperar',recovery);
 assert.equal((await post(b,'/api/facturacion/recuperar',recovery)).status,200);
 assert.equal(lookups,2);
 assert.equal(issued.status,200,await issued.text());
 await post(b,'/api/facturacion/generar',fiscal);assert.equal(stamps,1);
 console.log('PASS pago tardío registrado una vez sin confirmar, dos avisos persistidos, CFDI de 1071 MXN recuperado con UUID y un solo timbrado simulado.');
}finally{globalThis.fetch=nativeFetch;a.close();b.close();await server.stop();await db.$disconnect();}
