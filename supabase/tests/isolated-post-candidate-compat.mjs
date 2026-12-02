// Full ordinary business flow after candidate policies are installed; real JWTs only.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
export async function verifyPostCandidate({admin,make,key,ok,login,fixtures,clients}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 const fixture={email:'tg-compat-'+randomUUID()+'@example.invalid',password:randomBytes(32).toString('hex')+'Aa1!'};
 fixture.id=ok(await admin.auth.admin.createUser({email:fixture.email,password:fixture.password,email_confirm:true}),'compat user').user.id;
 fixtures.push(fixture);
 const a=make(key),b=make(key);clients.push(a,b);
 await login(a,fixture);await login(b,fixture);
 const account=ok(await a.from('accounts').select('id,version').eq('is_default',true).single(),'account');
 ok(await a.from('accounts').update({initial_capital:120}).eq('id',account.id).eq('version',account.version),'account capital');
 const cycle=ok(await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'reset',p_initial_capital:100}),'cycle');
 const cycleId=cycle.id??cycle[0].id;
 const strategy=ok(await a.from('strategies').insert({name:'Compatibility strategy'}).select('id').single(),'strategy');
 const tags=ok(await a.from('mistake_tags').select('id').eq('is_active',true).limit(1),'tags');assert(tags.length);
 const tradeId=randomUUID(),payload={account_id:account.id,cycle_id:cycleId,symbol_code:'ETHUSD',direction:'long',final_net_pnl:12,initial_risk_amount:3,review_notes:'compat'};
 // Old 4-parameter RPC remains usable with a real session.
 ok(await a.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:null,p_payload:payload,p_strategy_ids:[strategy.id]}),'legacy RPC create');
 const before=ok(await b.from('trades').select('version,r_multiple').eq('id',tradeId).single(),'other device read');
 assert.equal(Number(before.r_multiple),4);
 ok(await b.rpc('save_trade_with_strategies',{p_trade_id:tradeId,p_expected_version:before.version,p_expected_strategy_ids:[strategy.id],p_strategy_ids:[strategy.id],p_payload:{review_notes:'compat new RPC'}}),'new RPC edit');
 ok(await a.from('trade_mistake_tags').insert({trade_id:tradeId,tag_id:tags[0].id}),'tag link');
 ok(await a.from('trade_stop_history').insert({trade_id:tradeId,moved_at:'2026-12-01T01:00:00Z',stop_price:2500}),'stop');
 const cash=ok(await a.from('cash_transactions').insert({account_id:account.id,cycle_id:cycleId,type:'deposit',amount:5}).select('id,version').single(),'cash deposit');
 ok(await b.from('cash_transactions').update({amount:7}).eq('id',cash.id).eq('version',cash.version),'cash update');
 assert.equal(Number(ok(await a.from('cash_transactions').select('amount').eq('id',cash.id).single(),'cash readback').amount),7);
 const path=fixture.id+'/'+tradeId+'/entry/'+randomUUID()+'.png';
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=','base64');
 ok(await a.storage.from('trade-images').upload(path,png,{contentType:'image/png'}),'image upload');
 ok(await a.from('trade_images').insert({trade_id:tradeId,storage_path:path,file_name:'compat.png'}),'image metadata');
 assert.deepEqual(Buffer.from(await ok(await b.storage.from('trade-images').download(path),'image read').arrayBuffer()),png);
 assert.equal(ok(await b.from('trade_stop_history').select('id').eq('trade_id',tradeId),'stop read').length,1);
 assert.equal(ok(await b.from('trade_strategies').select('trade_id').eq('trade_id',tradeId),'strategy read').length,1);
 assert.equal(ok(await b.from('trade_mistake_tags').select('trade_id').eq('trade_id',tradeId),'tag read').length,1);
 ok(await a.from('user_settings').update({optional_security_email:false}).eq('user_id',fixture.id),'settings update');
 const switched=ok(await a.rpc('switch_trading_cycle',{p_cycle_id:cycleId,p_capital_mode:'carry'}),'switch cycle');
 assert.equal(Number(switched.archived_cycle.ending_capital),119);
 assert.equal(Number(switched.new_cycle.initial_capital),119);
 const bSession=ok(await b.rpc('list_my_login_sessions'),'B session').find(x=>x.is_current);
 ok(await a.rpc('revoke_my_other_tradego_session',{p_session_id:bSession.session_id}),'revoke B');
 assert((await b.rpc('switch_trading_cycle',{p_cycle_id:switched.new_cycle.id,p_capital_mode:'carry'})).error,'revoked switch accepted');
 assert.equal(ok(await b.from('cash_transactions').select('id').eq('id',cash.id),'revoked cash read').length,0);
 assert.equal(ok(await a.from('trades').select('id').eq('id',tradeId),'A still valid').length,1);
 ok(await admin.storage.from('trade-images').remove([path]),'fixture cleanup');
 console.log('PASS: real post-candidate old/new RPC, account, cash, strategy/tag, stop, screenshot, settings, cycle carry and revoked switch');
}
