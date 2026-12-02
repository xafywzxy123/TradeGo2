import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runHoldProbe,interpretProbeResult} from '../ops/hold-external-probe.mjs';
const now=Date.parse('2026-12-02T14:05:00Z'),stamp=new Date(now-60000).toISOString();
const rows=()=>['health','retention','watchdog'].map(job=>({job,status:'RECENT_SUCCESS',checked_at:stamp,last_success:stamp,hold_safe:true}));
const result=(r=rows())=>({status:0,stdout:JSON.stringify(r),stderr:''});
const config={passfile:'/run/secrets/hold-pass',rootcert:'/run/secrets/root-ca.pem'};
test('fixed read-only SQL, TLS verify-full, bounded invocation, no inherited DB credentials',()=>{
 const out=runHoldProbe(config,(cmd,args,opts)=>{
  assert.equal(cmd,'psql');assert.ok(args.includes('db.bdzujkqrlfaafpqapwbo.supabase.co'));
  assert.ok(args.includes('tradego_hold_monitor_reader'));assert.ok(args.includes('-w'));
  assert.match(opts.input,/BEGIN READ ONLY;.*LIMIT 4.*COMMIT;/);
  assert.equal(opts.env.PGSSLMODE,'verify-full');assert.equal(opts.env.PGSSLROOTCERT,config.rootcert);
  assert.equal(opts.env.PGPASSFILE,config.passfile);assert.equal(opts.env.PGPASSWORD,undefined);
  assert.equal(opts.env.PGSERVICE,undefined);assert.equal(opts.timeout,15000);assert.equal(opts.maxBuffer,8192);
  assert.ok(!args.includes(config.passfile));return result();
 },()=>now);
 assert.deepEqual(out,{ok:true,code:'HEALTHY'});
});
test('transport errors fail closed and never emit raw details',()=>{
 for(const r of [null,{status:2,stderr:'secret'}, {status:null,error:new Error('secret')},{status:0,signal:'SIGTERM'}]){
  assert.deepEqual(interpretProbeResult(r,now),{ok:false,code:'TRANSPORT_UNAVAILABLE'});
 }
 assert.deepEqual(runHoldProbe(config,()=>{throw new Error('secret')},()=>now),{ok:false,code:'TRANSPORT_UNAVAILABLE'});
});
test('reject oversized, malformed, extra fields and inconsistent snapshot',()=>{
 for(const r of [{status:0,stdout:'x'.repeat(8193)},{status:0,stdout:'bad JSON'},result([]),result(rows().map(x=>({...x,secret:'private'})))]){
  assert.equal(interpretProbeResult(r,now).code,'INVALID_SNAPSHOT');
 }
 let data=rows();data[1].checked_at=new Date(now).toISOString();
 assert.equal(interpretProbeResult(result(data),now).code,'INCONSISTENT_SNAPSHOT');
 data=rows();data[1].hold_safe=false;
 assert.equal(interpretProbeResult(result(data),now).code,'INCONSISTENT_SNAPSHOT');
});
test('valid snapshot still alarms on failure and unsafe HOLD',()=>{
 let data=rows();data[0].status='UNRECOVERED_FAILURE';
 assert.equal(interpretProbeResult(result(data),now).code,'UNRECOVERED_FAILURE');
 data=rows().map(r=>({...r,hold_safe:false}));
 assert.equal(interpretProbeResult(result(data),now).code,'HOLD_UNSAFE');
});
test('invalid config never starts process',()=>{
 for(const c of [null,{}, {passfile:'relative',rootcert:'/ca'},{passfile:'/x\n',rootcert:'/ca'}]){
  assert.deepEqual(runHoldProbe(c,()=>assert.fail('must not start'),()=>now),{ok:false,code:'INVALID_CONFIG'});
 }
});
