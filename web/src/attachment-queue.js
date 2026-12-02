// Binary data belongs in IndexedDB, not base64/localStorage.
// Only user-submitted completed trades are persisted. Selection before Save is memory-only.
const dbName='tradego2-submitted-attachments-v1';
let opening;
function database(){
 if(!opening)opening=new Promise((resolve,reject)=>{
  const req=indexedDB.open(dbName,1);
  req.onupgradeneeded=()=>{
   const store=req.result.createObjectStore('bundles',{keyPath:['userId','id']});
   store.createIndex('user','userId');
  };
  req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=null;};resolve(db);};
  req.onerror=()=>reject(req.error??Error('无法打开本地截图队列。'));
  req.onblocked=()=>reject(Error('本地截图队列正在升级，请关闭其他页面后重试。'));
 }).catch(error=>{opening=null;throw error;});
 return opening;
}
async function operation(mode,action){
 const db=await database();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('bundles',mode);
  const request=action(tx.objectStore('bundles'));
  tx.oncomplete=()=>resolve(request.result);
  tx.onabort=()=>reject(tx.error??Error('本地截图队列事务未完成。'));
  tx.onerror=()=>reject(tx.error??request.error??Error('本地截图队列写入失败。'));
 });
}
export const attachmentStore=userId=>({
 list:()=>operation('readonly',s=>s.index('user').getAll(userId)),
 get:id=>operation('readonly',s=>s.get([userId,id])),
 put:bundle=>operation('readwrite',s=>s.add({...bundle,userId})),
 remove:id=>operation('readwrite',s=>s.delete([userId,id])),
});
// The durable bundle is committed first. A crash before the localStorage
// marker is created is recoverable on refresh. Do not create a second trade.
export async function persistAttachedTrade(store,binary,entry,items){
 const marker={...entry,attachmentIds:items.map(i=>i.id)};
 await binary.put({id:entry.id,entry:marker,items});
 try{store.put(marker);}catch{/* durable bundle remains; reconcile on next refresh */}
 return marker;
}
export async function reconcileAttachedTrades(store,binary){
 for(const bundle of await binary.list()){
  const existing=store.list().find(t=>t.id===bundle.id);
  if(!existing)store.put(bundle.entry);
  else if(JSON.stringify(existing.attachmentIds)!==JSON.stringify(bundle.entry.attachmentIds))throw Error('本地截图队列不一致，未删除任何数据。');
 }
}
// Detail additions use a separate task UUID, not a new trade UUID.
export async function persistImageAddition(store,binary,trade,items,taskId){
 if(!items.length)throw Error('请选择截图。');
 return persistAttachedTrade(store,binary,{id:taskId,tradeId:trade.id,attachmentOnly:true,queuedAt:new Date().toISOString(),payload:{symbol_code:trade.symbol_code,final_net_pnl:trade.final_net_pnl,cycle_id:trade.cycle_id}},items);
}
// Serialize queue marker/bundle changes across tabs where Web Locks is available.
// RLS and fixed IDs remain the server safety boundary on older browsers.
export function withAttachmentLock(userId,action){
 return globalThis.navigator?.locks?globalThis.navigator.locks.request('tradego2-attachment:'+userId,action):action();
}
export async function syncAttachedTrade({entry,binary,writeTrade,writeImage,guard,verifyTrade}){
 guard();
 if(!entry.attachmentIds?.length){if(entry.attachmentOnly)throw Error('截图补充任务缺少图片。');await writeTrade(entry);return;}
 const bundle=await binary.get(entry.id);
 if(!bundle||JSON.stringify(bundle.entry)!==JSON.stringify(entry)||JSON.stringify(bundle.items.map(i=>i.id))!==JSON.stringify(entry.attachmentIds))
  throw Error('待同步截图缺失或队列不一致，交易任务已保留。');
 const target=entry.attachmentOnly?entry.tradeId:entry.id;
 if(!target)throw Error('截图任务缺少关联交易。');
 if(entry.attachmentOnly){if(!verifyTrade)throw Error('无法校验关联交易。');await verifyTrade(target,entry);}
 else await writeTrade(entry);
 for(const item of bundle.items){guard();await writeImage(target,item);}
 guard();
}
export function withAttachmentRemoval(store,binary){
 return {...store,remove:async id=>{
  // If interrupted before removing the binary bundle, it will be re-indexed
  // and the identical trade/image UUIDs retried. Never discard blobs first.
  const marker=store.list().find(t=>t.id===id);
  store.remove(id);
  try{await binary.remove(id);}catch(error){if(marker)store.put(marker);throw error;}
 }};
}
