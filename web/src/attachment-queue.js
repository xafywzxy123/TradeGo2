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
export async function syncAttachedTrade({entry,binary,writeTrade,writeImage,guard}){
 guard();
 if(!entry.attachmentIds?.length){await writeTrade(entry);return;}
 const bundle=await binary.get(entry.id);
 if(!bundle||JSON.stringify(bundle.entry)!==JSON.stringify(entry)||JSON.stringify(bundle.items.map(i=>i.id))!==JSON.stringify(entry.attachmentIds))
  throw Error('待同步截图缺失或队列不一致，交易任务已保留。');
 await writeTrade(entry);
 for(const item of bundle.items){guard();await writeImage(entry.id,item);}
 guard();
}
export function withAttachmentRemoval(store,binary){
 return {...store,remove:async id=>{
  // If interrupted before removing the binary bundle, it will be re-indexed
  // and the identical trade/image UUIDs retried. Never discard blobs first.
  store.remove(id);
  await binary.remove(id);
 }};
}
