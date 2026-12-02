import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {uploadQueuedImageWithClient} from '../../web/src/queued-image-upload.js';
import {persistAttachedTrade,persistImageAddition,syncAttachedTrade,withAttachmentRemoval} from '../../web/src/attachment-queue.js';
import {offlineStore,syncQueuedTrades} from '../../web/src/offline.js';
export async function verifyAttachmentLifecycle({admin,make,key,ok,login,fixtures,clients,other}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 const fixture={email:'tg-attachments-'+randomUUID()+'@example.invalid',password:randomBytes(32).toString('hex')+'Aa1!'};
 fixture.id=ok(await admin.auth.admin.createUser({email:fixture.email,password:fixture.password,email_confirm:true}),'attachment user').user.id;fixtures.push(fixture);
 const a=make(key),b=make(key);clients.push(a,b);await login(a,fixture);await login(b,fixture);
 const account=ok(await a.from('accounts').select('id').eq('is_default',true).single(),'account');
 const cycle=ok(await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'reset',p_initial_capital:100}),'cycle');
 const cycleId=cycle.id??cycle[0].id;
 const tradeId=randomUUID(),payload={account_id:account.id,cycle_id:cycleId,symbol_code:'XAUUSD',direction:'long',final_net_pnl:'1.23'};
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=','base64');
 const items=Array.from({length:15},(_,i)=>({id:randomUUID(),stage:['entry','position','exit','other'][i%4],file:new File([png],'image-'+i+'.png',{type:'image/png'})}));
 const storage={};Object.defineProperties(storage,{getItem:{value:k=>storage[k]??null},setItem:{value:(k,v)=>{storage[k]=v;}},removeItem:{value:k=>delete storage[k]}});
 const store=offlineStore(storage,fixture.id),bundles=new Map(),binary={put:async x=>bundles.set(x.id,x),list:async()=>[...bundles.values()],get:async id=>bundles.get(id),remove:async id=>bundles.delete(id)};
 await persistAttachedTrade(store,binary,{id:tradeId,queuedAt:new Date().toISOString(),payload,strategyIds:[]},items);
 const save=async entry=>{
  const row=ok(await a.from('trades').select('id').eq('id',entry.id).maybeSingle(),'find trade');
  if(!row)ok(await a.rpc('save_trade_with_strategies',{p_trade_id:entry.id,p_expected_version:null,p_expected_strategy_ids:[],p_payload:entry.payload,p_strategy_ids:[]}),'save trade');
 };
 const path=item=>fixture.id+'/'+tradeId+'/'+item.stage+'/'+item.id+'.png';
 let interrupted=true;
 const write=entry=>syncAttachedTrade({entry,binary,guard:()=>{},writeTrade:save,writeImage:async(id,item)=>{
  if(interrupted&&item.id===items[3].id){
   // Real object committed; simulated interruption before metadata write.
   ok(await a.storage.from('trade-images').upload(path(item),item.file,{contentType:'image/png',upsert:false}),'pre-interruption object');
   throw Error('simulated connection loss');
  }
  await uploadQueuedImageWithClient(a,fixture.id,id,item);
 }});
 const wrapped=withAttachmentRemoval(store,binary);
 assert.equal((await syncQueuedTrades(wrapped,write)).size,1);
 assert.equal(store.list().length,1);assert.equal(bundles.size,1);
 assert.equal(ok(await b.from('trade_images').select('id').eq('trade_id',tradeId),'partial rows').length,3);
 interrupted=false;assert.equal((await syncQueuedTrades(wrapped,write)).size,0);
 assert.equal(store.list().length,0);assert.equal(bundles.size,0);
 const metadata=ok(await b.from('trade_images').select('id,storage_path,file_name,size_bytes').eq('trade_id',tradeId),'all images');
 assert.equal(metadata.length,15);assert.equal(new Set(metadata.map(i=>i.storage_path)).size,15);
 for(const row of metadata){
  assert.equal(row.size_bytes,png.length);
  assert.deepEqual(Buffer.from(await ok(await b.storage.from('trade-images').download(row.storage_path),'read device B').arrayBuffer()),png);
 }
 // Replaying confirmed metadata after response loss must be idempotent.
 await uploadQueuedImageWithClient(b,fixture.id,tradeId,items[0]);
 assert.equal(ok(await a.from('trade_images').select('id').eq('trade_id',tradeId),'replay count').length,15);
 const conflicting={...items[0],file:new File([Buffer.from(png).fill(0)],items[0].file.name,{type:'image/png'})};
 await assert.rejects(()=>uploadQueuedImageWithClient(a,fixture.id,tradeId,conflicting),/内容不同/);
 assert((await other.storage.from('trade-images').download(path(items[0]))).error,'foreign image read allowed');
 assert.equal(ok(await other.from('trade_images').select('id').eq('trade_id',tradeId),'foreign rows').length,0);
 const extra={id:randomUUID(),stage:'other',file:new File([png],'detail.png',{type:'image/png'})};
 await persistImageAddition(store,binary,{...payload,id:tradeId},[extra],randomUUID());
 assert.equal((await syncQueuedTrades(wrapped,entry=>syncAttachedTrade({entry,binary,guard:()=>{},verifyTrade:async id=>assert.equal(id,tradeId),writeTrade:async()=>assert.fail('detail created trade'),writeImage:(id,item)=>uploadQueuedImageWithClient(b,fixture.id,id,item)}))).size,0);
 assert.equal(ok(await a.from('trade_images').select('id').eq('trade_id',tradeId),'detail total').length,16);
 assert.equal(ok(await a.from('trades').select('id').eq('cycle_id',cycleId),'no duplicate trade').length,1);
 assert.equal(ok(await b.rpc('my_tradego_workspace_snapshot',{p_include_details:true}),'snapshot').snapshot.details[tradeId].images.length,16);
 console.log('PASS: actual isolated Storage 16 images, interrupted object recovery, exact bytes, idempotency, collision denial, two sessions, foreign denial, detail addition');
}
