// Server-only worker core. No credentials, browser import or automatic deployment.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ok=(result,label)=>{if(result.error)throw Error(label+' failed');return result.data;};
const rpc=async(admin,name,args)=>ok(await admin.rpc(name,args),name);
async function remove(admin,bucket,paths,prefix){
 if(!Array.isArray(paths)||paths.some(p=>typeof p!=='string'||!p.startsWith(prefix)||p.split('/').some(x=>!x||x==='.'||x==='..')))throw Error('Unsafe worker manifest');
 for(let i=0;i<paths.length;i+=50)ok(await admin.storage.from(bucket).remove(paths.slice(i,i+50)),'Storage remove');
}
export async function runCleanupPass(admin){
 const jobs=await rpc(admin,'trade_cleanup_worklist');
 if(!Array.isArray(jobs)||jobs.length>20)throw Error('Invalid worklist');
 const outcomes=[];
 for(const job of jobs){
  let token=null,finished=false,success=false;
  try{
   if(![job.trade_id,job.user_id,job.cycle_id].every(v=>typeof v==='string'&&uuid.test(v)))throw Error('Invalid job');
   const args={p_trade_id:job.trade_id},imagePrefix=job.user_id+'/'+job.trade_id+'/',reportPrefix=job.user_id+'/'+job.cycle_id+'/';
   if(job.state==='completed'){
    const residue=await rpc(admin,'completed_cleanup_residue',args);
    await remove(admin,'trade-images',residue.image_paths,imagePrefix);
    await remove(admin,'trade-reports',residue.report_paths,reportPrefix);
    const check=await rpc(admin,'completed_cleanup_residue',args);
    if(check.image_paths.length||check.report_paths.length)throw Error('Residue remains');
    success=true;
   }else{
    const plan=await rpc(admin,'claim_trade_cleanup_work',args);
    if(!plan){outcomes.push({trade_id:job.trade_id,state:'busy'});continue;}
    if(plan.trade_id!==job.trade_id||plan.bucket!=='trade-images'||!uuid.test(plan.lease_token))throw Error('Invalid lease');
    token=plan.lease_token;
    await remove(admin,'trade-images',plan.paths,imagePrefix);
    await remove(admin,'trade-reports',plan.report_paths,reportPrefix);
    const result=await rpc(admin,'finish_trade_cleanup',{...args,p_token:token,p_success:true});
    finished=true;
    if(result!=='verified')throw Error('Object verification incomplete');
    if(await rpc(admin,'finalize_trade_cleanup',args)!=='completed')throw Error('Finalization incomplete');
    success=true;
   }
  }catch{
   if(token&&!finished)try{await rpc(admin,'finish_trade_cleanup',{p_trade_id:job.trade_id,p_token:token,p_success:false});}catch{/* Lease expired or taken; never bypass fencing. */}
  }
  try{await rpc(admin,'defer_trade_cleanup_check',{p_trade_id:job.trade_id,p_success:success});}catch{success=false;}
  outcomes.push({trade_id:job.trade_id,state:success?'completed':'retry'});
 }
 return outcomes;
}
