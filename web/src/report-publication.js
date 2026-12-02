// Optimistic publication guard, not a cross-device atomic Storage CAS.
export const MAX_CLOUD_REPORT_BYTES=50*1024*1024;
export class ReportConflictError extends Error{
 constructor(){super('生成期间另一设备已更新云端报告，未覆盖；请重新生成。');this.name='ReportConflictError';}
}
export function isMissingReport(error){
 return [error?.status,error?.statusCode,error?.originalError?.status].some(v=>v===404||v==='404');
}
export async function reportObjectFingerprint(result){
 if(result.error){
  if(isMissingReport(result.error))return null;
  throw result.error;
 }
 const blob=result.data;
 if(!blob||!Number.isSafeInteger(blob.size)||blob.size<=0||typeof blob.arrayBuffer!=='function')throw Error('无法核验原云端报告。');
 const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function guardedReportWrite({baseline,readVersion,verify,write,file}){
 if(file.size>MAX_CLOUD_REPORT_BYTES)throw Error('PDF 超过云端单文件 50 MiB 限制，仅保留本地副本。');
 if(await readVersion()!==baseline)throw new ReportConflictError();
 await verify();
 // Repeat after data verification; cannot exclude a concurrent write between
 // this check and an existing object's upsert. First creation uses no upsert.
 if(await readVersion()!==baseline)throw new ReportConflictError();
 return write({upsert:baseline!==null});
}
export function withReportLock(userId,cycleId,action){
 return globalThis.navigator?.locks?globalThis.navigator.locks.request('tradego2-report:'+userId+':'+cycleId,action):action();
}
