import {assertFinancialWorkspace} from './metrics.js';
import {workspaceSignature,reportDetailsSignature,SnapshotChangedError,readStableWorkspace} from './snapshot.js';
const captures=new WeakMap();
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const decimal=v=>typeof v==='string'&&/^[+-]?\d+(?:\.\d+)?$/.test(v);
const fail=()=>{throw new SnapshotChangedError('数据库快照格式或精度异常，未显示统计，请刷新后重试。');};
export function atomicCapture(workspace){return captures.get(workspace)??null;}
export function parseAtomicWorkspace(response,includeDetails){
 if(!object(response)||typeof response.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(response.fingerprint)||!object(response.snapshot))fail();
 const {details,...workspace}=response.snapshot;
 if(!object(workspace.account)||typeof workspace.account.id!=='string'||!decimal(workspace.account.initial_capital))fail();
 for(const key of ['cycles','trades','cash','strategies','tags'])if(!Array.isArray(workspace[key]))fail();
 for(const c of workspace.cycles)if(!object(c)||c.account_id!==workspace.account.id||!decimal(c.initial_capital)||(c.ending_capital!==null&&!decimal(c.ending_capital)))fail();
 const cycleIds=new Set(workspace.cycles.map(c=>c.id));
 for(const t of workspace.trades){
  if(!object(t)||t.account_id!==workspace.account.id||!cycleIds.has(t.cycle_id)||!decimal(t.final_net_pnl)||!Array.isArray(t.strategy_ids)||!Array.isArray(t.mistake_tag_ids))fail();
  for(const key of ['initial_risk_amount','r_multiple','open_price','close_price','quantity','initial_stop_price','final_stop_price','initial_risk_pct','planned_rr'])if(t[key]!==null&&!decimal(t[key]))fail();
 }
 for(const c of workspace.cash)if(!object(c)||c.account_id!==workspace.account.id||!cycleIds.has(c.cycle_id)||!decimal(c.amount)||c.deleted_at!==null)fail();
 workspaceSignature(workspace);
 assertFinancialWorkspace(workspace);
 if(includeDetails){
  if(!object(details))fail();
  const live=workspace.trades.filter(t=>!t.deleted_at);
  if(Object.keys(details).length!==live.length)fail();
  for(const t of live){
   if(!Object.hasOwn(details,t.id))fail();
   const d=details[t.id];
   if(!object(d)||!Array.isArray(d.stops)||!Array.isArray(d.images))fail();
   if(d.stops.some(s=>!object(s)||s.trade_id!==t.id||!decimal(s.stop_price))||d.images.some(i=>!object(i)||i.trade_id!==t.id||typeof i.storage_path!=='string'))fail();
  }
  reportDetailsSignature(details);
 }else if(details!==null)fail();
 // Details/fingerprint stay in memory, never duplicated in the offline cache.
 captures.set(workspace,{fingerprint:response.fingerprint,details});
 return workspace;
}
export function isMissingAtomicEndpoint(result){
 return result?.status===404&&result.error?.code==='PGRST202'&&String(result.error.message).includes('public.my_tradego_workspace_snapshot');
}
export async function readWorkspaceFromSources({rpc,legacy,includeDetails=false,requireAtomic=false}){
 const result=await rpc(includeDetails);
 if(!result.error)return parseAtomicWorkspace(result.data,includeDetails);
 if(isMissingAtomicEndpoint(result)){
  if(requireAtomic)throw new SnapshotChangedError('原子快照接口已变化，请重新加载数据。');
  const workspace=await readStableWorkspace(legacy);
  assertFinancialWorkspace(workspace);
  return workspace;
 }
 // Authorization and validation failures are never treated as a missing RPC.
 if(result.status===401||result.status===403||result.error.code==='42501')throw new SnapshotChangedError('当前会话无权读取交易快照，请重新登录。');
 throw result.error;
}
export function assertSameAtomicCapture(before,after){
 const a=atomicCapture(before),b=atomicCapture(after);
 if(!a&&!b)return false;
 if(!a||!b||a.fingerprint!==b.fingerprint)throw new SnapshotChangedError('生成期间云端数据已变化，请重新生成 PDF。');
 return true;
}
