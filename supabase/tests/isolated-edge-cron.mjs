// Local runtime + actual one-shot cron dispatch. No hosted project, no real mail.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
const status=JSON.parse(await readFile(process.argv[2],'utf8'));
const url=status.API_URL??status.api_url;
assert.equal(new URL(url).origin,'http://127.0.0.1:54321');
const key=status.SERVICE_ROLE_KEY??status.SECRET_KEY??status.service_role_key??status.secret_key;
const anon=status.ANON_KEY??status.PUBLISHABLE_KEY??status.anon_key??status.publishable_key;
const env=await readFile(process.argv[3],'utf8');
const token=env.match(/^TRADEGO_SCHEDULER_TOKEN=([0-9a-f]{64})$/m)?.[1];
const probeToken=env.match(/^TRADEGO_HEALTH_PROBE_TOKEN=([0-9a-f]{64})$/m)?.[1];
assert(token&&key&&anon&&probeToken&&probeToken!==token);
const endpoint=url+'/functions/v1/tradego-maintenance';
const req=(k,t,method='POST')=>fetch(endpoint,{method,headers:{apikey:k,'x-tradego-scheduler-token':t,'content-type':'application/json'},signal:AbortSignal.timeout(30000)});
const first=await req(key,'invalid');
assert.equal(first.status,401,'invalid token');
assert.equal((await req(anon,token)).status,401,'public key accepted');
assert.equal((await req(key,token,'GET')).status,405,'GET accepted');
const good=await req(key,token);
assert.equal(good.status,200,'authorized actual runtime failed');
const result=await good.json();
assert.deepEqual(result,{ok:true,cleanup:{processed:0,completed:0,retry:0,busy:0},reportGc:{processed:0,remainingInNextBatch:0}});
console.log('PASS: actual Edge Runtime import/bundle, dual credentials, method rejection, aggregate response');
// Dedicated health credentials, no service role key in the scheduled request.
const healthEndpoint=endpoint+'/health';
const healthReq=(a,b,method='POST')=>fetch(healthEndpoint,{method,headers:{'x-tradego-scheduler-token':a,'x-tradego-probe-token':b},signal:AbortSignal.timeout(30000)});
assert.equal((await healthReq(token,'wrong')).status,401);
assert.equal((await healthReq('wrong',probeToken)).status,401);
assert.equal((await healthReq(token,probeToken,'GET')).status,405);
const healthResponse=await healthReq(token,probeToken);
assert.equal(healthResponse.status,200);
const healthResult=await healthResponse.json();
assert.deepEqual(healthResult,{ok:true,mode:'health-only',cleanup:false,mail:false});
console.log('PASS: actual isolated health-only dual credentials, no privileged key, no worker execution');
// Run the health-only HTTP call from PostgreSQL using Vault and pg_net, with a real pg_cron job.
// Only the local Docker network and temporary fixture secrets are allowed.
const dbEnv={...process.env,PGHOST:'127.0.0.1',PGPORT:'54322',PGUSER:'postgres',PGPASSWORD:'postgres',PGDATABASE:'postgres',PGCONNECT_TIMEOUT:'10'};
function sql(input){return execFileSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',env:dbEnv,stdio:['pipe','pipe','pipe']}).trim();}
const quote=s=>"'"+String(s).replaceAll("'","''")+"'";
const prefix='tg_edge_ci_'+randomUUID().replaceAll('-','');
const names={url:prefix+'_url',probe:prefix+'_probe',token:prefix+'_token'};
const kong='supabase_kong_tradego2-replay';
const containers=execFileSync('docker',['ps','--format','{{.Names}}'],{encoding:'utf8'}).split(/\r?\n/);
assert(containers.includes(kong),'local Kong container not found');
let job;
try{
 sql('CREATE EXTENSION IF NOT EXISTS pg_cron; CREATE EXTENSION IF NOT EXISTS pg_net;');
 sql('SELECT vault.create_secret('+quote('http://'+kong+':8000/functions/v1/tradego-maintenance/health')+','+quote(names.url)+'); SELECT vault.create_secret('+quote(probeToken)+','+quote(names.probe)+'); SELECT vault.create_secret('+quote(token)+','+quote(names.token)+');');
 sql('CREATE SCHEMA tradego_edge_ci; REVOKE ALL ON SCHEMA tradego_edge_ci FROM PUBLIC,anon,authenticated; CREATE TABLE tradego_edge_ci.requests(id bigint PRIMARY KEY);');
 const lookup=name=>'(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='+quote(name)+')';
 const command="INSERT INTO tradego_edge_ci.requests SELECT net.http_post(url:="+lookup(names.url)+",headers:=jsonb_build_object('x-tradego-probe-token',"+lookup(names.probe)+",'x-tradego-scheduler-token',"+lookup(names.token)+",'Content-Type','application/json'),body:='{}'::jsonb,timeout_milliseconds:=30000);";
 job=Number(sql('SELECT cron.schedule('+quote(prefix)+",'* * * * *',"+quote(command)+');'));
 assert(Number.isSafeInteger(job)&&job>0);
 let response;
 for(let i=0;i<90;i++){
  const row=sql("SELECT json_build_object('status',r.status_code,'body',r.content)::text FROM net._http_response r JOIN tradego_edge_ci.requests q ON q.id=r.id ORDER BY r.created DESC LIMIT 1;");
  if(row){response=JSON.parse(row);break;}
  await new Promise(r=>setTimeout(r,1000));
 }
 assert(response,'scheduled request had no HTTP response');
 assert.equal(response.status,200,'cron dispatch reached an error response');
 assert.deepEqual(JSON.parse(response.body),healthResult);
 console.log('PASS: actual local pg_cron to pg_net to Vault dual-token health-only Edge Runtime, response verified');
}finally{
 if(job)sql('SELECT cron.unschedule('+job+');');
 sql('DROP SCHEMA IF EXISTS tradego_edge_ci CASCADE; DELETE FROM vault.secrets WHERE name IN ('+Object.values(names).map(quote).join(',')+');');
}
