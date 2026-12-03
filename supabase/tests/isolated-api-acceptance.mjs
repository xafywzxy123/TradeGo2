// Local CI only. No hosted credentials, no production user data.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {createClient}=require('@supabase/supabase-js');
assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1','CI flag required');
const status=JSON.parse(await readFile(process.argv[2],'utf8'));
const url=status.API_URL ?? status.api_url;
assert.equal(new URL(url).origin,'http://127.0.0.1:54321','Local stack only');
const key=status.ANON_KEY ?? status.PUBLISHABLE_KEY ?? status.anon_key ?? status.publishable_key;
const adminKey=status.SERVICE_ROLE_KEY ?? status.SECRET_KEY ?? status.service_role_key ?? status.secret_key;
assert(key && adminKey,'Missing local API credentials');
const make=credential=>createClient(url,credential,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const admin=make(adminKey);
const fixtures=[];
const ok=(r,label)=>{if(r.error)throw Error(label+': '+r.error.message);return r.data;};
async function login(c,f){
 const d=ok(await c.auth.signInWithPassword({email:f.email,password:f.password}),'fixture login');
 assert.equal(d.user.id,f.id);
 return d;
}
const clients=[];
try{
 const initial=ok(await admin.auth.admin.listUsers({page:1,perPage:1}),'empty local Auth check');
 assert.equal(initial.users.length,0,'Refuse nonempty Auth database');
 for(let i=0;i<2;i++){
   const email='tg-'+randomBytes(10).toString('hex')+'@example.invalid';
   const password=randomBytes(32).toString('hex')+'Aa1!';
   const data=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),'create fixture');
   fixtures.push({email,password,id:data.user.id});
 }
 const env={...process.env,TRADEGO_URL:url,TRADEGO_KEY:key,TRADEGO_FIXTURES:JSON.stringify(fixtures),TRADEGO_TEST_ADMIN_KEY:adminKey};
 for(const script of ['auth-storage-api.mjs','report-storage-api.mjs']){
   execFileSync(process.execPath,[new URL(script,import.meta.url).pathname],{env,stdio:'inherit'});
 }
 // Independent authenticated sessions against actual PostgREST, not a mock.
 const a=make(key),b=make(key),other=make(key);clients.push(a,b,other);
 await login(a,fixtures[0]);await login(b,fixtures[0]);await login(other,fixtures[1]);
 const account=ok(await a.from('accounts').select('id').eq('is_default',true).single(),'default account');
 const cycle=ok(await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'reset',p_initial_capital:100}),'create cycle');
 const cycleId=Array.isArray(cycle)?cycle[0]?.id:cycle?.id;
 assert(cycleId,'missing cycle ID');
 const tradeId=randomUUID();
 const payload={account_id:account.id,cycle_id:cycleId,symbol_code:'XAUUSD',direction:'long',final_net_pnl:20,initial_risk_amount:1,review_notes:'device A'};
 ok(await a.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:null,p_payload:payload,p_strategy_ids:[]}),'device A save');
 const read=async c=>ok(await c.from('trades').select('id,version,final_net_pnl,review_notes,r_multiple').eq('id',tradeId).maybeSingle(),'read synchronized trade');
 const before=await read(b);assert.equal(Number(before.final_net_pnl),20);assert.equal(Number(before.r_multiple),20);
 assert.equal(await read(other),null,'cross-account read');
 ok(await b.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:before.version,p_payload:{review_notes:'device B'},p_strategy_ids:[]}),'device B edit');
 assert.equal((await read(a)).review_notes,'device B');
 const stale=await a.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:before.version,p_payload:{review_notes:'stale A'},p_strategy_ids:[]});
 assert(stale.error,'stale edit accepted');assert.equal((await read(b)).review_notes,'device B');
 ok(await b.auth.signOut({scope:'local'}),'device B local logout');
 assert.equal((await read(a)).review_notes,'device B','device A affected by local logout');
 console.log('PASS: isolated real Auth/PostgREST independent sessions, cloud read/edit, stale conflict, account isolation and local logout');
 const journalProbe=await a.rpc('my_tradego_journal',{p_mode:'backtest'});
 if(!journalProbe.error){
   const email='tg-journal-'+randomBytes(10).toString('hex')+'@example.invalid';
   const password=randomBytes(32).toString('hex')+'Aa1!';
   const {user:journalUser}=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),'create journal owner');
   const firstDevice=make(key),secondDevice=make(key);
   clients.push(firstDevice,secondDevice);
   const fixture={email,password,id:journalUser.id};
   await login(firstDevice,fixture);
   await login(secondDevice,fixture);
   const {snapshot:{account:journalAccount}}=ok(await firstDevice.rpc('my_tradego_journal',{p_mode:'backtest'}),'journal snapshot');
   const journalCycle=ok(await firstDevice.rpc('create_trading_cycle',{
     p_account_id:journalAccount.id,p_capital_mode:'reset',p_initial_capital:100,p_trade_limit:100
   }),'open backtest');
   const order={account_id:journalAccount.id,cycle_id:journalCycle.id,symbol_code:'XAUUSD',
     direction:'long',closed_at:'2026-11-29T00:00:00Z',final_net_pnl:1};
   ok(await firstDevice.from('trades').insert(Array.from({length:99},()=>({...order,id:randomUUID()}))),'fill 99 backtest records');
   const parallel=await Promise.all([
     firstDevice.from('trades').insert({...order,id:randomUUID()}),
     secondDevice.from('trades').insert({...order,id:randomUUID()})
   ]);
   assert.equal(parallel.filter(result=>!result.error).length,1);
   assert.equal(parallel.find(result=>result.error).error.code,'TG101');
   const {snapshot}=ok(await secondDevice.rpc('my_tradego_journal',{p_mode:'backtest'}),'read capped backtest');
   assert.equal(snapshot.trades.length,100);
   assert.equal(snapshot.cycles[0].status,'active');
   const sealed=ok(await secondDevice.rpc('archive_trading_cycle',{p_cycle_id:journalCycle.id}),'seal at 100');
   assert.equal(Number(sealed.ending_capital),200);
   console.log('PASS: concurrent PostgREST writes cannot exceed the 100-trade backtest cap');
 }else{
   assert.equal(journalProbe.error.code,'PGRST202','unexpected journal endpoint error');
 }
 if(process.env.TRADEGO_SESSION_CANDIDATE==='1'){
   await login(b,fixtures[0]);
   const sessions=ok(await a.rpc('list_my_login_sessions'),'own sessions');
   assert.ok(sessions.length>=2);
   assert.equal(sessions.filter(row=>row.is_current).length,1);
   assert.deepEqual(Object.keys(sessions[0]).sort(),['session_id','created_at','device_label','is_current','last_refreshed_at'].sort());
   const outsider=ok(await other.rpc('list_my_login_sessions'),'other account own sessions');
   assert.equal(outsider.filter(row=>row.is_current).length,1);
   const anon=make(key);
   assert((await anon.rpc('list_my_login_sessions')).error,'anonymous session list allowed');
   assert((await a.from('sessions').select('*')).error,'raw auth sessions exposed');
   const {verifyImagePlan,verifyOptionalMail}=await import('./isolated-lifecycle-acceptance.mjs');
   const cleanupArgs=await verifyImagePlan({a,other,fixture:fixtures[0],payload,ok});
   // Direct permanent delete is not supported by any current UI; must not bypass lifecycle.
   assert((await a.from('trades').delete().eq('id',tradeId)).error,'physical DELETE allowed');
   assert((await a.rpc('preview_trade_permanent_delete',{p_trade_id:tradeId,p_expected_version:(await read(a)).version})).error,'live trade preflight accepted');
   let ver=(await read(a)).version;
   ok(await a.from('trades').update({deleted_at:new Date().toISOString()}).eq('id',tradeId).eq('version',ver),'soft delete');
   ver=(await read(a)).version;
   const preflight=ok(await a.rpc('preview_trade_permanent_delete',{p_trade_id:tradeId,p_expected_version:ver}),'recycled preflight');
   assert.equal(preflight.execute_enabled,false);
   assert((await other.rpc('preview_trade_permanent_delete',{p_trade_id:tradeId,p_expected_version:ver})).error,'cross-account preflight accepted');
   assert((await a.rpc('preview_trade_permanent_delete',{p_trade_id:tradeId,p_expected_version:ver-1})).error,'stale preflight accepted');
   ok(await a.from('trades').update({deleted_at:null}).eq('id',tradeId).eq('version',ver),'restore');
   const current=sessions.find(s=>s.is_current),target=sessions.find(s=>!s.is_current);
   const third=make(key);clients.push(third);await login(third,fixtures[0]);
   assert((await a.rpc('revoke_my_other_tradego_session',{p_session_id:current.session_id})).error,'current session targeted');
   assert((await other.rpc('revoke_my_other_tradego_session',{p_session_id:target.session_id})).error,'foreign session targeted');
   assert((await anon.rpc('revoke_my_other_tradego_session',{p_session_id:target.session_id})).error,'anon targeted');
   // Identify b precisely from its own current row, not ordering.
   const bTarget=ok(await b.rpc('list_my_login_sessions'),'device B own list').find(s=>s.is_current);
   assert.equal(ok(await a.rpc('revoke_my_other_tradego_session',{p_session_id:bTarget.session_id}),'target B'),true);
   assert.equal(ok(await b.rpc('current_tradego_session_allowed'),'B access denied'),false);
   assert.equal(await read(b),null,'revoked session still reads trade');
   assert((await b.rpc('archive_trading_cycle',{p_cycle_id:cycleId})).error,'revoked archive accepted');
   assert((await b.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'reset',p_initial_capital:0})).error,'revoked create accepted');
   const staleWrite=await b.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:(await read(a)).version,p_payload:{review_notes:'revoked B'},p_strategy_ids:[]});
   assert(staleWrite.error,'revoked edit accepted');
   const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=','base64');
   const path=fixtures[0].id+'/revocation-'+randomUUID()+'.png';
   ok(await a.storage.from('trade-images').upload(path,png,{contentType:'image/png'}),'owner image upload');
   assert((await b.storage.from('trade-images').download(path)).error,'revoked storage read allowed');
   assert((await b.storage.from('trade-images').createSignedUrl(path,30)).error,'revoked signing allowed');
   assert((await b.storage.from('trade-images').upload(fixtures[0].id+'/revoked.png',png,{contentType:'image/png'})).error,'revoked storage upload allowed');
   ok(await a.storage.from('trade-images').remove([path]),'owner image cleanup');
   assert.equal((await read(third)).review_notes,'device B','non-target own session affected');
   assert.equal((await read(a)).review_notes,'device B');
   assert.equal(ok(await a.rpc('list_my_login_sessions'),'list after revoke').some(s=>s.session_id===bTarget.session_id),false);
   await verifyOptionalMail({a,admin,other,anon,fixture:fixtures[0],make,key,login,ok,clients});
   ok(await a.from('user_settings').update({optional_security_email:false}).eq('user_id',fixtures[0].id),'opt out');
   assert.equal(ok(await a.from('user_settings').select('optional_security_email').single(),'read preference').optional_security_email,false);
   assert.equal(ok(await other.from('user_settings').select('optional_security_email').single(),'other preference').optional_security_email,true);
   await other.from('user_settings').update({optional_security_email:true}).eq('user_id',fixtures[0].id);
   assert.equal(ok(await a.from('user_settings').select('optional_security_email').single(),'foreign update denied').optional_security_email,false);
   console.log('PASS: targeted TradeGo access denial, independent sessions, storage denial, no direct hard delete, preflight ownership/version, preference isolation');
   ok(await a.auth.signOut({scope:'others'}),'revoke other sessions');
   assert.equal((await read(a)).review_notes,'device B');
   assert((await b.rpc('list_my_login_sessions')).error,'revoked session can still list sessions');
   assert((await b.auth.refreshSession()).error,'revoked session refresh succeeded');
   assert.equal((await ok(await other.rpc('list_my_login_sessions'),'other account after revoke')).filter(r=>r.is_current).length,1);
   assert((await third.auth.refreshSession()).error,'other session refresh succeeded');
   console.log('PASS: candidate real own session listing, anonymous/raw table denial, other-session revocation, refresh denial, independent account');
   ok(await a.rpc('archive_trading_cycle',{p_cycle_id:cycleId}),'archive cleanup fixture cycle');
   assert((await a.rpc('preview_trade_image_cleanup',cleanupArgs)).error,'archived cleanup preview accepted');
   console.log('PASS: archived image cleanup rejected');
   await import('./isolated-email-change.mjs').then(m=>m.verifyEmailChange({make,key,admin,fixture:fixtures[1],login,ok}));
   await import('./isolated-durable-cleanup.mjs').then(m=>m.verifyDurableCleanup({a,admin,other,anon,fixture:fixtures[0],account,payload,ok,make,key,login,clients}));
   await import('./isolated-cleanup-worker.mjs').then(m=>m.verifyCleanupWorker({a,admin,other,anon,fixture:fixtures[0],account,payload,ok}));
   await import('./isolated-post-candidate-compat.mjs').then(m=>m.verifyPostCandidate({admin,make,key,ok,login,fixtures,clients}));
   await import('./isolated-financial-api.mjs').then(m=>m.verifyFinancialApi({admin,make,key,ok,login,fixtures,clients,other}));
   await import('./isolated-attachment-lifecycle.mjs').then(m=>m.verifyAttachmentLifecycle({admin,make,key,ok,login,fixtures,clients,other}));
   await import('./isolated-scheduled-cleanup.mjs').then(m=>m.verifyScheduledCleanup({url,adminKey,admin,make,key,ok,login,fixtures,clients,other,envFile:process.argv[3]}));
   await import('./isolated-report-publication.mjs').then(m=>m.verifyAtomicReportPublication({admin,make,key,ok,login,fixtures,clients,other,anon}));
 }
}finally{
 for(const c of clients)await c.auth.signOut({scope:'local'});
 // All data is disposable. Stack teardown removes even FK-protected archived rows.
 // No hosted admin key and no API cleanup against a real account.
}
