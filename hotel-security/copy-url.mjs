import {readFileSync} from 'node:fs';
export function copyUrl() {
  const local=process.env.SOA_TEST_DATABASE_URL || readFileSync('reservaciones-service/.env','utf8').match(/^\s*DATABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g,'');
  const url=new URL(process.env.SOA_TEST_DATABASE_URL || local);
  if(!process.env.SOA_TEST_DATABASE_URL) url.pathname='/soa_phase1_rehearsal_1796691488732';
  if(!['localhost','127.0.0.1'].includes(url.hostname)||!/^\/soa_phase1_rehearsal_\d+$/.test(url.pathname)) throw Error('Se requiere una copia local de ensayo');
  return url;
}
