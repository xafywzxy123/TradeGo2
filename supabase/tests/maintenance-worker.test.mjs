import test from 'node:test';
import assert from 'node:assert/strict';
import {createMaintenanceHandler} from '../workers/maintenance-handler.mjs';
import {runSecurityMailPass} from '../workers/security-mail.mjs';
import {createHealthProbe} from '../functions/_shared/health-probe.mjs';
const token='x'.repeat(48),event='00000000-0000-4000-8000-000000000001';
const request=(secret=token,method='POST')=>new Request('http://localhost/maintenance',{method,headers:{'x-tradego-scheduler-token':secret}});
test('method, token, default disabled and missing mail config fail before admin creation',async()=>{
 let calls=0;const makeAdmin=()=>{calls++;throw Error('must not construct');};
 const disabled=createMaintenanceHandler({token,makeAdmin});
 assert.equal((await disabled(request('bad'))).status,401);
 assert.equal((await disabled(request(token,'GET'))).status,405);
 assert.equal((await disabled(request())).status,503);
 assert.equal((await createMaintenanceHandler({token,enabled:true,mail:true,makeAdmin})(request())).status,503);
 assert.equal(calls,0);
});
test('authorized handler returns only aggregates, no owner IDs, recipient or raw errors',async()=>{
 const admin={rpc:async name=>({data:name==='trade_cleanup_worklist'?[]:null})};
 const handler=createMaintenanceHandler({token,enabled:true,cleanup:true,makeAdmin:()=>admin});
 const r=await handler(request());assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{ok:true,cleanup:{processed:0,completed:0,retry:0,busy:0}});
 const bad=createMaintenanceHandler({token,enabled:true,cleanup:true,makeAdmin:()=>({rpc:async()=>({error:{message:'private details'}})})});
 assert.deepEqual(await (await bad(request())).json(),{error:'maintenance_failed'});
});
function mailAdmin(recipient,ack=true){
 let claimed=false;const outcomes=[];
 return {outcomes,rpc:async(name,args)=>{
  if(name==='reconcile_stale_tradego_security_mail')return {data:0};
  if(name==='claim_tradego_security_mail'){if(claimed)return {data:null};claimed=true;return {data:event};}
  if(name==='tradego_security_mail_recipient')return {data:recipient};
  if(name==='finish_tradego_security_mail'){outcomes.push(args.p_outcome);return {data:ack};}
  throw Error('unexpected RPC');
 }};
}
test('mail transport error marked uncertain, no blind retry',async()=>{
 const admin=mailAdmin('fixture@example.invalid');let attempts=0;
 const result=await runSecurityMailPass(admin,async()=>{attempts++;throw Error('timeout');});
 assert.equal(attempts,1);assert.deepEqual(admin.outcomes,['uncertain']);assert.equal(result.uncertain,1);
});
test('opt-out before send and ambiguous ack',async()=>{
 const cancelled=mailAdmin(null);
 assert.equal((await runSecurityMailPass(cancelled,async()=>{throw Error('must not send');})).cancelled,1);
 assert.deepEqual(cancelled.outcomes,[]);
 const missing=mailAdmin('fixture@example.invalid',false);let sent=0;
 const result=await runSecurityMailPass(missing,async()=>{sent++;});
 assert.equal(sent,1);assert.equal(result.accepted,0);assert.equal(result.uncertain,1);
});

test('Edge gateway credentials alone are insufficient; both service key and scheduler token required',async()=>{
 const serviceKey='s'.repeat(48);let calls=0;
 const handler=createMaintenanceHandler({token,serviceKeys:[serviceKey],enabled:true,cleanup:true,makeAdmin:()=>{calls++;return {rpc:async()=>({data:[]})};}});
 const req=(t,k)=>new Request('http://localhost/maintenance',{method:'POST',headers:{'x-tradego-scheduler-token':t,apikey:k}});
 assert.equal((await handler(req(token,'public-key'))).status,401);
 assert.equal((await handler(req('wrong',serviceKey))).status,401);
 assert.equal((await handler(req(token,serviceKey))).status,200);
 assert.equal(calls,1);
 assert.equal((await createMaintenanceHandler({token,serviceKeys:[],enabled:true,makeAdmin:()=>{throw Error('must not run');}})(req(token,serviceKey))).status,401);
});

test('health-only probe fails closed, requires two independent credentials, returns no business data',async()=>{
 const a='a'.repeat(64),b='b'.repeat(64);
 const req=(x,y,method='POST')=>new Request('http://localhost/health',{method,headers:{'x-tradego-scheduler-token':x,'x-tradego-probe-token':y}});
 const disabled=createHealthProbe({schedulerToken:a,probeToken:b});
 assert.equal((await disabled(req(a,b))).status,503);
 assert.equal((await createHealthProbe({enabled:true,schedulerToken:a,probeToken:a})(req(a,a))).status,503);
 const handler=createHealthProbe({enabled:true,schedulerToken:a,probeToken:b});
 assert.equal((await handler(req(a,'wrong'))).status,401);
 assert.equal((await handler(req('wrong',b))).status,401);
 assert.equal((await handler(req(a,b,'GET'))).status,405);
 const response=await handler(req(a,b));
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{ok:true,mode:'health-only',cleanup:false,mail:false});
});

import {runReportGcPass} from '../functions/_shared/report-gc.mjs';
test('report GC only deletes exact terminal PDF paths, verifies and exposes aggregate only',async()=>{
 const p='00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/report-pub-00000000-0000-4000-8000-000000000003.pdf';
 let pending=[p],removed=0;
 const admin={rpc:async(name,args)=>name==='report_gc_remaining'?{data:args.p_paths.filter(p=>pending.includes(p)).length}:{data:pending},storage:{from:bucket=>{assert.equal(bucket,'trade-reports');return {remove:async(paths)=>{assert.deepEqual(paths,[p]);removed++;pending=[];return {data:[]};}};}}};
 assert.deepEqual(await runReportGcPass(admin),{processed:1,remainingInNextBatch:0});assert.equal(removed,1);
 pending=['unsafe/path'];await assert.rejects(()=>runReportGcPass(admin),/Invalid/);assert.equal(removed,1);
 const handler=createMaintenanceHandler({token,enabled:true,reportGc:true,makeAdmin:()=>({...admin,rpc:async()=>({data:[]})})});
 assert.deepEqual(await (await handler(request())).json(),{ok:true,reportGc:{processed:0,remainingInNextBatch:0}});
});

test('exact GC readback detects remaining file even when next bounded manifest would miss it',async()=>{
 const p='00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/report.pdf';
 let manifestReads=0;
 const admin={rpc:async(name,args)=>{
  if(name==='report_gc_remaining'){assert.deepEqual(args.p_paths,[p]);return {data:1};}
  return {data:++manifestReads===1?[p]:[]};
 },storage:{from:()=>({remove:async()=>({data:[]})})}};
 await assert.rejects(()=>runReportGcPass(admin),/Report residue remains/);
 assert.equal(manifestReads,1,'must fail before accepting a truncated new manifest');
});
