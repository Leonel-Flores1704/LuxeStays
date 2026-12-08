
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const require=createRequire(import.meta.url);
const dbName='soa_phase1_rehearsal_1796691488732';
const raw=readFileSync('reservaciones-service/.env','utf8').match(/^\s*DATABASE_URL\s*=\s*(.+)$/m)[1].trim().replace(/^["']|["']$/g,'');
const dbUrl=new URL(raw); dbUrl.pathname='/'+dbName;
assert.ok(['localhost','127.0.0.1'].includes(dbUrl.hostname));
process.env.DATABASE_URL=dbUrl.href;
process.env.JWT_SECRET='browser-test-only-secret-at-least-32-characters';
process.env.SOA_OPERATOR_USER_IDS='9';
const {PrismaClient}=require('../pagos-service/node_modules/@prisma/client');
const db=new PrismaClient();
const servers=[];
let browser;
async function listen(app){const s=app.listen(0,'127.0.0.1');servers.push(s);await once(s,'listening');return 'http://127.0.0.1:'+s.address().port;}
try {
  const columns=await db.$queryRawUnsafe("SHOW COLUMNS FROM hotel_payment_attempt LIKE 'expectedAmount'");
  if(!columns.length) await db.$executeRawUnsafe(readFileSync('hotel-security/reconcile.sql','utf8').trim().replace(/;$/,''));
  const {app}=await import('../pagos-service/index.js');
  const api=await listen(app);
  const bundle=await require('esbuild').build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import Page from './src/app/admin/revision-historica/page';createRoot(document.getElementById('root')).render(<Page/>);",resolveDir:process.cwd()+'/frontend-hotel',loader:'tsx'},bundle:true,jsx:'automatic',tsconfig:'frontend-hotel/tsconfig.json',define:{'process.env.NEXT_PUBLIC_PAGOS_API_URL':JSON.stringify(api),'process.env.NODE_ENV':'"production"'},write:false});
  const ui=await listen(createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');res.end(bundle.outputFiles[0].contents);}else res.end('<!doctype html><div id="root"></div><script src="/app.js"></script>');}));
  const {chromium}=require(join(tmpdir(),'hotel-browser-qa/node_modules/playwright-core'));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().url().startsWith(ui)||route.request().url().startsWith(api)?route.continue():route.abort());
  await page.goto(ui+'/admin/revision-historica');
  await page.getByText(/No se pudo abrir/).waitFor();
  const jwt=require('../pagos-service/node_modules/jsonwebtoken');
  const token=jwt.sign({userId:'9',rol:'ADMIN',tenantId:null},process.env.JWT_SECRET,{expiresIn:'5m'});
  await page.evaluate(t=>localStorage.setItem('token',t),token);await page.reload();
  await page.getByText('20 candidatas · 3 pendientes · 0 asignadas').waitFor();
  await page.getByRole('button',{name:'Revisar 7',exact:true}).click();
  assert.equal(await page.getByText('Confirmar asignación').isDisabled(),true);
  await page.getByRole('textbox').fill('Evidencia ficticia de navegador');
  await page.getByText('Confirmar asignación').click();
  await page.getByText('19 candidatas · 3 pendientes · 1 asignadas').waitFor();
  await page.reload(); await page.getByText('Asignada · Evidencia ficticia de navegador').waitFor();
  await db.$transaction([db.reservacion.update({where:{id:7},data:{tenantId:null}}),db.$executeRawUnsafe("UPDATE hotel_history_review SET reviewedAt=NULL,evidence=NULL,operatorId=NULL WHERE reservationId=7 AND operatorId='9'")]);
  console.log('Edge: acceso, 23 filas, evidencia requerida, aprobación y persistencia verificados');
  const ref='qa-reconcile-'+Date.now();
  const reservation=await db.reservacion.create({data:{usuarioId:4n,habitacionId:22,tenantId:2,fechaEntrada:new Date('2028-01-01'),fechaSalida:new Date('2028-01-02'),estado:'APARTADA'}});
  await db.$executeRawUnsafe("INSERT INTO hotel_payment_attempt (reservationId,reference,channel,expectedAmount,tenantId) VALUES (?,?,'card',119000,2)",reservation.id,ref);
  let reads=0,confirmations=0;
  process.env.CONEKTA_SIMULATOR_URL=await listen(createServer((req,res)=>{
    assert.equal(req.method,'GET'); const wanted=new URL(req.url,'http://localhost').searchParams.get('reference');
    if(wanted===ref) reads++;
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:wanted===ref?[{id:ref,payment_status:'paid',amount:119000,currency:'MXN',metadata:{ref,reservacionId:String(reservation.id)}}]:[]}));
  }));
  const {reconcile}=await import('../pagos-service/reconcile.js');
  const confirm=async(id,hotel)=>{assert.equal(id,reservation.id);assert.equal(hotel,2);confirmations++;await db.reservacion.update({where:{id},data:{estado:'CONFIRMADA'}});};
  await Promise.all([reconcile(db,confirm),reconcile(db,confirm)]);
  await reconcile(db,confirm);
  assert.equal(reads,1);assert.equal(confirmations,1);
  assert.equal(await db.conektaPayment.count({where:{reference:ref,status:'paid'}}),1);
  console.log('Conciliación: 1 lectura simulada, 1 pago registrado, 1 confirmación, 0 cargos');
} finally {await browser?.close();for(const s of servers)s.close();await db.$disconnect();}


