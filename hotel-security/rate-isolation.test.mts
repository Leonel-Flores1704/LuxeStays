import { copyUrl } from './copy-url.mjs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const u=copyUrl();
const secret='isolated-catalog-test-secret-32-characters';
const port=43974;
const child=spawn(process.execPath,['--import','tsx','index.ts'],{cwd:'tarifas-service',env:{...process.env,PORT:String(port),DATABASE_URL:u.href,JWT_SECRET:secret,RABBITMQ_URL:'amqp://127.0.0.1:1'},stdio:['ignore','pipe','ignore']});
const base='http://127.0.0.1:'+port;
try {
  await new Promise((ok,fail)=>{
    const timer=setTimeout(()=>fail(Error('Tiempo de inicio agotado')),10000);
    child.once('exit',()=>{clearTimeout(timer);fail(Error('Catálogo detenido'));});
    child.stdout.on('data',s=>{if(String(s).includes('GraphQL:')){clearTimeout(timer);ok();}});
  });
  const jwt=require('../pagos-service/node_modules/jsonwebtoken');
  const query=async(user,query,variables={})=>(await fetch(base+'/',{method:'POST',headers:{'Content-Type':'application/json',
    Authorization:'Bearer '+jwt.sign({userId:String(user),rol:'ADMIN',tenantId:2},secret,{expiresIn:'1m'})},
    body:JSON.stringify({query,variables})})).json();
  const code='QA-'+Date.now();
  const created=await query(1,'mutation($code:String!){crearCupon(codigo:$code,tipo:"PORCENTAJE",valor:10,fechaVencimiento:"2031-01-01"){id}}',{code});
  assert.ok(created.data?.crearCupon,JSON.stringify(created));
  const id=created.data.crearCupon.id;
  assert.ok((await query(2,'mutation($id:Int!){eliminarCupon(id:$id)}',{id})).errors);
  const list='{obtenerCupones{id codigo}}';
  assert.ok(!(await query(2,list)).data.obtenerCupones.some(r=>r.codigo===code));
  assert.ok((await query(1,list)).data.obtenerCupones.some(r=>r.codigo===code));
  assert.ok((await query(4,list)).errors);
  const second=await query(2,'mutation($code:String!){crearCupon(codigo:$code,tipo:"PORCENTAJE",valor:15,fechaVencimiento:"2031-01-01"){id}}',{code});
  assert.ok(second.data.crearCupon.id!==id);
  assert.equal((await query(1,'mutation($id:Int!){eliminarCupon(id:$id)}',{id})).data.eliminarCupon,true);
  console.log('PASS cupón de hotel A, lectura y cambios aislados, permisos actuales y baja lógica.');
} finally {
  if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}
}
