import {workspaceSignature,reportDetailsSignature} from './snapshot.js';
const prefix='TradeGo-report-source-v1:';
const allowedStages=['entry','exit','other','position'];
const validId=value=>typeof value==='string'&&value.length>0&&value.length<=128;
const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value);
const validRevision=value=>typeof value==='string'&&/^report(?:-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.pdf$/.test(value);
function normalizeScope(scope){
 if(!scope||!['cycle','date','all'].includes(scope.kind)||!Array.isArray(scope.stages)||scope.stages.some(s=>!allowedStages.includes(s)))throw Error('报告范围无效');
 const stages=[...new Set(scope.stages)].sort();
 if(scope.kind==='cycle'){
  if(!validId(scope.cycleId)||!validRevision(scope.revision))throw Error('报告周期版本无效');
  return {kind:'cycle',cycleId:scope.cycleId,revision:scope.revision,stages};
 }
 if(scope.kind==='date'){
  if(!validDay(scope.start)||!validDay(scope.end)||scope.start>scope.end)throw Error('报告日期无效');
  return {kind:'date',start:scope.start,end:scope.end,stages};
 }
 return {kind:'all',stages};
}
export async function makeReportSource(workspace,details,scope){
 const normalized=normalizeScope(scope);
 const value=JSON.stringify([normalized,workspaceSignature(workspace),reportDetailsSignature(details)]);
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
 return {scope:normalized,fingerprint:Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')};
}
export function encodeReportSource(source){
 if(!source||!/^([0-9a-f]{64})$/.test(source.fingerprint??''))throw Error('报告指纹无效');
 return prefix+JSON.stringify({scope:normalizeScope(source.scope),fingerprint:source.fingerprint});
}
export function decodeReportSource(subject){
 if(typeof subject!=='string'||!subject.startsWith(prefix)||subject.length>1024)return null;
 try{
  const value=JSON.parse(subject.slice(prefix.length));
  if(typeof value.fingerprint!=='string'||!/^[0-9a-f]{64}$/.test(value.fingerprint))return null;
  return {scope:normalizeScope(value.scope),fingerprint:value.fingerprint};
 }catch{return null;}
}
// Metadata is a change detector, not a signature, an authorization token or proof
// of PDF integrity. The entire workspace is included conservatively; unrelated
// changes may mark a cycle report stale.
export function reportSourceStatus(stored,current){
 if(!stored||!current)return 'unknown';
 if(JSON.stringify(stored.scope)!==JSON.stringify(current.scope)||stored.fingerprint!==current.fingerprint)return 'stale';
 return 'matched';
}
export const sourceStatusText=status=>({matched:'数据指纹匹配（截至核验时）',stale:'数据已变化，报告已过时，请重新生成',unknown:'报告来源无法核验，请重新生成'}[status]??'报告来源无法核验');
