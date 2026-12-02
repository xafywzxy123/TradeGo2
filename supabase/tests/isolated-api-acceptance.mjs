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
 if(process.env.TRADEGO_SESSION_CANDIDATE==='1'){
   await login(b,fixtures[0]);
   const sessions=ok(await a.rpc('list_my_login_sessions'),'own sessions');
   assert.ok(sessions.length>=2);
   assert.equal(sessions.filter(row=>row.is_current).length,1);
   assert.deepEqual(Object.keys(sessions[0]).sort(),['created_at','device_label','is_current','last_refreshed_at'].sort());
   const outsider=ok(await other.rpc('list_my_login_sessions'),'other account own sessions');
   assert.equal(outsider.filter(row=>row.is_current).length,1);
   const anon=make(key);
   assert((await anon.rpc('list_my_login_sessions')).error,'anonymous session list allowed');
   assert((await a.from('sessions').select('*')).error,'raw auth sessions exposed');
   ok(await a.auth.signOut({scope:'others'}),'revoke other sessions');
   assert.equal((await read(a)).review_notes,'device B');
   assert((await b.rpc('list_my_login_sessions')).error,'revoked session can still list sessions');
   assert((await b.auth.refreshSession()).error,'revoked session refresh succeeded');
   assert.equal((await ok(await other.rpc('list_my_login_sessions'),'other account after revoke')).filter(r=>r.is_current).length,1);
   console.log('PASS: candidate real own session listing, anonymous/raw table denial, other-session revocation, refresh denial, independent account');
 }
}finally{
 for(const c of clients)await c.auth.signOut({scope:'local'});
 // All data is disposable. Stack teardown removes even FK-protected archived rows.
 // No hosted admin key and no API cleanup against a real account.
}
