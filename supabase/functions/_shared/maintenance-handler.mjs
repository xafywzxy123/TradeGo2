// Injectable HTTP handler. Service key never returned or accepted from the request.
// Require an independent high-entropy scheduler token, not a user JWT.
import {runCleanupPass} from './trade-cleanup.mjs';
import {runSecurityMailPass} from './security-mail.mjs';
import {runReportGcPass} from './report-gc.mjs';
const response=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
async function equalSecret(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length>2048||b.length<32)return false;
 const hash=s=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
 const [x,y]=await Promise.all([hash(a),hash(b)]);
 const u=new Uint8Array(x),v=new Uint8Array(y);let diff=0;
 for(let i=0;i<u.length;i++)diff|=u[i]^v[i];
 return diff===0;
}
export function createMaintenanceHandler({token,serviceKeys,enabled=false,cleanup=false,reportGc=false,mail=false,makeAdmin,sendMail}={}){
 return async request=>{
  if(request.method!=='POST')return response(405,{error:'method'});
  if(!await equalSecret(request.headers.get('x-tradego-scheduler-token'),token))return response(401,{error:'unauthorized'});
  if(serviceKeys!==undefined){
   const matches=await Promise.all(serviceKeys.map(key=>equalSecret(request.headers.get('apikey'),key)));
   if(!matches.some(Boolean))return response(401,{error:'unauthorized'});
  }
  if(!enabled)return response(503,{error:'disabled'});
  // Fail before claiming work if configuration is incomplete.
  if(typeof makeAdmin!=='function'||(mail&&typeof sendMail!=='function'))return response(503,{error:'configuration'});
  try{
   const admin=makeAdmin(),stats={};
   if(cleanup){
    const results=await runCleanupPass(admin);
    stats.cleanup={processed:results.length,completed:results.filter(r=>r.state==='completed').length,retry:results.filter(r=>r.state==='retry').length,busy:results.filter(r=>r.state==='busy').length};
   }
   if(reportGc)stats.reportGc=await runReportGcPass(admin);
   if(mail)stats.mail=await runSecurityMailPass(admin,sendMail);
   // No paths, IDs, email addresses, credentials or raw exception messages.
   return response(200,{ok:true,...stats});
  }catch{return response(503,{error:'maintenance_failed'});}
 };
}
