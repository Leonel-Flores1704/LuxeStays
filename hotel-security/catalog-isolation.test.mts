import { copyUrl } from './copy-url.mjs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const u=copyUrl();
const secret='isolated-catalog-test-secret-32-characters';
const port=43973;
const child=spawn(process.execPath,['--import','tsx','index.ts'],{cwd:'catalogo-service',env:{...process.env,PORT:String(port),DATABASE_URL:u.href,JWT_SECRET:secret,RABBITMQ_URL:'amqp://127.0.0.1:1'},stdio:['ignore','pipe','ignore']});
const base='http://127.0.0.1:'+port;
try {
  await new Promise((ok,fail)=>{
    const timer=setTimeout(()=>fail(Error('Tiempo de inicio agotado')),10000);
    child.once('exit',()=>{clearTimeout(timer);fail(Error('Catálogo detenido'));});
    child.stdout.on('data',s=>{if(String(s).includes('GraphQL:')){clearTimeout(timer);ok();}});
  });
  for(const hotel of [1,2]){
    const rooms=await (await fetch(base+'/api/v1/habitaciones?hotelId='+hotel)).json();
    assert.ok(rooms.length && rooms.every(r=>r.tenantId===hotel));
    const v2=await (await fetch(base+'/api/v2/habitaciones?hotelId='+hotel)).json();
    assert.deepEqual(v2.data.map(r=>r.id),rooms.map(r=>r.id));
  }
  assert.deepEqual(await (await fetch(base+'/api/v1/habitaciones?hotelId=999999')).json(),[]);
  const token=require('../pagos-service/node_modules/jsonwebtoken').sign({userId:'1',rol:'ADMIN',tenantId:2},secret,{expiresIn:'1m'});
  const result=await (await fetch(base+'/',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({query:'{ obtenerHabitaciones(hotelId:2){ id } }'})})).json();
  assert.ok(result.data.obtenerHabitaciones.some(r=>r.id===11));
  assert.ok(!result.data.obtenerHabitaciones.some(r=>r.id===22));
  console.log('PASS catálogo REST v1/v2, hotel vacío y hotel vigente del administrador en GraphQL');
} finally {
  if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}
}
