// Server-only, provider-neutral mail worker. 'sent' means transport accepted, not inbox delivery.
// On ambiguous transport or acknowledgement failure do not resend blindly.
const rpc=async(admin,name,args)=>{
 const r=await admin.rpc(name,args);
 if(r.error)throw Error(name+' failed');
 return r.data;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export async function runSecurityMailPass(admin,send,{limit=5}={}){
 if(typeof send!=='function'||!Number.isInteger(limit)||limit<1||limit>10)throw Error('Invalid mail worker configuration');
 const aged=await rpc(admin,'reconcile_stale_tradego_security_mail');
 const stats={accepted:0,cancelled:0,uncertain:0,aged};
 for(let i=0;i<limit;i++){
  const event=await rpc(admin,'claim_tradego_security_mail');
  if(event===null)break;
  if(typeof event!=='string'||!uuid.test(event))throw Error('Invalid event');
  let outcome='uncertain';
  try{
   const to=await rpc(admin,'tradego_security_mail_recipient',{p_event:event});
   if(to===null){stats.cancelled++;continue;}
   if(typeof to!=='string'||to.length>254||/[\r\n]/.test(to)||!to.includes('@'))throw Error('Invalid verified recipient');
   await send({event,to,subject:'TradeGo 2.0 安全提醒：登录会话已撤销',text:'你的 TradeGo 2.0 账户有一个登录会话的云端访问已被撤销。如果不是你本人操作，请登录应用检查登录会话并修改密码。此邮件不包含登录链接或验证信息。'});
   outcome='sent';
  }catch{/* Do not expose recipient/provider response, retry could duplicate. */}
  try{
   const saved=await rpc(admin,'finish_tradego_security_mail',{p_event:event,p_outcome:outcome});
   if(saved!==true)throw Error('Unconfirmed acknowledgement');
   if(outcome==='sent')stats.accepted++;else stats.uncertain++;
  }catch{stats.uncertain++;}
 }
 return stats;
}
