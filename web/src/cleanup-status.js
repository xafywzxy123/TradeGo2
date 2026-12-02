// The user's explicit confirmation authorizes only the existing lock RPC.
// A lost response is resolved by read-only owner status, never by automatic
// repeated destructive requests. A status read is not proof of file deletion.
const states=new Set(['locked','cleaning','retry','verified','completed']);
export function validCleanupJob(job,tradeId,cycleId){
 return job&&job.trade_id===tradeId&&job.cycle_id===cycleId&&states.has(job.state);
}
export async function submitCleanup({trade,lock,status}){
 try{
  const response=await lock();
  if(response?.trade_id===trade.id&&states.has(response.state))return response;
 }catch{/* response may have been lost after server commit */}
 try{
  const result=await status();
  const job=Array.isArray(result?.jobs)&&result.jobs.find(j=>validCleanupJob(j,trade.id,trade.cycle_id));
  if(job)return job;
 }catch{/* unknown state is not failure or completion */}
 throw Error('删除请求结果尚未确认。请关闭窗口并刷新删除任务状态；不要重复提交。');
}
export function cleanupStatusText(job){
 switch(job?.state){
  case 'locked':return '等待清理';
  case 'cleaning':return '正在清理';
  case 'retry':return '等待服务器自动重试';
  case 'verified':return '文件已核验，等待数据库最终删除';
  case 'completed':return '数据库删除完成 · 残留复查中';
  default:return '未知状态，请刷新';
 }
}
