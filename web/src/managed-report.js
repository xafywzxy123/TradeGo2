import {MAX_CLOUD_REPORT_BYTES,ReportConflictError,reportObjectFingerprint} from './report-publication.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const epochPattern=/^report(?:-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.pdf$/;
const unwrap=r=>{if(r.error)throw r.error;return r.data;};
export function parsePublicationState(v){
 if(!v||typeof v.epoch!=='string'||!epochPattern.test(v.epoch)||!(v.generation===null||(typeof v.generation==='string'&&uuid.test(v.generation)))||v.filename!==(v.generation===null?v.epoch:'report-pub-'+v.generation+'.pdf'))throw Error('报告版本响应异常。');
 return {epoch:v.epoch,generation:v.generation,filename:v.filename};
}
export async function readPublicationState(client,cycleId,{required=false}={}){
 const r=await client.rpc('my_report_publication_state',{p_cycle:cycleId});
 if(r.error){
  if(!required&&r.status===404&&r.error.code==='PGRST202'&&String(r.error.message).includes('public.my_report_publication_state'))return null;
  throw r.error;
 }
 return parsePublicationState(r.data);
}
const same=(a,b)=>a&&b&&a.epoch===b.epoch&&a.generation===b.generation&&a.filename===b.filename;
const path=(owner,cycle,name)=>owner+'/'+cycle+'/'+name;
export async function captureManagedBaseline(client,owner,cycleId,state){
 const base=parsePublicationState(state);
 const legacyFingerprint=base.generation===null?await reportObjectFingerprint(await client.storage.from('trade-reports').download(path(owner,cycleId,base.filename))):null;
 if(!same(base,await readPublicationState(client,cycleId,{required:true})))throw new ReportConflictError();
 return {state:base,legacyFingerprint};
}
export async function readManagedReport(client,owner,cycleId,state){
 const base=parsePublicationState(state);
 const file=unwrap(await client.storage.from('trade-reports').download(path(owner,cycleId,base.filename)));
 if(!same(base,await readPublicationState(client,cycleId,{required:true})))throw new ReportConflictError();
 return file;
}
export async function publishManagedReport({client,owner,cycleId,file,baseline,fingerprint,verify}){
 if(!baseline||!file||file.size<=0)throw Error('报告保存参数异常。');
 if(file.size>MAX_CLOUD_REPORT_BYTES)throw Error('PDF 超过云端单文件 50 MiB 限制，仅保留本地副本。');
 if(typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))throw Error('报告指纹无效。');
 const base=parsePublicationState(baseline.state),bucket=client.storage.from('trade-reports');
 await verify();
 if(!same(base,await readPublicationState(client,cycleId,{required:true})))throw new ReportConflictError();
 const reservation=unwrap(await client.rpc('reserve_my_report_publication',{p_cycle:cycleId,p_epoch:base.epoch,p_base:base.generation,p_fingerprint:fingerprint}));
 if(!reservation||typeof reservation.id!=='string'||!uuid.test(reservation.id)||reservation.filename!=='report-pub-'+reservation.id+'.pdf')throw Error('报告上传任务异常。');
 // Reservation fences old writers. Check the legacy object again AFTER the
 // fence so a concurrent old-device upload cannot silently be superseded.
 if(base.generation===null&&await reportObjectFingerprint(await bucket.download(path(owner,cycleId,base.filename)))!==baseline.legacyFingerprint)throw new ReportConflictError();
 const target=path(owner,cycleId,reservation.filename);
 const expected=await reportObjectFingerprint({data:file});
 let uploadError;
 try{unwrap(await bucket.upload(target,file,{contentType:'application/pdf',upsert:false,cacheControl:'0'}));}catch(e){uploadError=e;}
 // A lost upload response may have succeeded; only exact bytes permit commit.
 let actual;
 try{actual=await reportObjectFingerprint(await bucket.download(target));}catch(e){throw uploadError??e;}
 if(actual!==expected)throw uploadError??Error('报告上传文件校验失败。');
 await verify();
 const args={p_cycle:cycleId,p_id:reservation.id,p_size:file.size};
 let ack;
 try{ack=parsePublicationState(unwrap(await client.rpc('commit_my_report_publication',args)));}catch(e){
  // Never repeat a destructive write on unknown acknowledgement.
  const observed=await readPublicationState(client,cycleId,{required:true});
  if(observed.generation!==reservation.id||observed.epoch!==base.epoch)throw e?.code==='40001'||!same(base,observed)?new ReportConflictError():e;
  ack=observed;
 }
 if(ack.epoch!==base.epoch||ack.generation!==reservation.id)throw new ReportConflictError();
 const confirmed=await readManagedReport(client,owner,cycleId,ack);
 if(await reportObjectFingerprint({data:confirmed})!==expected)throw Error('云端报告回读校验失败。');
 return ack;
}
