import { tradePriceMovement } from "../src/trade-price-movement.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineStore, syncQueuedTrades, normalizeQueuedTrade } from '../src/offline.js';
import { strategyIdsOf, strategyBreakdown, symbolBreakdown, tradeStatistics } from '../src/analytics.js';

function memoryStorage() {
  const entries = {};
  Object.defineProperties(entries, {
    getItem: { value: key => entries[key] ?? null },
    setItem: { value: (key, value) => { entries[key] = value; } },
    removeItem: { value: key => { delete entries[key]; } },
  });
  return entries;
}

const entry = id => ({ id, queuedAt: '2026-12-01T15:00:00Z', payload: { symbol_code:'XAUUSD', final_net_pnl:'25.00' } });

test('queue persists independently per account and snapshot excludes trading history', () => {
  const storage = memoryStorage();
  const first = offlineStore(storage, 'owner');
  first.saveSnapshot({ account:{id:'a'}, cycles:[], strategies:[], trades:[{id:'sensitive'}] });
  first.put(entry('id-1'));
  const reopened = offlineStore(storage, 'owner');
  assert.deepEqual(reopened.list(), [entry('id-1')]);
  assert.deepEqual(reopened.snapshot(), {account:{id:'a'},cycles:[],strategies:[]});
  assert.deepEqual(offlineStore(storage, 'other').list(), []);
  assert.equal(offlineStore(storage, 'other').snapshot(), null);
  first.clearSnapshot();
  assert.deepEqual(reopened.list(), [entry('id-1')]);
});

test('unconfirmed rows survive interruption and preserve their UUID on retry', async () => {
  const store = offlineStore(memoryStorage(), 'owner');
  store.put(entry('id-1'));
  store.put(entry('id-2'));
  const server = new Set();
  const failures = await syncQueuedTrades(store, async row => {
    server.add(row.id);
    if (row.id === 'id-1') throw new Error('lost response');
  });
  assert.equal(failures.get('id-1'), 'lost response');
  assert.deepEqual(store.list(), [entry('id-1')]);
  assert.deepEqual(await syncQueuedTrades(store, async row => { server.add(row.id); }), new Map());
  assert.equal(server.size, 2);
  assert.deepEqual(store.list(), []);
});

const stratA = '00000000-0000-4000-8000-000000000001';
const stratB = '00000000-0000-4000-8000-000000000002';

test('legacy queue maps a single strategy without mutating the persisted entry', () => {
  const old = entry('old');
  old.payload.strategy_id = stratA;
  const normalized = normalizeQueuedTrade(old);
  assert.deepEqual(normalized.strategyIds, [stratA]);
  assert.equal(normalized.id, old.id);
  assert.equal(Object.hasOwn(normalized.payload, 'strategy_id'), false);
  assert.equal(old.payload.strategy_id, stratA);
  assert.deepEqual(normalizeQueuedTrade(entry('none')).strategyIds, []);
});

test('modern array is authoritative even when empty, and supports multiple strategies', () => {
  const old = entry('new');
  old.payload.strategy_id = stratA;
  assert.deepEqual(normalizeQueuedTrade({...old, strategyIds: []}).strategyIds, []);
  assert.deepEqual(normalizeQueuedTrade({...old, strategyIds: [stratA, stratB]}).strategyIds, [stratA, stratB]);
  assert.throws(() => normalizeQueuedTrade({...old, strategyIds: [stratA, stratA]}));
  assert.throws(() => normalizeQueuedTrade({...old, strategyIds: null}));
});

test('malformed legacy strategy is retained when normalization fails', async () => {
  const store = offlineStore(memoryStorage(), 'owner');
  const old = entry('invalid');
  old.payload.strategy_id = 'not-a-uuid';
  store.put(old);
  const failures = await syncQueuedTrades(store, async row => { normalizeQueuedTrade(row); });
  assert.equal(failures.size, 1);
  assert.deepEqual(store.list(), [old]);
});

test('strategy analytics uses links exclusively and counts shared trades once per strategy', () => {
  assert.deepEqual(strategyIdsOf({strategy_id: stratA}), []);
  assert.deepEqual(strategyIdsOf({strategy_id: stratA, strategy_ids: []}), []);
  assert.deepEqual(strategyIdsOf({strategy_ids: [stratA, stratB, stratA]}), [stratA, stratB]);
  const trade = {id:'t', final_net_pnl:25, closed_at:'2026-12-01T00:00:00Z', created_at:'2026-12-01T00:00:00Z', strategy_ids:[stratA,stratB]};
  const groups = strategyBreakdown([trade, {...trade,id:'removed',deleted_at:'2026-12-01T01:00:00Z'}],
    [{id:stratA,name:'A'},{id:stratB,name:'B',is_active:false}]);
  assert.equal(groups.length, 2);
  assert.ok(groups.every(g => g.count === 1 && g.net === 25));
  assert.equal(groups.find(g => g.id === stratB).inactive, true);
});


test('payoff ratio is average win divided by average loss, not profit factor', () => {
  const rows = [30, 10, -10, 0].map((final_net_pnl,i)=>({id:String(i), final_net_pnl, symbol_code:i===2?'BTCUSD':'XAUUSD', created_at:'2026-12-01T00:00:00Z'}));
  const result = tradeStatistics(rows);
  assert.equal(result.averageWin,20);
  assert.equal(result.averageLoss,10);
  assert.equal(result.payoffRatio,2);
  assert.equal(result.profitFactor,4);
  assert.equal(result.expectancy,7.5);
  assert.equal(result.drawdown,10);
  assert.equal(result.breakeven,1);
  assert.equal(tradeStatistics(rows.slice(0,2)).payoffRatio,null);
  assert.equal(tradeStatistics([]).payoffRatio,null);
  const groups = symbolBreakdown([...rows,{...rows[0],deleted_at:'2026-12-02T00:00:00Z'}]);
  assert.equal(groups.reduce((n,g)=>n+g.count,0),4);
  assert.equal(groups.reduce((n,g)=>n+g.net,0),30);
  assert.equal(groups.find(g=>g.symbol==='BTCUSD').net,-10);
});


import { reviewPayload, reviewBreakdown } from '../src/review.js';
test('review values preserve false and null and tag counts do not double count', () => {
  const form=new FormData();
  form.set('entry_reason','  signal  ');form.set('review_status','reviewed');
  form.set('followed_plan','true');form.set('chased','false');form.set('early_exit','');
  assert.deepEqual(reviewPayload(form),{entry_reason:'signal',followed_plan:true,early_exit:null,chased:false,review_status:'reviewed'});
  const r=reviewBreakdown([{review_status:'reviewed',followed_plan:true,chased:false,emotion_before:'平静',mistake_tag_ids:['a','a']},{followed_plan:false},{deleted_at:'now',followed_plan:true}], [{id:'a',name:'测试标签'}]);
  assert.deepEqual(r.discipline.find(x=>x.key==='followed_plan'),{key:'followed_plan',label:'遵守交易计划',yes:1,no:1,unknown:0});
  assert.equal(r.discipline.find(x=>x.key==='chased').no,1);
  assert.equal(r.discipline.find(x=>x.key==='chased').unknown,1);
  assert.equal(r.tags[0].count,1);
  assert.equal(r.statuses.find(x=>x.label==='未设置').count,1);
  assert.throws(()=>reviewPayload(new Map([['followed_plan','bad']])));
});

import { stopTimeline,stopPayload } from '../src/stop-history.js';
test('stop history chronological display is separate from initial risk',()=>{
  const rows=[{id:'b',moved_at:'2026-12-01T02:00:00Z',stop_price:2510},{id:'a',moved_at:'2026-12-01T01:00:00Z',stop_price:2505}];
  assert.deepEqual(stopTimeline(rows,2500).map(x=>[x.previous,x.stop_price]),[[2500,2505],[2505,2510]]);
  assert.equal(stopTimeline(rows,null)[0].previous,null);
  assert.equal(rows[0].id,'b');
  assert.deepEqual(stopPayload('2505','2026-12-01T12:00',' note '),{stop_price:'2505',moved_at:'2026-12-01T10:00:00.000Z',note:'note'});
  assert.throws(()=>stopPayload('0','2026-12-01T12:00',''));
});

test('manual synced snapshot cleanup never deletes queues, auth, other account or unrelated keys',()=>{
 const storage=memoryStorage(),first=offlineStore(storage,'owner'),other=offlineStore(storage,'other');
 first.saveSnapshot({account:{id:'a'},cycles:[],strategies:[]});other.saveSnapshot({account:{id:'b'},cycles:[],strategies:[]});
 storage.setItem('sb-auth-token','fixture');storage.setItem('image-pending','fixture');
 first.put(entry('pending'));
 assert.throws(()=>first.clearSyncedSnapshot(),/待同步/);
 assert.ok(first.snapshot());assert.equal(first.list().length,1);
 first.remove('pending');
 assert.equal(first.clearSyncedSnapshot(),true);
 assert.equal(first.snapshot(),null);assert.equal(first.clearSyncedSnapshot(),false);
 assert.ok(other.snapshot());assert.equal(storage.getItem('sb-auth-token'),'fixture');assert.equal(storage.getItem('image-pending'),'fixture');
});

import {persistAttachedTrade,reconcileAttachedTrades,syncAttachedTrade,withAttachmentRemoval} from '../src/attachment-queue.js';
test('submitted attachment bundles recover missing marker and retry same trade and image IDs',async()=>{
 const store=offlineStore(memoryStorage(),'owner'),bundles=new Map();
 const binary={put:async b=>bundles.set(b.id,structuredClone(b)),list:async()=>[...bundles.values()],get:async id=>bundles.get(id),remove:async id=>bundles.delete(id)};
 const e=entry('attached'),items=Array.from({length:35},(_,i)=>({id:'image-'+i,stage:'entry',file:new Blob(['test'])}));
 await persistAttachedTrade({...store,put:()=>{throw Error('quota');}},binary,e,items);
 assert.equal(store.list().length,0);
 await reconcileAttachedTrades(store,binary);assert.equal(store.list()[0].attachmentIds.length,35);
 const trades=new Set(),uploaded=new Set();
 let fail=true;
 const write=row=>syncAttachedTrade({entry:row,binary,guard:()=>{},writeTrade:async e=>trades.add(e.id),writeImage:async(id,img)=>{uploaded.add(img.id);if(img.id==='image-17'&&fail)throw Error('lost response');}});
 const wrapped=withAttachmentRemoval(store,binary);
 assert.equal((await syncQueuedTrades(wrapped,write)).size,1);assert.equal(bundles.size,1);assert.equal(store.list().length,1);
 fail=false;assert.equal((await syncQueuedTrades(wrapped,write)).size,0);
 assert.equal(trades.size,1);assert.equal(uploaded.size,35);assert.equal(bundles.size,0);assert.equal(store.list().length,0);
});
test('missing binary bundle fails before any cloud trade write',async()=>{
 await assert.rejects(()=>syncAttachedTrade({entry:{...entry('missing'),attachmentIds:['x']},binary:{get:async()=>null},guard:()=>{},writeTrade:async()=>assert.fail('trade written'),writeImage:async()=>assert.fail('image written')}),/截图缺失/);
});

import {persistImageAddition} from '../src/attachment-queue.js';
test('detail screenshot task never creates a second trade and retains failures',async()=>{
 const store=offlineStore(memoryStorage(),'owner'),bundles=new Map();
 const binary={put:async b=>bundles.set(b.id,structuredClone(b)),list:async()=>[...bundles.values()],get:async id=>bundles.get(id),remove:async id=>bundles.delete(id)};
 const trade={id:'original',cycle_id:'c',symbol_code:'BTCUSD',final_net_pnl:'20.00'};
 await persistImageAddition(store,binary,trade,[{id:'img',stage:'exit',file:new Blob(['image'])}],'task');
 const row=store.list()[0];assert.equal(row.attachmentOnly,true);assert.equal(row.tradeId,'original');
 const write=(verify)=>syncAttachedTrade({entry:row,binary,guard:()=>{},verifyTrade:verify,writeTrade:async()=>assert.fail('duplicate trade'),writeImage:async(id,item)=>{assert.equal(id,'original');assert.equal(item.id,'img');}});
 assert.equal((await syncQueuedTrades(withAttachmentRemoval(store,binary),()=>write(async()=>{throw Error('archived');}))).size,1);
 assert.equal(bundles.size,1);assert.equal(store.list().length,1);
 assert.equal((await syncQueuedTrades(withAttachmentRemoval(store,binary),()=>write(async id=>assert.equal(id,'original')))).size,0);
 assert.equal(bundles.size,0);assert.equal(store.list().length,0);
});

import {submitCleanup,cleanupStatusText,validCleanupJob} from '../src/cleanup-status.js';
test('lost cleanup acknowledgement resolved by read-only status without repeating destructive request',async()=>{
 const trade={id:'t',cycle_id:'c'},job={trade_id:'t',cycle_id:'c',state:'locked'};
 let attempts=0;
 const accepted=await submitCleanup({trade,lock:async()=>{attempts++;throw Error('lost response');},status:async()=>({jobs:[job]})});
 assert.equal(accepted,job);assert.equal(attempts,1);
 assert.equal(cleanupStatusText(accepted),'等待清理');
 assert.equal(validCleanupJob({...job,cycle_id:'other'},'t','c'),false);
 await assert.rejects(()=>submitCleanup({trade,lock:async()=>{attempts++;throw Error('offline');},status:async()=>({jobs:[{...job,cycle_id:'other'}]})}),/尚未确认/);
 assert.equal(attempts,2);
 assert.match(cleanupStatusText({state:'completed'}),/残留复查/);
});

test('trade price movement uses execution direction and the symbol point size', () => {
  const gold = {symbol_code:'XAUUSD',open_price:'2642.75',close_price:'2637.42'};
  assert.deepEqual(tradePriceMovement({...gold,direction:'short'}),{difference:'+5.33',points:'+533'});
  assert.deepEqual(tradePriceMovement({...gold,direction:'long'}),{difference:'-5.33',points:'-533'});
  assert.deepEqual(tradePriceMovement({symbol_code:'BTCUSD',direction:'long',open_price:'80000.09',close_price:'80000.10'}),{difference:'+0.01',points:'+1'});
  assert.deepEqual(tradePriceMovement({symbol_code:'ETHUSD',direction:'long',open_price:'2800.1',close_price:'2800.1'}),{difference:'0.0',points:'0'});
  assert.deepEqual(tradePriceMovement({symbol_code:'ETHUSD',direction:'long',open_price:'2800.1',close_price:'2800.3'}),{difference:'+0.2',points:'+2'});
  assert.equal(tradePriceMovement({...gold,direction:'short',close_price:null}),null);
});
