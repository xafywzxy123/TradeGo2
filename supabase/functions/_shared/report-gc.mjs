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
 // Recheck server manifest rather than assuming success from remove responses.
 const check=await admin.rpc('retired_report_objects');
 if(check.error||!Array.isArray(check.data)||check.data.length>100||check.data.some(p=>typeof p!=='string'||!valid.test(p)))throw Error('Report garbage collection verification failed');
 const unresolved=paths.filter(p=>check.data.includes(p)).length;
 if(unresolved)throw Error('Report residue remains');
 return {processed:paths.length,remainingInNextBatch:check.data.length};
}
