// Candidate external read-only probe. Not deployed, no credentials or scheduler provisioned.
// Only direct TLS-verified connection to TradeGo2; no service role key, no arbitrary SQL.
import {spawnSync} from 'node:child_process';
import {evaluateHoldSnapshot} from './hold-alert-evaluator.mjs';
const host='db.bdzujkqrlfaafpqapwbo.supabase.co';
const user='tradego_hold_monitor_reader';
const query='SELECT jsonb_agg(s ORDER BY job) FROM (SELECT job,status,checked_at,last_success,hold_safe FROM tradego_hold_monitor.snapshot ORDER BY job LIMIT 4) s;';
const fail=code=>({ok:false,code});
export function interpretProbeResult(result,now=Date.now()){
 if(!result||result.error||result.status!==0||result.signal) return fail('TRANSPORT_UNAVAILABLE');
 if(typeof result.stdout!=='string'||Buffer.byteLength(result.stdout)>8192) return fail('INVALID_SNAPSHOT');
 let rows;
 try{rows=JSON.parse(result.stdout)}catch{return fail('INVALID_SNAPSHOT')}
 if(!Array.isArray(rows)||rows.length!==3||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).sort().join(',')!=='checked_at,hold_safe,job,last_success,status')) return fail('INVALID_SNAPSHOT');
 // Atomic writer must stamp every row with a single checked_at and gate value.
 if(rows.some(r=>r.checked_at!==rows[0].checked_at||r.hold_safe!==rows[0].hold_safe)) return fail('INCONSISTENT_SNAPSHOT');
 return evaluateHoldSnapshot(rows,now);
}
export function runHoldProbe(config,execute=spawnSync,clock=Date.now){
 // Secret is supplied by an operator-owned protected passfile, never a CLI argument.
 if(!config||typeof config.passfile!=='string'||!config.passfile.startsWith('/')||
 typeof config.rootcert!=='string'||!config.rootcert.startsWith('/')||
 [config.passfile,config.rootcert].some(s=>/[\r\n\0]/.test(s))) return fail('INVALID_CONFIG');
 let result;
 try {
  result=execute('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h',host,'-p','5432','-U',user,'-d','postgres'],{
   input:'BEGIN READ ONLY; SET LOCAL statement_timeout=5000; '+query+' COMMIT;',
   encoding:'utf8',timeout:15000,maxBuffer:8192,
   env:{PATH:process.env.PATH||'/usr/bin:/bin',LANG:'C',LC_ALL:'C',PGCONNECT_TIMEOUT:'5',
    PGSSLMODE:'verify-full',PGSSLROOTCERT:config.rootcert,PGPASSFILE:config.passfile,PGGSSENCMODE:'disable'}
  });
 }catch{return fail('TRANSPORT_UNAVAILABLE')}
 // Never return raw stderr, connection details or a database payload.
 return interpretProbeResult(result,clock());
}
