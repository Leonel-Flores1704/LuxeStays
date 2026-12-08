import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {copyUrl} from './copy-url.mjs';

const require=createRequire(import.meta.url);
const loader=pathToFileURL(require.resolve('../pagos-service/node_modules/tsx/dist/loader.mjs')).href;
process.env.DATABASE_URL=copyUrl().href;
const db=new (require('../pagos-service/node_modules/@prisma/client').PrismaClient)();
const password=randomBytes(24).toString('hex');
const serviceSecret=randomBytes(32).toString('hex');
const env={...process.env,JWT_SECRET:randomBytes(32).toString('hex'),NOTIFICATIONS_SERVICE_SECRET:serviceSecret,RABBITMQ_URL:'amqp://127.0.0.1:1'};
const children=[];
async function start(directory,port,readyPath) {
  const child=spawn(process.execPath,['--import',loader,'index.ts'],{cwd:directory,env:{...env,PORT:String(port)},stdio:['ignore','ignore','pipe']});
  children.push(child);
  let diagnostic='';
  child.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk).slice(-4000);});
  const url='http://127.0.0.1:'+port;
  for(let i=0;i<100;i++){
    if(child.exitCode!==null) break;
    try { await fetch(url+readyPath,{signal:AbortSignal.timeout(500)});return url; } catch {await delay(100);}
  }
  throw Error(directory+' no arrancó: '+diagnostic);
}
try {
  const bcrypt=require('../auth-service/node_modules/bcrypt');
  await db.usuario.updateMany({where:{id:{in:[1n,2n]}},data:{password_hash:await bcrypt.hash(password,4)}});
  const auth=await start('auth-service',43991,'/');
  const notices=await start('notificaciones-service',43992,'/health');
  async function login(email){
    const response=await fetch(auth,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      query:'mutation($email:String!,$password:String!){login(email:$email,contrasena:$password){token}}',variables:{email,password}})});
    const result=await response.json();
    assert.ok(result.data?.login?.token,JSON.stringify(result.errors));
    return result.data.login.token;
  }
  const a=await login('admin-a@example.invalid'), b=await login('admin-b@example.invalid');
  const response=await fetch(notices+'/api/notificaciones/crear',{method:'POST',headers:{Authorization:'Bearer '+serviceSecret,'Content-Type':'application/json'},
    body:JSON.stringify({tipo:'PAGO_RECIBIDO',titulo:'Prueba A',mensaje:'Reserva ficticia del hotel A',paraAdmin:true,reservacionId:101})});
  assert.equal(response.status,201,await response.text());
  async function inbox(token){
    const res=await fetch(notices+'/api/notificaciones/admin',{headers:{Authorization:'Bearer '+token}});
    assert.equal(res.status,200);
    return (await res.json()).notificaciones;
  }
  assert.ok((await inbox(a)).some(n=>n.reservacionId===101));
  assert.ok(!(await inbox(b)).some(n=>n.reservacionId===101));
  assert.equal((await fetch(notices+'/api/notificaciones/admin')).status,403);
  console.log('PASS login real de dos administradores y aislamiento HTTP de sus notificaciones');
} finally {
  for(const child of children) if(child.exitCode===null){const stopped=once(child,'exit');child.kill();await stopped;}
  await db.$disconnect();
}
