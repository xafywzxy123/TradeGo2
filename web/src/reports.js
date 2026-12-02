import { strategyNamesOf, tradeDay } from './analytics.js';
import { client, unwrap, readStopHistory, readWorkspace } from './data.js';
import {readImages,imageStage} from './images.js';
import {assertReportSnapshot,reportDetailsSignature} from './snapshot.js';
import { serverInput } from './metrics.js';
import {makeReportSource,reportSourceStatus} from './report-source.js';
import {atomicCapture,assertSameAtomicCapture} from './atomic-workspace.js';
import {reportObjectFingerprint,guardedReportWrite,withReportLock} from './report-publication.js';
import {readPublicationState,captureManagedBaseline,publishManagedReport,readManagedReport} from './managed-report.js';

export function reportTrades(workspace, scope, cycleId, start, end) {
  return workspace.trades.filter(trade => {
    if (trade.deleted_at) return false;
    if (scope === 'cycle') return trade.cycle_id === cycleId;
    if (scope === 'date') {
      const day = tradeDay(trade);
      return Boolean(day && day >= start && day <= end);
    }
    return true;
  });
}

// Capture attachment metadata and stop history once; the renderer must not
// silently fetch another version of these rows halfway through a report.
export async function readReportDetails(trades,selectedStages,workspace){
 const captured=atomicCapture(workspace);
 const details=Object.create(null);
 for(const trade of trades){
  const [stops,images]=captured? [captured.details[trade.id].stops,captured.details[trade.id].images] : await Promise.all([readStopHistory(trade.id),selectedStages.length?readImages(trade.id):[]]);
  details[trade.id]={stops,images:images.filter(image=>selectedStages.includes(imageStage(image)))};
 }
 reportDetailsSignature(details);
 return details;
}
export async function verifyReportSnapshot(workspace,trades,selectedStages,details){
 const currentWorkspace=await readWorkspace({includeDetails:true,requireAtomic:Boolean(atomicCapture(workspace))});
 if(assertSameAtomicCapture(workspace,currentWorkspace))return;
 const currentDetails=await readReportDetails(trades,selectedStages,currentWorkspace);
 // Read legacy details before the final workspace comparison, as before.
 const finalWorkspace=await readWorkspace({includeDetails:true});
 assertSameAtomicCapture(workspace,finalWorkspace);
 assertReportSnapshot(workspace,finalWorkspace,details,currentDetails);
}
// Read-only check: the PDF may be historical, never claim freshness on error.
export async function checkCycleReportSource(file,cycleId){
 try{
  const {readPdfSource}=await import('./pdf-report.js');
  const stored=await readPdfSource(file);
  if(!stored)return 'unknown';
  if(stored.scope.kind!=='cycle'||stored.scope.cycleId!==cycleId)return 'stale';
  const revision=await cycleReportRevision(cycleId);
  if(stored.scope.revision!==revision)return 'stale';
  const workspace=await readWorkspace({includeDetails:true});
  const trades=reportTrades(workspace,'cycle',cycleId);
  const details=await readReportDetails(trades,stored.scope.stages,workspace);
  await verifyReportSnapshot(workspace,trades,stored.scope.stages,details);
  await assertReportRevision(cycleId,revision);
  return reportSourceStatus(stored,await makeReportSource(workspace,details,{kind:'cycle',cycleId,revision,stages:stored.scope.stages}));
 }catch{return 'unknown';}
}
export function exportRows(trades, workspace) {
  const cycles = new Map(workspace.cycles.map(c => [c.id, c.name || '周期 ' + c.cycle_number]));
  return trades.map(t => ({
    cycle: cycles.get(t.cycle_id) ?? null, symbol_code: t.symbol_code,
    direction: t.direction === 'long' ? '做多' : '做空',
    opened_at: serverInput(t.opened_at).replace('T',' ') || null,
    closed_at: serverInput(t.closed_at).replace('T',' ') || null,
    final_net_pnl: Number(t.final_net_pnl),
    initial_risk_amount: t.initial_risk_amount, r_multiple: t.r_multiple,
    open_price: t.open_price, close_price: t.close_price, quantity: t.quantity, quantity_unit: t.quantity_unit,
    initial_stop_price: t.initial_stop_price, final_stop_price: t.final_stop_price,
    strategy: strategyNamesOf(t, workspace.strategies).join('、') || '未分类', review_notes: t.review_notes,
    mistake_tag_names: (t.mistake_tag_ids ?? []).map(id => workspace.tags.find(tag => tag.id === id)?.name ?? '未知标签'),
  }));
}

const reportBucket = () => client.storage.from('trade-reports');
const validRevision=value=>typeof value==='string'&&/^report(?:-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.pdf$/.test(value);
export async function cycleReportRevision(cycleId){
  const revision=unwrap(await client.rpc('my_cycle_report_revision',{p_cycle_id:cycleId}));
  if(!validRevision(revision))throw new Error('无法确认当前周期的报告版本。');
  return revision;
}
export async function assertReportRevision(cycleId,revision){
  if(await cycleReportRevision(cycleId)!==revision)throw new Error('周期删除状态已变化，请刷新并重新生成报告。');
}
const reportPath = (userId, cycleId, revision) => {
  if(!validRevision(revision))throw new Error('报告版本无效。');
  return userId + '/' + cycleId + '/' + revision;
};

export async function captureCycleReportVersion(userId,cycleId,revision){
 await assertReportRevision(cycleId,revision);
 const managed=await readPublicationState(client,cycleId);
 if(managed){if(managed.epoch!==revision)throw Error('周期删除状态已变化，请刷新。');return {mode:'managed',...(await captureManagedBaseline(client,userId,cycleId,managed))};}
 const fingerprint=await reportObjectFingerprint(await reportBucket().download(reportPath(userId,cycleId,revision)));
 await assertReportRevision(cycleId,revision);
 return {mode:'legacy',fingerprint};
}
export async function saveCycleReport(userId,cycleId,file,revision,baseline,verify,fingerprint){
 if(baseline?.mode==='managed')return withReportLock(userId,cycleId,()=>publishManagedReport({client,owner:userId,cycleId,file,baseline,fingerprint,verify}));
 if(baseline?.mode!=='legacy')throw Error('无法确认报告保存模式。');
 return withReportLock(userId,cycleId,()=>guardedReportWrite({baseline:baseline.fingerprint,file,
  readVersion:async()=>{const current=await captureCycleReportVersion(userId,cycleId,revision);if(current.mode!=='legacy')throw Error('报告接口已更新，请重新生成。');return current.fingerprint;},
  verify,
  write:async({upsert})=>{
   await assertReportRevision(cycleId,revision);
   const result=unwrap(await reportBucket().upload(reportPath(userId,cycleId,revision),file,{contentType:'application/pdf',upsert,cacheControl:'0'}));
   await assertReportRevision(cycleId,revision);
   return result;
  }
 }));
}
export async function readCycleReport(userId,cycleId,revision){
  const target=revision??await cycleReportRevision(cycleId);
  await assertReportRevision(cycleId,target);
  const managed=await readPublicationState(client,cycleId);
  if(managed){if(managed.epoch!==target)throw Error('周期删除状态已变化，请刷新。');return readManagedReport(client,userId,cycleId,managed);}
  const file=unwrap(await reportBucket().download(reportPath(userId,cycleId,target)));
  await assertReportRevision(cycleId,target);
  if(await readPublicationState(client,cycleId))throw Error('报告接口已更新，请重新载入。');
  return file;
}

export function downloadFile(file, filename) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// File bytes are shared only with an explicit user gesture, never through a public bucket URL.
export async function samePdfBytes(a,b) {
  if(a.size!==b.size)return false;
  const [x,y]=await Promise.all([a.arrayBuffer(),b.arrayBuffer()]);
  const first=new Uint8Array(x),second=new Uint8Array(y);
  return first.every((v,i)=>v===second[i]);
}
export function previewPdf(file) {
  const url=URL.createObjectURL(file);
  const link=document.createElement('a');
  link.href=url;link.target='_blank';link.rel='noopener noreferrer';
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),120000);
}
export async function sharePdf(file,filename) {
  const attachment=new File([file],filename,{type:'application/pdf'});
  const data={files:[attachment],title:filename};
  if(typeof navigator.share!=='function'||typeof navigator.canShare!=='function'||!navigator.canShare(data)){
    downloadFile(file,filename);
    return 'downloaded';
  }
  try{await navigator.share(data);return 'shared';}
  catch(error){if(error.name==='AbortError')return 'cancelled';throw error;}
}
