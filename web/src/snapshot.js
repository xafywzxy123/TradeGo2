// Bounded read consistency checks. These are NOT a database transaction snapshot.
// Compare complete values, not just version counters: links can change independently.
export class SnapshotChangedError extends Error {
 constructor(message='云端数据正在变化，无法确认统计一致性，请刷新后重试。'){
  super(message);this.name='SnapshotChangedError';
 }
}
const cmp=(a,b)=>a<b?-1:a>b?1:0;
function normalized(value,key=''){
 if(Array.isArray(value)){
  const items=value.map(v=>normalized(v));
  if(key==='strategy_ids'||key==='mistake_tag_ids')return items.sort(cmp);
  return items;
 }
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort(cmp).map(k=>[k,normalized(value[k],k)]));
 return value;
}
function rowsById(rows){
 const ids=new Set();
 for(const row of rows){
  if(typeof row?.id!=='string'||!row.id||ids.has(row.id))throw new SnapshotChangedError('云端分页结果存在缺失或重复记录，未显示统计，请刷新后重试。');
  ids.add(row.id);
 }
 return [...rows].sort((a,b)=>cmp(a.id,b.id)).map(row=>normalized(row));
}
export function workspaceSignature(ws){
 return JSON.stringify({account:normalized(ws.account),cycles:rowsById(ws.cycles),trades:rowsById(ws.trades),cash:rowsById(ws.cash),strategies:rowsById(ws.strategies),tags:rowsById(ws.tags)});
}
export async function readStableWorkspace(read){
 let prior=null;
 for(let i=0;i<3;i++){
  const ws=await read();
  let sig;
  try{sig=workspaceSignature(ws);}catch(error){
   if(!(error instanceof SnapshotChangedError))throw error;
   prior=null;continue;
  }
  if(prior===sig)return ws;
  prior=sig;
 }
 throw new SnapshotChangedError();
}
export function reportDetailsSignature(details){
 return JSON.stringify(Object.keys(details).sort(cmp).map(id=>[id,rowsById(details[id].stops),rowsById(details[id].images)]));
}
export function assertReportSnapshot(before,after,beforeDetails,afterDetails){
 if(workspaceSignature(before)!==workspaceSignature(after)||reportDetailsSignature(beforeDetails)!==reportDetailsSignature(afterDetails))
  throw new SnapshotChangedError('生成期间云端数据已变化，请重新生成 PDF。');
}
export function strategySaveArgs(payload,original,strategyIds,tradeId){
 if(original&&!Array.isArray(original.strategy_ids))throw new SnapshotChangedError('缺少原策略关联，请刷新后重试。');
 return {p_trade_id:tradeId,p_expected_version:original?.version??null,p_expected_strategy_ids:original?[...original.strategy_ids]:[],p_payload:payload,p_strategy_ids:strategyIds};
}
