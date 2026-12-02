// Service-only; manifest is terminal and cycle-fenced in the SQL RPC.
const valid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/report(?:-(?:pub-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.pdf$/;
export async function runReportGcPass(admin){
 const result=await admin.rpc('retired_report_objects');
 if(result.error||!Array.isArray(result.data)||result.data.length>100||new Set(result.data).size!==result.data.length||result.data.some(p=>typeof p!=='string'||!valid.test(p)))throw Error('Invalid retired report manifest');
 const paths=result.data;
 for(let i=0;i<paths.length;i+=25){
  const removed=await admin.storage.from('trade-reports').remove(paths.slice(i,i+25));
  if(removed.error)throw Error('Report garbage collection failed');
 }
 // Verify every selected object by its exact name, even if a subsequent
 // bounded manifest would omit it. The server returns only a count.
 if(paths.length){
  const exact=await admin.rpc('report_gc_remaining',{p_paths:paths});
  if(exact.error||!Number.isSafeInteger(exact.data)||exact.data<0||exact.data>paths.length)throw Error('Report garbage collection verification failed');
  if(exact.data!==0)throw Error('Report residue remains');
 }
 const check=await admin.rpc('retired_report_objects');
 if(check.error||!Array.isArray(check.data)||check.data.length>100||new Set(check.data).size!==check.data.length||check.data.some(p=>typeof p!=='string'||!valid.test(p)))throw Error('Report garbage collection verification failed');
 return {processed:paths.length,remainingInNextBatch:check.data.length};
}
