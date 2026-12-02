// Candidate only. Do not deploy until isolated acceptance and hosted release gate.
// npm dependency matches the frontend lockfile version.
import {createClient} from 'npm:@supabase/supabase-js@2.120.0';
import {createMaintenanceHandler} from '../_shared/maintenance-handler.mjs';
import {createHealthProbe} from '../_shared/health-probe.mjs';
const project='https://bdzujkqrlfaafpqapwbo.supabase.co';
const flag=(name:string)=>Deno.env.get(name)==='true';
const url=Deno.env.get('SUPABASE_URL')??'';
const legacy=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'';
let modern='';
try{const key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')??'{}').default;if(typeof key==='string'&&key.startsWith('sb_secret_'))modern=key;}catch{/* Fail closed or use legacy service key. */}
const secret=modern||legacy;
const serviceKeys=[...new Set([modern,legacy].filter(k=>k.length>=32))];
// Explicit isolated flag can ONLY target known local stack addresses; never hosted.
const isolated=flag('TRADEGO_ISOLATED_EDGE');
const localUrl=['http://kong:8000','http://supabase_kong_tradego2-replay:8000','http://127.0.0.1:54321','http://localhost:54321'].includes(url);
const targetAllowed=isolated?localUrl:url===project;
const token=Deno.env.get('TRADEGO_SCHEDULER_TOKEN')??'';
const sender=Deno.env.get('TRADEGO_MAIL_FROM')??'';
const mailKey=Deno.env.get('TRADEGO_RESEND_API_KEY')??'';
const mailReady=!isolated&&flag('TRADEGO_SECURITY_MAIL_ENABLED')&&Boolean(sender&&mailKey);
// Resend is an OPTIONAL deployment adapter, not selected or provisioned for the user.
// No provider call occurs unless all required flags and credentials exist.
const sendMail=mailReady?async({event,to,subject,text}:{event:string,to:string,subject:string,text:string})=>{
 const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{
  'Authorization':'Bearer '+mailKey,'Content-Type':'application/json','Idempotency-Key':'tradego-security-'+event
 },body:JSON.stringify({from:sender,to:[to],subject,text}),signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw Error('mail transport not accepted');
 const data=await res.json();if(typeof data.id!=='string'||!data.id)throw Error('mail transport unconfirmed');
}:undefined;
const enabled=flag('TRADEGO_MAINTENANCE_ENABLED')&&targetAllowed&&serviceKeys.length>0&&token.length>=32;
// 44.9.9.14: hosted deployment is intentionally inert even if secrets/flags are set.
// Only the explicitly isolated local stack can exercise maintenance.
const hostedHold=!(isolated&&localUrl);
const disabledHandler=()=>new Response(JSON.stringify({error:'disabled'}),{status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});
// Phase 44.9.9.15 candidate: health route cannot create an admin client.
const probe=createHealthProbe({enabled:isolated&&localUrl&&flag('TRADEGO_HEALTH_PROBE_ENABLED'),schedulerToken:token,probeToken:Deno.env.get('TRADEGO_HEALTH_PROBE_TOKEN')??''});
const maintenance=hostedHold?disabledHandler:createMaintenanceHandler({token,serviceKeys,enabled,cleanup:flag('TRADEGO_CLEANUP_WORKER_ENABLED'),reportGc:flag('TRADEGO_REPORT_GC_ENABLED'),mail:flag('TRADEGO_SECURITY_MAIL_ENABLED'),
 makeAdmin:()=>createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}),
 sendMail});
Deno.serve(req=>new URL(req.url).pathname.endsWith('/tradego-maintenance/health')?probe(req):maintenance(req));
