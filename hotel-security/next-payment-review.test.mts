import { copyUrl } from './copy-url.mjs';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,cpSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const require=createRequire(import.meta.url);
const u=copyUrl();
process.env.DATABASE_URL=u.href;
process.env.JWT_SECRET='isolated-next-panel-test-secret-32-characters';
process.env.SOA_OPERATOR_USER_IDS='9';
const {PrismaClient}=require('../pagos-service/node_modules/@prisma/client');
const db=new PrismaClient();
let server,child,browser,simulator,graphql;
process.exitCode=1;
try {
  if(!(await db.$queryRawUnsafe("SHOW COLUMNS FROM hotel_payment_attempt LIKE 'reviewEvidence'")).length)
    await db.$executeRawUnsafe(readFileSync('hotel-security/payment-review.sql','utf8').trim().replace(/;$/,''));
  const original=await db.$queryRawUnsafe("SELECT * FROM hotel_payment_attempt WHERE reservationId=204");
  assert.equal(original[0].response,null);
  const room=await db.habitacion.create({data:{tenantId:2,nombre:"Habitación ficticia E2E",precio:1000}});
  const fixture=await db.reservacion.create({data:{usuarioId:4n,habitacionId:room.id,tenantId:2,fechaEntrada:new Date('2029-01-01'),fechaSalida:new Date('2029-01-02'),estado:'APARTADA',expiracionPago:new Date(Date.now()+900000)}});
  await db.$executeRawUnsafe("INSERT INTO hotel_payment_attempt(reservationId,reference,channel) VALUES (?,?,'card')",fixture.id,'review-fixture-'+fixture.id);
  const {app}=await import('../pagos-service/index.js');
  server=app.listen(0,'127.0.0.1');await once(server,'listening');const api='http://127.0.0.1:'+server.address().port;
  const temp=mkdtempSync(join(tmpdir(),'hotel-next-panel-'));
  for(const f of ['src','public','package.json','tsconfig.json','next.config.ts'])cpSync('frontend-hotel/'+f,join(temp,f),{recursive:true});
  symlinkSync(resolve('frontend-hotel/node_modules'),join(temp,'node_modules'),'junction');
  const mock=join(temp,'fonts.cjs');writeFileSync(mock,"module.exports=new Proxy({}, {get:()=>\"@font-face{font-family:'Fixture';src:url(data:font/woff2;base64,AA==)}\"})");
  const port=43178,base='http://127.0.0.1:'+port;
  child=spawn(process.execPath,[resolve('frontend-hotel/node_modules/next/dist/bin/next'),'dev','--webpack','--hostname','127.0.0.1','--port',String(port)],{cwd:temp,windowsHide:true,env:{...process.env,NEXT_PUBLIC_PAGOS_API_URL:api,NEXT_TELEMETRY_DISABLED:'1',NEXT_FONT_GOOGLE_MOCKED_RESPONSES:mock,RABBITMQ_URL:'amqp://127.0.0.1:1'},stdio:['ignore','pipe','pipe']});
  let log='';child.stdout.on('data',x=>log=(log+x).slice(-6000));child.stderr.on('data',x=>log=(log+x).slice(-6000));
  for(let i=0;i<120&&!log.includes('Ready');i++){if(child.exitCode!==null)throw Error(log);await new Promise(r=>setTimeout(r,250));}
  browser=await require('playwright-core').chromium.launch({channel:process.platform==='win32'?'msedge':'chromium'});
  const page=await browser.newPage();page.setDefaultTimeout(60000);
  await page.route('**/*',r=>r.request().url().startsWith(base)||r.request().url().startsWith(api)?r.continue():r.abort());
  const jwt=require('../pagos-service/node_modules/jsonwebtoken');
  const token=jwt.sign({userId:'9',rol:'ADMIN',tenantId:null},process.env.JWT_SECRET,{expiresIn:'5m'});
  await page.addInitScript(t=>localStorage.setItem('token',t),token);
  try {
    await page.goto(base+'/admin/dashboard',{waitUntil:'domcontentloaded',timeout:90000});
    await page.getByRole('link',{name:'Conciliar pagos pendientes'}).click();
    await page.getByRole('button',{name:'Revisar reserva 204',exact:true}).waitFor();
    await page.getByRole('button',{name:'Revisar reserva '+fixture.id,exact:true}).click();
    assert.ok(await page.getByRole('button',{name:'Registrar evidencia'}).isDisabled());
    await page.getByLabel('Importe documentado en MXN').fill('1190.00');
    await page.getByLabel('Evidencia del importe y del hotel').fill('Comprobante ficticio QA del hotel 2');
    await page.getByRole('button',{name:'Registrar evidencia'}).click();
    await page.getByText('Evidencia registrada · Comprobante ficticio QA del hotel 2').last().waitFor();
    await page.reload();await page.getByText('Evidencia registrada · Comprobante ficticio QA del hotel 2').last().waitFor();
  }catch(e){console.error((await page.locator('body').innerText()).slice(0,900),log.slice(-2200));throw e;}
  const [saved]=await db.$queryRawUnsafe('SELECT expectedAmount,tenantId,reviewedBy,response FROM hotel_payment_attempt WHERE reservationId=?',fixture.id);
  assert.deepEqual([saved.expectedAmount,saved.tenantId,saved.reviewedBy,saved.response],[119000,2,'9',null]);
  const ref='review-fixture-'+fixture.id;
  let confirmations=0,reads=0;
  process.env.PAYMENTS_SERVICE_SECRET='fixture-only-separate-service-secret-32-characters';
  const reservations=await import('../reservaciones-service/index.js');
  graphql=reservations.server;
  const {reconcile}=await import('../pagos-service/reconcile.js');
  simulator=createServer((req,res)=>{
    const reference=new URL(req.url,'http://localhost').searchParams.get('reference');
    const matches=req.method==='GET' && reference===ref;
    if(matches) reads++;
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({data:matches?[{id:ref,payment_status:'paid',currency:'MXN',amount:119000,
      metadata:{ref,reservacionId:String(fixture.id)}}]:[]}));
  });
  simulator.listen(0,'127.0.0.1');await once(simulator,'listening');
  process.env.CONEKTA_SIMULATOR_URL='http://127.0.0.1:'+simulator.address().port;
  const confirm=async(id,hotel)=>{
    assert.equal(id,fixture.id);assert.equal(hotel,2);
    confirmations++;
    const technical=jwt.sign({reservationId:id,tenantId:hotel,scope:'reservation:confirm-paid'},
      process.env.PAYMENTS_SERVICE_SECRET,{issuer:'pagos-service',audience:'reservaciones-service',expiresIn:'1m'});
    const contextValue=await reservations.getContext({headers:{authorization:'Bearer '+technical}});
    const result=await graphql.executeOperation({query:'mutation($id:Int!){actualizarEstadoReservacion(id:$id,estado:"CONFIRMADA"){estado}}',variables:{id}},{contextValue});
    assert.equal(result.body.singleResult.data?.actualizarEstadoReservacion.estado,'CONFIRMADA');
    throw new Error('Simulación de respuesta perdida después de confirmar');
  };
  await Promise.all([reconcile(db,confirm),reconcile(db,confirm)]);
  assert.equal((await db.reservacion.findUnique({where:{id:fixture.id}})).estado,'CONFIRMADA');
  assert.equal((await db.$queryRawUnsafe('SELECT response FROM hotel_payment_attempt WHERE reservationId=?',fixture.id))[0].response,null);
  // Advance only this synthetic attempt to its next scheduled retry.
  await db.$executeRawUnsafe('UPDATE hotel_payment_attempt SET nextCheck=NOW(3) WHERE reservationId=?',fixture.id);
  await reconcile(db,confirm);await reconcile(db,confirm);
  const [notices]=await db.$queryRaw`SELECT COUNT(*) AS total FROM hotel_notification_queue WHERE eventKey IN
    (${'RESERVACION_CONFIRMADA:'+fixture.id+':huesped:4'},${'RESERVACION_PAGADA:'+fixture.id+':admin:'})`;
  assert.equal(Number(notices.total),2);
  assert.equal(confirmations,1);assert.equal(reads,2);
  assert.equal(await db.conektaPayment.count({where:{venta_id:fixture.id,status:'paid'}}),1);
  const [closed]=await db.$queryRawUnsafe('SELECT response FROM hotel_payment_attempt WHERE reservationId=?',fixture.id);
  assert.equal(JSON.parse(closed.response).success,true);
  console.log('Reserva',fixture.id,'confirmaciones',confirmations,'consultas al simulador',reads,'pagos registrados 1');
  const denied=await fetch(api+'/api/revision-pagos',{headers:{authorization:'Bearer '+jwt.sign({userId:'1',rol:'ADMIN',tenantId:1},process.env.JWT_SECRET,{expiresIn:'5m'})}});assert.equal(denied.status,403);
  assert.deepEqual(await db.$queryRawUnsafe("SELECT * FROM hotel_payment_attempt WHERE reservationId=204"),original);
  process.exitCode=0;
  console.log('PASS full Next dashboard -> payment review -> save -> reload; tenant admin denied; 204 preserved');
}finally{simulator?.close();await graphql?.stop();await browser?.close();if(child?.pid&&child.exitCode===null){if(process.platform==='win32'){const kill=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});await once(kill,'exit');}else{const stopped=once(child,'exit');child.kill('SIGTERM');await stopped;}}server?.close();await db.$disconnect();}
