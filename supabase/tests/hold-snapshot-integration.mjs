// Actual PostgreSQL snapshot -> JSON -> alert evaluator, local CI only.
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {evaluateHoldSnapshot} from '../ops/hold-alert-evaluator.mjs';
assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGPORT,'54322');
assert.equal(process.env.PGUSER,'postgres');
assert.equal(process.env.PGDATABASE,'postgres');
const query=readFileSync(new URL('../ops/hold-alert-snapshot.sql',import.meta.url),'utf8').trim();
assert.ok(query.endsWith(';'));
const emit=(stage)=>`SELECT jsonb_build_object('stage','${stage}','rows',jsonb_agg(s ORDER BY job)) FROM hold_ci_snapshot s;`;
const sql=`
BEGIN;
DO $guard$ BEGIN
 IF current_user<>'postgres' OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
 OR EXISTS(SELECT 1 FROM auth.users)
 OR EXISTS(SELECT 1 FROM cron.job WHERE jobname LIKE 'tradego2-hold-%')
 OR (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'Expected disposable empty HOLD replay'; END IF;
END $guard$;
CREATE TEMP VIEW hold_ci_snapshot AS
${query}
${emit('missing')}
DO $$ BEGIN
 PERFORM cron.schedule('tradego2-hold-health-44-9-9-16','*/15 * * * *','SELECT 1');
 PERFORM cron.schedule('tradego2-hold-watchdog','5,20,35,50 * * * *','SELECT 1');
 PERFORM cron.schedule('tradego2-hold-log-retention','20 2 * * *','SELECT 1');
END $$;
${emit('no_success')}
INSERT INTO cron.job_run_details(jobid,runid,status,start_time,end_time)
 SELECT jobid,-200-jobid,'succeeded',now()-interval '2 minutes',now()-interval '1 minute'
 FROM cron.job WHERE jobname IN ('tradego2-hold-health-44-9-9-16','tradego2-hold-watchdog','tradego2-hold-log-retention');
${emit('healthy')}
DO $$ BEGIN
 PERFORM cron.alter_job(job_id:=jobid,active:=false) FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
END $$;
${emit('inactive')}
DO $$ BEGIN
 PERFORM cron.alter_job(job_id:=jobid,active:=true,schedule:='*/10 * * * *') FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
END $$;
${emit('wrong_cadence')}
DO $$ BEGIN
 PERFORM cron.alter_job(job_id:=jobid,schedule:='*/15 * * * *') FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
END $$;
UPDATE cron.job_run_details SET start_time=now()-interval '37 minutes',end_time=now()-interval '36 minutes' WHERE jobid=(SELECT jobid FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16') AND runid<0;
${emit('stale')}
INSERT INTO cron.job_run_details(jobid,runid,status,start_time,end_time)
 SELECT jobid,-901,'failed',now()-interval '40 seconds',now()-interval '30 seconds' FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
${emit('failed')}
INSERT INTO cron.job_run_details(jobid,runid,status,start_time,end_time)
 SELECT jobid,-902,'succeeded',now()-interval '20 seconds',now()-interval '10 seconds' FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
${emit('recovered')}
-- Only isolated transaction, rolled back; never called on hosted project.
UPDATE tradego_session_api.cleanup_control SET enabled=true WHERE singleton;
${emit('unsafe')}
ROLLBACK;
SELECT jsonb_build_object('stage','rollback','ok',NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname LIKE 'tradego2-hold-%') AND NOT EXISTS(SELECT 1 FROM cron.job_run_details WHERE runid IN (-901,-902)) AND (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) IS FALSE);
`;
const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p','54322','-U','postgres','-d','postgres'],{input:sql,encoding:'utf8',timeout:30000,env:{...process.env,PGCONNECT_TIMEOUT:'10'}});
assert.equal(result.status,0,result.stderr||result.error?.message);
const rows=result.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
const expected={missing:'MISSING',no_success:'NO_SUCCESS',healthy:'HEALTHY',inactive:'INACTIVE',wrong_cadence:'WRONG_CADENCE',stale:'STALE',failed:'UNRECOVERED_FAILURE',recovered:'HEALTHY',unsafe:'HOLD_UNSAFE'};
assert.equal(rows.length,Object.keys(expected).length+1);
for(const [i,[stage,code]] of Object.entries(expected).entries()){
 const row=rows[i];
 assert.equal(row.stage,stage);
 assert.deepEqual(row.rows.map(r=>r.job),['health','retention','watchdog']);
 for(const r of row.rows)assert.deepEqual(Object.keys(r).sort(),['checked_at','hold_safe','job','last_success','status']);
 const decision=evaluateHoldSnapshot(row.rows,Date.parse(row.rows[0].checked_at));
 assert.equal(decision.code,code,stage);
 assert.equal(decision.ok,code==='HEALTHY',stage);
}
assert.deepEqual(rows.at(-1),{stage:'rollback',ok:true});
console.log('PASS: actual SQL snapshot to alert evaluator; nine states and transactional cleanup');
