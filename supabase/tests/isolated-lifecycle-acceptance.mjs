// This test performs real object deletion ONLY on disposable local fixtures.
// A preview is not an authorization to remove real user files.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function verifyImagePlan({a,other,fixture,payload,ok}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 const tradeId=randomUUID();
 ok(await a.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:null,p_payload:payload,p_strategy_ids:[]}),'cleanup fixture trade');
 const prefix=fixture.id+'/'+tradeId+'/entry/';
 const path=()=>prefix+randomUUID()+'.png';
 const linked=path(),orphan=path(),missing=path(),unrelated=fixture.id+'/'+randomUUID()+'/entry/'+randomUUID()+'.png';
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=','base64');
 const bucket=a.storage.from('trade-images');
 for(const p of [linked,orphan,unrelated])ok(await bucket.upload(p,png,{contentType:'image/png'}),'fixture upload');
 for(const p of [linked,missing])ok(await a.from('trade_images').insert({trade_id:tradeId,storage_path:p,file_name:'fixture.png',size_bytes:png.length}),'fixture metadata');
 ok(await a.from('trades').update({deleted_at:new Date().toISOString()}).eq('id',tradeId),'fixture recycle');
 const row=ok(await a.from('trades').select('version').eq('id',tradeId).single(),'fixture version');
 const args={p_trade_id:tradeId,p_expected_version:row.version};
 const plan=ok(await a.rpc('preview_trade_image_cleanup',args),'preview');
 assert.equal(plan.execute_enabled,false);assert.equal(plan.object_count,2);assert.equal(plan.linked_count,2);
 assert.equal(plan.orphan_count,1);assert.equal(plan.missing_count,1);assert.equal(plan.blocked_count,0);
 assert.deepEqual(plan.paths.map(x=>x.path).sort(),[linked,orphan,missing].sort());
 assert((await other.rpc('preview_trade_image_cleanup',args)).error,'cross-user manifest exposed');
 assert((await a.rpc('preview_trade_image_cleanup',{...args,p_expected_version:row.version-1})).error,'stale manifest accepted');
 // Removal uses the supported Storage API, not SQL against storage.objects.
 for(let attempt=0;attempt<2;attempt++){
   ok(await bucket.remove([linked,orphan]),'fixture cleanup retry');
   const after=ok(await a.rpc('preview_trade_image_cleanup',args),'readback manifest');
   assert.equal(after.object_count,0);assert.equal(after.missing_count,2);
 }
 assert((await bucket.download(linked)).error);assert((await bucket.download(orphan)).error);
 assert.deepEqual(Buffer.from(await ok(await bucket.download(unrelated),'unrelated object').arrayBuffer()),png);
 ok(await bucket.remove([unrelated]),'cleanup unrelated fixture');
 assert.equal(ok(await a.from('trades').select('id').eq('id',tradeId).single(),'trade retained').id,tradeId);
 console.log('PASS: real image manifest linked/orphan/missing, owner/version guards, Storage API removal retry/readback, unrelated file and recycled trade retained');
 return args;
}
export async function verifyOptionalMail({a,admin,other,anon,fixture,make,key,login,ok,clients}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 assert((await a.rpc('claim_tradego_security_mail')).error,'authenticated worker access');
 assert((await anon.rpc('claim_tradego_security_mail')).error,'anon worker access');
 const event=ok(await admin.rpc('claim_tradego_security_mail'),'claim enabled notice');
 assert(event,'no queued event');
 assert((await other.rpc('tradego_security_mail_recipient',{p_event:event})).error,'recipient exposed');
 const recipient=ok(await admin.rpc('tradego_security_mail_recipient',{p_event:event}),'pre-send current preference');
 assert.equal(recipient,fixture.email);assert(recipient.endsWith('@example.invalid'));
 const subject='TradeGo isolated session security notice '+event;
 const mail=await fetch('http://127.0.0.1:54324/api/v1/send',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({From:{Email:'tradego@example.invalid'},To:[{Email:recipient}],Subject:subject,Text:'A TradeGo session was revoked.'})});
 assert(mail.ok,'local Mailpit submission failed');
 assert.equal(ok(await admin.rpc('finish_tradego_security_mail',{p_event:event,p_outcome:'sent'}),'ack'),true);
 assert.equal(ok(await admin.rpc('finish_tradego_security_mail',{p_event:event,p_outcome:'sent'}),'duplicate ack'),false);
 const messages=await (await fetch('http://127.0.0.1:54324/api/v1/messages')).json();
 assert.equal((messages.messages??[]).filter(m=>m.Subject===subject&&(m.To??[]).some(x=>x.Address===recipient)).length,1,'local notice missing/duplicated');
 async function preference(value){ok(await a.from('user_settings').update({optional_security_email:value}).eq('user_id',fixture.id),'set preference');}
 async function revokeNew(){
   const c=make(key);clients.push(c);await login(c,fixture);
   const s=ok(await c.rpc('list_my_login_sessions'),'new session').find(x=>x.is_current);
   ok(await a.rpc('revoke_my_other_tradego_session',{p_session_id:s.session_id}),'revoke test session');
 }
 await preference(false);await revokeNew();
 assert.equal(ok(await admin.rpc('claim_tradego_security_mail'),'disabled event suppressed'),null);
 await preference(true);await revokeNew();
 const pending=ok(await admin.rpc('claim_tradego_security_mail'),'claim before opt out');assert(pending);
 await preference(false);
 assert.equal(ok(await admin.rpc('tradego_security_mail_recipient',{p_event:pending}),'late opt out'),null);
 assert.equal(ok(await admin.rpc('finish_tradego_security_mail',{p_event:pending,p_outcome:'sent'}),'cancelled cannot ack'),false);
 assert.equal(ok(await admin.rpc('claim_tradego_security_mail'),'queue drained'),null);
 assert((await a.rpc('reconcile_stale_tradego_security_mail')).error,'client stale claim reconciliation allowed');
 assert.equal(ok(await admin.rpc('reconcile_stale_tradego_security_mail'),'empty stale claims'),0);
 console.log('PASS: optional session notice local mail delivery, service-only worker, opt-out before event and before send, duplicate ack denial');
}
