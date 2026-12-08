import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {copyUrl} from './copy-url.mjs';
const require=createRequire(import.meta.url);
const source=copyUrl();
const target='soa_phase1_rehearsal_'+Date.now();
const options=['--no-defaults','--protocol=TCP','--host='+source.hostname,'--port='+(source.port||3306),'--user='+decodeURIComponent(source.username)];
function mysql(binary,args,input) {
  const program=process.platform==='win32'?'C:/xampp/mysql/bin/'+binary+'.exe':binary;
  const result=spawnSync(program,[...options,...args],{input,encoding:'utf8',maxBuffer:32*1024*1024,
    env:{...process.env,MYSQL_PWD:decodeURIComponent(source.password)}});
  if(result.status!==0)throw Error('Falló '+binary+': '+result.stderr.slice(-300));
  return result.stdout;
}
// Build the shared schema from versioned sources. No application database is read.
const bootstrap=spawnSync(process.execPath,[require.resolve('../auth-service/node_modules/prisma/build/index.js'),
  'migrate','diff','--from-empty','--to-schema-datamodel','auth-service/prisma/schema.prisma','--script'],
  {encoding:'utf8',env:{...process.env,DATABASE_URL:source.href}});
if(bootstrap.status!==0) throw Error(bootstrap.stderr);
const ddl=bootstrap.stdout;
mysql('mysql',[],'CREATE DATABASE '+target+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
function sql(statement){mysql('mysql',[target],statement);}
sql(ddl);
const fixture=name=>readFileSync(new URL(name,import.meta.url),'utf8');
sql(fixture('reservation-fields.sql'));
for(const migration of ['review-and-payments','reconcile','payment-review','reservation-quote','invoice-issue','notification-queue','rate-tenants','late-payment-review']){
  sql(fixture(migration+'.sql'));
}
sql(fixture('phase1-fixtures.sql'));
sql(`INSERT INTO configuracion_emisor(tenantId,rfc,nombreRazonSocial,regimenFiscal,codigoPostal,fechaActualizacion)
  VALUES (1,'TEST010101A01','Emisor de prueba A','601','00000',NOW()),(2,'TEST010101B02','Emisor de prueba B','601','00000',NOW())`);
sql(fixture('historical-fixtures.sql'));
source.pathname='/'+target;
const env={...process.env,SOA_TEST_DATABASE_URL:source.href,CI:'1',CONEKTA_RECONCILE_MODE:'simulator',CONEKTA_SANDBOX_READ_KEY:''};
const tsx=require.resolve('../pagos-service/node_modules/tsx/dist/cli.mjs');
for(const test of ['phase1','auth-notifications','catalog-isolation','rate-isolation','notification-queue','quote-expiry','next-payment-review']){
  // This fixture models an incomplete historical payment after the concurrency test.
  if(test==='next-payment-review')sql('UPDATE hotel_payment_attempt SET tenantId=NULL,expectedAmount=NULL WHERE reservationId=204 AND response IS NULL');
  const result=spawnSync(process.execPath,[tsx,'hotel-security/'+test+'.test.mts'],{env,stdio:'inherit',timeout:240000});
  if(result.status!==0)throw Error('Falló '+test);
}
console.log('PASS integración en '+target);
