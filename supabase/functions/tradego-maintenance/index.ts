// Candidate only. Do not deploy until isolated acceptance and hosted release gate.
// npm dependency matches the frontend lockfile version.
import {createClient} from 'npm:@supabase/supabase-js@2.120.0';
import {createMaintenanceHandler} from '../../workers/maintenance-handler.mjs';
const project='https://bdzujkqrlfaafpqapwbo.supabase.co';
const flag=(name:string)=>Deno.env.get(name)==='true';
const url=Deno.env.get('SUPABASE_URL')??'';
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'';
const token=Deno.env.get('TRADEGO_SCHEDULER_TOKEN')??'';
const sender=Deno.env.get('TRADEGO_MAIL_FROM')??'';
const mailKey=Deno.env.get('TRADEGO_RESEND_API_KEY')??'';
const mailReady=flag('TRADEGO_SECURITY_MAIL_ENABLED')&&Boolean(sender&&mailKey);
// Resend is an OPTIONAL deployment adapter, not selected or provisioned for the user.
// No provider call occurs unless all required flags and credentials exist.
const sendMail=mailReady?async({event,to,subject,text}:{event:string,to:string,subject:string,text:string})=>{
 const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{
  'Authorization':'Bearer '+mailKey,'Content-Type':'application/json','Idempotency-Key':'tradego-security-'+event
 },body:JSON.stringify({from:sender,to:[to],subject,text}),signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw Error('mail transport not accepted');
 const data=await res.json();if(typeof data.id!=='string'||!data.id)throw Error('mail transport unconfirmed');
}:undefined;
const enabled=flag('TRADEGO_MAINTENANCE_ENABLED')&&url===project&&Boolean(secret)&&token.length>=32;
Deno.serve(createMaintenanceHandler({token,enabled,cleanup:flag('TRADEGO_CLEANUP_WORKER_ENABLED'),mail:flag('TRADEGO_SECURITY_MAIL_ENABLED'),
 makeAdmin:()=>createClient(project,secret,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}),
 sendMail}));
