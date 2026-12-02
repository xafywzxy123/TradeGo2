// Disposable local CI only: real separate TCP login with a random limited credential.
// Never use this fixture on a hosted project or as a production credential issuer.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {interpretProbeResult} from '../ops/hold-external-probe.mjs';
assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
assert.equal(process.env.PGHOST,'127.0.0.1');
assert.equal(process.env.PGPORT,'54322');
assert.equal(process.env.PGUSER,'postgres');
assert.equal(process.env.PGDATABASE,'postgres');
assert.equal(process.env.PGPASSWORD,'postgres');
const role='tradego_hold_ci_login', schema='tradego_hold_ci_transport';
const password=randomBytes(32).toString('hex');
const invoke=(user,pw,sql)=>spawnSync('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p','54322','-U',user,'-d','postgres'],{
 input:sql,encoding:'utf8',timeout:15000,
 env:{PATH:process.env.PATH,LANG:'C',LC_ALL:'C',PGCONNECT_TIMEOUT:'5',PGPASSWORD:pw}
});
const admin=(sql)=>invoke('postgres','postgres',sql);
const reader=(sql,pw=password)=>invoke(role,pw,sql);
const ok=(r,label)=>{assert.equal(r.status,0,label);return r.stdout.trim()};
const denied=(r,label)=>{assert.notEqual(r.status,0,label);assert.match(r.stderr,/permission denied|password authentication failed|not permitted to log in/i,label)};
const query=readFileSync(new URL('../ops/hold-alert-snapshot.sql',import.meta.url),'utf8').trim();
assert.ok(query.endsWith(';'));
assert.equal(ok(admin(`SELECT current_user='postgres'
 AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999
 AND NOT EXISTS(SELECT 1 FROM auth.users)
 AND NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname LIKE 'tradego2-hold-%')
 AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='${role}')
 AND to_regnamespace('${schema}') IS NULL
 AND (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) IS FALSE;`),'disposable database guard'),'t');
let created=false;
try{
 ok(admin(`BEGIN;
 CREATE ROLE ${role} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1 PASSWORD '${password}';
 ALTER ROLE ${role} SET default_transaction_read_only=on;
 ALTER ROLE ${role} SET statement_timeout='5s';
 CREATE SCHEMA ${schema} AUTHORIZATION postgres;
 REVOKE ALL ON SCHEMA ${schema} FROM PUBLIC,anon,authenticated,service_role;
 CREATE TABLE ${schema}.snapshot AS ${query}
 ALTER TABLE ${schema}.snapshot ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON TABLE ${schema}.snapshot FROM PUBLIC,anon,authenticated,service_role,${role};
 CREATE POLICY reader_select ON ${schema}.snapshot FOR SELECT TO ${role} USING (true);
 GRANT USAGE ON SCHEMA ${schema} TO ${role};
 GRANT SELECT ON TABLE ${schema}.snapshot TO ${role};
 COMMIT;`),'disposable reader setup');
 created=true;
 assert.equal(ok(reader('SELECT session_user=current_user AND current_user=\''+role+'\';'),'actual independent login'),'t');
 const probeResult=reader(`SELECT jsonb_agg(s ORDER BY job) FROM ${schema}.snapshot s;`);
 const rows=JSON.parse(ok(probeResult,'restricted aggregate read'));
 assert.equal(interpretProbeResult(probeResult).code,'MISSING');
 assert.deepEqual(rows.map(x=>x.job),['health','retention','watchdog']);
 for(const row of rows){
  assert.deepEqual(Object.keys(row).sort(),['checked_at','hold_safe','job','last_success','status']);
  assert.equal(row.status,'MISSING');
  assert.equal(row.hold_safe,true);
 }
 assert.equal(ok(admin(`SELECT NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='${role}'))
 AND NOT has_function_privilege('${role}','public.finalize_trade_cleanup(uuid)','EXECUTE')
 AND NOT has_table_privilege('${role}','public.trades','SELECT,INSERT,UPDATE,DELETE');`),'membership and destructive RPC gate'),'t');
 for(const sql of ['SET ROLE postgres;','SET ROLE authenticated;','SELECT 1 FROM public.trades LIMIT 1;','SELECT 1 FROM auth.users LIMIT 1;','SELECT 1 FROM storage.objects LIMIT 1;','SELECT 1 FROM cron.job LIMIT 1;','SELECT 1 FROM tradego_session_api.security_mail_outbox LIMIT 1;',`SET default_transaction_read_only=off; UPDATE ${schema}.snapshot SET hold_safe=false;`]){
  denied(reader(sql),'reader denied protected operation');
 }
 denied(reader('SELECT 1;',randomBytes(32).toString('hex')),'wrong credential denied');
 const rotated=randomBytes(32).toString('hex');
 ok(admin(`ALTER ROLE ${role} PASSWORD '${rotated}';`),'rotate disposable credential');
 denied(reader('SELECT 1;'),'previous credential denied after rotation');
 assert.equal(ok(reader('SELECT 1;',rotated),'rotated credential succeeds'),'1');
 ok(admin(`ALTER ROLE ${role} NOLOGIN;`),'disable disposable login');
 denied(reader('SELECT 1;',rotated),'disabled credential denied');
} finally {
 if(created){
  ok(admin(`BEGIN; DROP TABLE ${schema}.snapshot; DROP SCHEMA ${schema}; DROP ROLE ${role}; COMMIT;`),'fixture cleanup');
  assert.equal(ok(admin(`SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='${role}') AND to_regnamespace('${schema}') IS NULL;`),'cleanup verification'),'t');
 }
}
console.log('PASS: separate local password-authenticated reader; aggregate only, escalation/data/write denied, bad/rotated/disabled credential behavior verified, fixture removed');
