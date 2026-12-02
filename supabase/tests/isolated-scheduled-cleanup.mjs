// Disposable local stack only: real pg_cron -> pg_net -> Vault -> Edge Runtime
// -> retry lease -> Storage -> SQL finalizer. No production endpoints or secrets.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
export async function verifyScheduledCleanup({url,adminKey,admin,make,key,ok,login,fixtures,clients,other,envFile}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 assert.equal(new URL(url).origin,'http://127.0.0.1:54321');
 const env=await readFile(envFile,'utf8');
 const token=env.match(/^TRADEGO_SCHEDULER_TOKEN=([0-9a-f]{64})$/m)?.[1];
 assert(token&&adminKey&&env.includes('TRADEGO_ISOLATED_EDGE=true')&&env.includes('TRADEGO_SECURITY_MAIL_ENABLED=false'));
 const kong='supabase_kong_tradego2-replay';
 assert(execFileSync('docker',['ps','--format','{{.Names}}'],{encoding:'utf8'}).split(/\r?\n/).includes(kong),'local Kong only');
 const dbEnv={PATH:process.env.PATH,PGHOST:'127.0.0.1',PGPORT:'54322',PGUSER:'postgres',PGPASSWORD:'postgres',PGDATABASE:'postgres',PGCONNECT_TIMEOUT:'10'};
 function sql(input){
  try{return execFileSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p','54322','-U','postgres','-d','postgres'],{input,encoding:'utf8',env:dbEnv,stdio:['pipe','pipe','pipe'],timeout:15000}).trim();}
  catch{throw Error('isolated scheduled cleanup SQL failed; secret-bearing commands withheld');}
 }
 assert.equal(sql("select current_setting('server_version_num')::int between 170000 and 179999"),'t');
 const fixture={email:'tg-scheduled-'+randomUUID()+'@example.invalid',password:randomBytes(32).toString('hex')+'Aa1!'};
 fixture.id=ok(await admin.auth.admin.createUser({email:fixture.email,password:fixture.password,email_confirm:true}),'scheduled fixture user').user.id;
 fixtures.push(fixture);
 const a=make(key),b=make(key);clients.push(a,b);await login(a,fixture);await login(b,fixture);
 const account=ok(await a.from('accounts').select('id').eq('is_default',true).single(),'scheduled fixture account');
 const cycle=ok(await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'reset',p_initial_capital:100}),'scheduled fixture cycle');
 const cycleId=cycle.id??cycle[0].id,tradeId=randomUUID(),otherId=randomUUID();
 for(const [id,pnl] of [[tradeId,'20.00'],[otherId,'-3.00']]){
  ok(await a.rpc('save_trade_with_strategies',{p_trade_id:id,p_expected_version:null,p_expected_strategy_ids:[],p_payload:{account_id:account.id,cycle_id:cycleId,symbol_code:'XAUUSD',direction:'long',final_net_pnl:pnl},p_strategy_ids:[]}),'scheduled trade');
 }
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=','base64');
 const image=id=>fixture.id+'/'+id+'/entry/'+randomUUID()+'.png';
 const linked=image(tradeId),orphan=image(tradeId),unrelated=image(otherId);
 for(const path of [linked,orphan,unrelated])ok(await a.storage.from('trade-images').upload(path,png,{contentType:'image/png',upsert:false}),'scheduled image');
 ok(await a.from('trade_images').insert({trade_id:tradeId,storage_path:linked,file_name:'scheduled.png'}),'scheduled image metadata');
 const oldReport=fixture.id+'/'+cycleId+'/report.pdf',pdf=Buffer.from('%PDF-1.4\n% scheduled fixture\n%%EOF');
 ok(await a.storage.from('trade-reports').upload(oldReport,pdf,{contentType:'application/pdf',upsert:true}),'scheduled report');
 ok(await a.from('trades').update({deleted_at:new Date().toISOString()}).eq('id',tradeId),'recycle scheduled fixture');
 const row=ok(await a.from('trades').select('version').eq('id',tradeId).single(),'scheduled version');
 ok(await a.rpc('lock_my_trade_cleanup',{p_trade_id:tradeId,p_expected_version:row.version,p_confirm:'PERMANENT_DELETE'}),'explicit fixture confirmation');
 // Interrupt an already-claimed job after one real file deletion. Mark retry
 // using its original lease. No direct SQL mutation of job/business data.
 const plan=ok(await admin.rpc('claim_trade_cleanup_work',{p_trade_id:tradeId}),'first lease');
 assert.equal(plan.trade_id,tradeId);
 assert.deepEqual([...plan.paths].sort(),[linked,orphan].sort());
 ok(await admin.storage.from('trade-images').remove([linked]),'partial cleanup');
 assert.equal(ok(await admin.rpc('finish_trade_cleanup',{p_trade_id:tradeId,p_token:plan.lease_token,p_success:false}),'defer failed lease'),'retry');
 ok(await admin.rpc('defer_trade_cleanup_check',{p_trade_id:tradeId,p_success:false}),'schedule retry backoff');
 const readJob=async()=>ok(await b.rpc('my_trade_cleanup_status'),'owner job').jobs.find(j=>j.trade_id===tradeId);
 assert.equal((await readJob()).state,'retry');
 assert((await b.rpc('archive_trading_cycle',{p_cycle_id:cycleId})).error,'cycle archived during retry');
 const quote=s=>"'"+String(s).replaceAll("'","''")+"'";
 const prefix='tg_cleanup_ci_'+randomUUID().replaceAll('-','');
 const names={url:prefix+'_url',key:prefix+'_key',token:prefix+'_token'};
 const endpoint='http://'+kong+':8000/functions/v1/tradego-maintenance';
 let job;
 try{
  // No secret appears in a cron command: only Vault names are embedded.
  // Local test only: hosted pg_net grants/queue credential access still require review.
  sql('SELECT vault.create_secret('+quote(endpoint)+','+quote(names.url)+'); SELECT vault.create_secret('+quote(adminKey)+','+quote(names.key)+'); SELECT vault.create_secret('+quote(token)+','+quote(names.token)+');');
  sql('CREATE SCHEMA tradego_cleanup_ci; REVOKE ALL ON SCHEMA tradego_cleanup_ci FROM PUBLIC,anon,authenticated; CREATE TABLE tradego_cleanup_ci.requests(id bigint PRIMARY KEY);');
  const lookup=name=>'(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='+quote(name)+')';
  const command="INSERT INTO tradego_cleanup_ci.requests SELECT net.http_post(url:="+lookup(names.url)+",headers:=jsonb_build_object('apikey',"+lookup(names.key)+",'x-tradego-scheduler-token',"+lookup(names.token)+",'Content-Type','application/json'),body:='{}'::jsonb,timeout_milliseconds:=30000);";
  job=Number(sql('SELECT cron.schedule('+quote(prefix)+",'* * * * *',"+quote(command)+');'));
  assert(Number.isSafeInteger(job)&&job>0);
  let completed=false;
  for(let i=0;i<155;i++){
   // A minute tick may occur before 30-second retry backoff ends. Require a
   // completed owner task AND a verified HTTP response containing real work.
   const result=sql("SELECT coalesce(jsonb_agg(jsonb_build_object('status',r.status_code,'body',r.content)),'[]'::jsonb)::text FROM net._http_response r JOIN tradego_cleanup_ci.requests q ON q.id=r.id;");
   const responses=JSON.parse(result);
   for(const response of responses){
    assert.equal(response.status,200,'worker dispatch HTTP failure');
    const body=JSON.parse(response.body);
    assert.equal(body.ok,true);
    assert.deepEqual(Object.keys(body).sort(),['cleanup','ok']);
    assert.deepEqual(Object.keys(body.cleanup).sort(),['busy','completed','processed','retry']);
   }
   const state=await readJob();
   if(state?.state==='completed'&&responses.some(r=>JSON.parse(r.body).cleanup.completed>=1)){completed=true;break;}
   await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert(completed,'scheduled worker did not complete retry and return verified HTTP result');
 }finally{
  if(job)sql('SELECT cron.unschedule('+job+');');
  sql('DROP SCHEMA IF EXISTS tradego_cleanup_ci CASCADE; DELETE FROM vault.secrets WHERE name IN ('+Object.values(names).map(quote).join(',')+');');
 }
 const done=await readJob();
 assert.equal(done.state,'completed');assert(done.attempts>=2);
 assert.equal(ok(await b.from('trades').select('id').eq('id',tradeId),'scheduled trade absence').length,0);
 assert.equal(ok(await b.from('trade_images').select('id').eq('trade_id',tradeId),'scheduled metadata absence').length,0);
 for(const path of [linked,orphan])assert((await admin.storage.from('trade-images').download(path)).error,'deleted object remained');
 assert((await admin.storage.from('trade-reports').download(oldReport)).error,'old report remained');
 assert.deepEqual(Buffer.from(await ok(await b.storage.from('trade-images').download(unrelated),'unrelated image').arrayBuffer()),png);
 const preserved=ok(await b.from('trades').select('id,final_net_pnl::text').eq('cycle_id',cycleId),'unrelated trade');
 assert.deepEqual(preserved,[{id:otherId,final_net_pnl:'-3.00'}]);
 assert(!ok(await other.rpc('my_trade_cleanup_status'),'foreign jobs').jobs.some(j=>j.trade_id===tradeId));
 const rev=ok(await a.rpc('my_cycle_report_revision',{p_cycle_id:cycleId}),'new report revision');
 assert.notEqual(rev,'report.pdf');
 ok(await a.storage.from('trade-reports').upload(fixture.id+'/'+cycleId+'/'+rev,pdf,{contentType:'application/pdf',upsert:true}),'new report after scheduled retry');
 console.log('PASS: actual scheduled Edge worker retries interrupted deletion, verifies HTTP, completes DB and Storage, preserves unrelated trade, supports report regeneration');
}
