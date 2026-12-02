// Local-only worker acceptance. No actual user file deletion, no final row DELETE.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function verifyDurableCleanup({a,admin,other,anon,fixture,account,payload,ok,make,key,login,clients}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 // Prior fixture cycle has been archived. Use a fresh cycle.
 const cycle=ok(await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'reset',p_initial_capital:100}),'fresh cleanup cycle');
 const cycleId=cycle.id??cycle[0].id;
 const tradeId=randomUUID(),unrelatedId=randomUUID(),data={...payload,cycle_id:cycleId};
 for(const id of [tradeId,unrelatedId])ok(await a.rpc('save_trade_with_strategies',{p_trade_id:id,p_expected_version:null,p_payload:data,p_strategy_ids:[]}),'fixture create');
 const path=()=>fixture.id+'/'+tradeId+'/entry/'+randomUUID()+'.png';
 const linked=path(),orphan=path(),late=path(),unrelated=fixture.id+'/'+unrelatedId+'/entry/'+randomUUID()+'.png';
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=','base64');
 const bucket=a.storage.from('trade-images'),worker=admin.storage.from('trade-images');
 for(const p of [linked,orphan,unrelated])ok(await bucket.upload(p,png,{contentType:'image/png'}),'upload fixture');
 ok(await a.from('trade_images').insert({trade_id:tradeId,storage_path:linked,file_name:'fixture.png'}),'metadata');
 ok(await a.from('trades').update({deleted_at:new Date().toISOString()}).eq('id',tradeId),'recycle');
 const row=ok(await a.from('trades').select('version').eq('id',tradeId).single(),'version');
 const args={p_trade_id:tradeId,p_expected_version:row.version,p_confirm:'PERMANENT_DELETE'};
 assert((await a.rpc('lock_my_trade_cleanup',{...args,p_confirm:'NO'})).error);
 assert((await other.rpc('lock_my_trade_cleanup',args)).error);
 assert((await anon.rpc('lock_my_trade_cleanup',args)).error);
 assert((await a.rpc('lock_my_trade_cleanup',{...args,p_expected_version:row.version-1})).error);
 const second=make(key);clients.push(second);await login(second,fixture);
 const locked=await Promise.all([a.rpc('lock_my_trade_cleanup',args),second.rpc('lock_my_trade_cleanup',args)]);
 for(const result of locked)assert.equal(ok(result,'concurrent lock').state,'locked');
 assert.equal((await a.from('trades').update({deleted_at:null}).eq('id',tradeId)).error!=null,true,'restore accepted');
 assert((await second.rpc('archive_trading_cycle',{p_cycle_id:cycleId})).error,'archive accepted');
 assert((await second.storage.from('trade-images').upload(late,png,{contentType:'image/png'})).error,'late upload accepted');
 assert((await second.from('trade_images').insert({trade_id:unrelatedId,storage_path:orphan,file_name:'wrong.png'})).error,'cross-trade path accepted');
 assert((await second.from('trade_images').delete().eq('storage_path',linked)).error,'linked metadata deletion accepted');
 assert((await a.rpc('claim_trade_cleanup',{p_trade_id:tradeId})).error,'client worker claim');
 const claims=await Promise.all([admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId}),admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId})]);
 const plans=claims.map(r=>ok(r,'parallel claim')).filter(Boolean);
 assert.equal(plans.length,1,'multiple worker leases');
 const first=plans[0];assert.deepEqual([...first.paths].sort(),[linked,orphan].sort());
 // Simulate interruption after only one file has been removed.
 ok(await worker.remove([linked]),'first object');
 assert.equal(ok(await admin.rpc('finish_trade_cleanup',{p_trade_id:tradeId,p_token:first.lease_token,p_success:true}),'incomplete readback'),'retry');
 const retry=ok(await admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId}),'retry claim');
 assert.equal(retry.attempt,2);assert.deepEqual(retry.paths,[orphan]);
 assert((await admin.rpc('finish_trade_cleanup',{p_trade_id:tradeId,p_token:first.lease_token,p_success:true})).error,'stale lease acknowledged');
 ok(await worker.remove(retry.paths),'retry remaining objects');
 assert.equal(ok(await admin.rpc('finish_trade_cleanup',{p_trade_id:tradeId,p_token:retry.lease_token,p_success:true}),'verified readback'),'verified');
 assert.equal(ok(await admin.rpc('claim_trade_cleanup',{p_trade_id:tradeId}),'no repeated verified claim'),null);
 assert((await bucket.download(linked)).error);assert((await bucket.download(orphan)).error);
 assert.deepEqual(Buffer.from(await ok(await bucket.download(unrelated),'unrelated preserved').arrayBuffer()),png);
 assert.equal(ok(await a.from('trades').select('id').eq('id',tradeId).single(),'locked trade retained').id,tradeId);
 assert((await a.from('trades').delete().eq('id',tradeId)).error,'final delete allowed');
 assert((await a.from('trades').update({deleted_at:null}).eq('id',tradeId)).error,'restore after image loss');
 assert((await a.rpc('archive_trading_cycle',{p_cycle_id:cycleId})).error,'archive after cleanup without finalization');
 ok(await worker.remove([unrelated]),'cleanup unrelated fixture');
 console.log('PASS: concurrent durable cleanup lock, restore/archive/upload/metadata protection, single lease, partial failure retry, stale lease rejection and verified screenshot cleanup');
}
