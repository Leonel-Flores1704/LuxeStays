import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const config=readFileSync('reservaciones-service/.env','utf8');
const connection=new URL(config.match(/^\s*DATABASE_URL\s*=\s*(.+)$/m)[1].trim().replace(/^["']|["']$/g,''));
assert.ok(['localhost','127.0.0.1'].includes(connection.hostname));
const source='soa_phase1_rehearsal_1796691488732';
const restored='soa_phase1_rehearsal_'+Date.now();
const options=['--no-defaults','--protocol=TCP','--host='+connection.hostname,'--port='+(connection.port||3306),'--user='+decodeURIComponent(connection.username)];
function command(binary,args,input){
  const result=spawnSync('C:/xampp/mysql/bin/'+binary+'.exe',[...options,...args],{input,encoding:'utf8',maxBuffer:64*1024*1024,
    env:{...process.env,MYSQL_PWD:decodeURIComponent(connection.password)}});
  if(result.status!==0)throw Error('Error de restauración en '+binary+' ('+result.status+')');
  return result.stdout;
}
function sql(db,statement){return command('mysql',['--batch','--raw','--skip-column-names',...(db?[db]:[])],statement).trim();}
function checksums(db,tables){
  return sql(db,'CHECKSUM TABLE '+tables.map(t=>'`'+t+'`').join(',')+' EXTENDED').split(/\r?\n/).map(line=>line.slice(line.indexOf('.')+1));
}
const tables=sql(source,'SHOW TABLES').split(/\r?\n/);
assert.ok(tables.length && tables.every(t=>/^[a-z0-9_]+$/.test(t)));
const expected=checksums(source,tables);
const dump=command('mysqldump',['--single-transaction','--skip-add-drop-table','--hex-blob',source]);
sql(null,'CREATE DATABASE '+restored+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
sql(restored,dump);
assert.deepEqual(checksums(restored,tables),expected);
assert.deepEqual(sql(restored,'SHOW TABLES').split(/\r?\n/),tables);
console.log('PASS restauración en',restored,'con',tables.length,'tablas y sumas de comprobación coincidentes');
