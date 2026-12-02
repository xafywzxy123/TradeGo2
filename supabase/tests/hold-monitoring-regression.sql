-- Only local isolated CI, transactional synthetic operational rows. Never run on hosted.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999 OR EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM cron.job WHERE jobname LIKE 'tradego2-hold-%') THEN RAISE EXCEPTION 'Expected empty isolated runner'; END IF;
END $guard$;
SELECT cron.schedule('tradego2-hold-health-44-9-9-16','*/15 * * * *','SELECT 1');
SELECT cron.schedule('tradego2-hold-watchdog','5,20,35,50 * * * *','SELECT 1');
SELECT cron.schedule('tradego2-hold-log-retention','20 2 * * *','SELECT 1');
SELECT cron.schedule('unrelated-ci-fixture','0 0 * * *','SELECT 1');
-- All run IDs are negative fixture IDs and roll back.
INSERT INTO cron.job_run_details(jobid,runid,status,start_time,end_time)
SELECT j.jobid,v.runid,v.status,now()-v.age-interval '1 second',CASE WHEN v.status='running' THEN NULL ELSE now()-v.age END
FROM (VALUES
 ('tradego2-hold-health-44-9-9-16',-101::bigint,'succeeded',interval '1 minute'),
 ('tradego2-hold-health-44-9-9-16',-102,'succeeded',interval '31 days'),
 ('tradego2-hold-health-44-9-9-16',-103,'succeeded',interval '29 days'),
 ('tradego2-hold-health-44-9-9-16',-104,'failed',interval '91 days'),
 ('tradego2-hold-health-44-9-9-16',-105,'failed',interval '100 days'),
 ('tradego2-hold-health-44-9-9-16',-106,'running',interval '100 days'),
 ('unrelated-ci-fixture',-107,'succeeded',interval '100 days'),
 ('unrelated-ci-fixture',-108,'succeeded',interval '99 days')
) v(name,runid,status,age) JOIN cron.job j ON j.jobname=v.name;
DO $watch$
DECLARE jid bigint; job_active boolean; cadence text; last_ok timestamptz; last_bad timestamptz;
BEGIN
 SELECT jobid,active,schedule INTO jid,job_active,cadence FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
 IF NOT FOUND OR job_active IS DISTINCT FROM true OR cadence IS DISTINCT FROM '*/15 * * * *' THEN RAISE EXCEPTION 'HOLD_MONITOR_INACTIVE_OR_MISSING'; END IF;
 SELECT max(end_time) FILTER(WHERE status='succeeded'),max(end_time) FILTER(WHERE status='failed') INTO last_ok,last_bad FROM cron.job_run_details WHERE jobid=jid;
 IF last_ok IS NULL OR last_ok<clock_timestamp()-interval '35 minutes' THEN RAISE EXCEPTION 'HOLD_MONITOR_STALE'; END IF;
 IF last_bad IS NOT NULL AND last_bad>=last_ok THEN RAISE EXCEPTION 'HOLD_MONITOR_UNRECOVERED_FAILURE'; END IF;
 IF (SELECT c.enabled FROM tradego_session_api.cleanup_control c WHERE singleton) IS DISTINCT FROM false OR EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed') OR EXISTS(SELECT 1 FROM tradego_session_api.security_mail_outbox WHERE state IN ('pending','claimed','uncertain')) OR EXISTS(SELECT 1 FROM tradego_session_api.cleanup_finalization_context) OR has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE') OR has_table_privilege('authenticated','public.trades','DELETE') OR has_schema_privilege('authenticated','cron','USAGE') OR has_schema_privilege('anon','cron','USAGE') OR EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') THEN RAISE EXCEPTION 'HOLD_MONITOR_SAFETY_GATE'; END IF;
END $watch$;
DO $test$ BEGIN
 BEGIN
  UPDATE cron.job_run_details SET end_time=now()-interval '36 minutes' WHERE runid=-101;
  
DECLARE jid bigint; job_active boolean; cadence text; last_ok timestamptz; last_bad timestamptz;
BEGIN
 SELECT jobid,active,schedule INTO jid,job_active,cadence FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
 IF NOT FOUND OR job_active IS DISTINCT FROM true OR cadence IS DISTINCT FROM '*/15 * * * *' THEN RAISE EXCEPTION 'HOLD_MONITOR_INACTIVE_OR_MISSING'; END IF;
 SELECT max(end_time) FILTER(WHERE status='succeeded'),max(end_time) FILTER(WHERE status='failed') INTO last_ok,last_bad FROM cron.job_run_details WHERE jobid=jid;
 IF last_ok IS NULL OR last_ok<clock_timestamp()-interval '35 minutes' THEN RAISE EXCEPTION 'HOLD_MONITOR_STALE'; END IF;
 IF last_bad IS NOT NULL AND last_bad>=last_ok THEN RAISE EXCEPTION 'HOLD_MONITOR_UNRECOVERED_FAILURE'; END IF;
 IF (SELECT c.enabled FROM tradego_session_api.cleanup_control c WHERE singleton) IS DISTINCT FROM false OR EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed') OR EXISTS(SELECT 1 FROM tradego_session_api.security_mail_outbox WHERE state IN ('pending','claimed','uncertain')) OR EXISTS(SELECT 1 FROM tradego_session_api.cleanup_finalization_context) OR has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE') OR has_table_privilege('authenticated','public.trades','DELETE') OR has_schema_privilege('authenticated','cron','USAGE') OR has_schema_privilege('anon','cron','USAGE') OR EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') THEN RAISE EXCEPTION 'HOLD_MONITOR_SAFETY_GATE'; END IF;
END;
  RAISE SQLSTATE 'TG901';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'HOLD_MONITOR_STALE' THEN RAISE; END IF;
 END;
 BEGIN
  UPDATE cron.job_run_details SET end_time=now() WHERE runid=-104;
  
DECLARE jid bigint; job_active boolean; cadence text; last_ok timestamptz; last_bad timestamptz;
BEGIN
 SELECT jobid,active,schedule INTO jid,job_active,cadence FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
 IF NOT FOUND OR job_active IS DISTINCT FROM true OR cadence IS DISTINCT FROM '*/15 * * * *' THEN RAISE EXCEPTION 'HOLD_MONITOR_INACTIVE_OR_MISSING'; END IF;
 SELECT max(end_time) FILTER(WHERE status='succeeded'),max(end_time) FILTER(WHERE status='failed') INTO last_ok,last_bad FROM cron.job_run_details WHERE jobid=jid;
 IF last_ok IS NULL OR last_ok<clock_timestamp()-interval '35 minutes' THEN RAISE EXCEPTION 'HOLD_MONITOR_STALE'; END IF;
 IF last_bad IS NOT NULL AND last_bad>=last_ok THEN RAISE EXCEPTION 'HOLD_MONITOR_UNRECOVERED_FAILURE'; END IF;
 IF (SELECT c.enabled FROM tradego_session_api.cleanup_control c WHERE singleton) IS DISTINCT FROM false OR EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed') OR EXISTS(SELECT 1 FROM tradego_session_api.security_mail_outbox WHERE state IN ('pending','claimed','uncertain')) OR EXISTS(SELECT 1 FROM tradego_session_api.cleanup_finalization_context) OR has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE') OR has_table_privilege('authenticated','public.trades','DELETE') OR has_schema_privilege('authenticated','cron','USAGE') OR has_schema_privilege('anon','cron','USAGE') OR EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') THEN RAISE EXCEPTION 'HOLD_MONITOR_SAFETY_GATE'; END IF;
END;
  RAISE SQLSTATE 'TG901';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'HOLD_MONITOR_UNRECOVERED_FAILURE' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM cron.alter_job(job_id:=j.jobid,active:=false) FROM cron.job j WHERE j.jobname='tradego2-hold-health-44-9-9-16';
  
DECLARE jid bigint; job_active boolean; cadence text; last_ok timestamptz; last_bad timestamptz;
BEGIN
 SELECT jobid,active,schedule INTO jid,job_active,cadence FROM cron.job WHERE jobname='tradego2-hold-health-44-9-9-16';
 IF NOT FOUND OR job_active IS DISTINCT FROM true OR cadence IS DISTINCT FROM '*/15 * * * *' THEN RAISE EXCEPTION 'HOLD_MONITOR_INACTIVE_OR_MISSING'; END IF;
 SELECT max(end_time) FILTER(WHERE status='succeeded'),max(end_time) FILTER(WHERE status='failed') INTO last_ok,last_bad FROM cron.job_run_details WHERE jobid=jid;
 IF last_ok IS NULL OR last_ok<clock_timestamp()-interval '35 minutes' THEN RAISE EXCEPTION 'HOLD_MONITOR_STALE'; END IF;
 IF last_bad IS NOT NULL AND last_bad>=last_ok THEN RAISE EXCEPTION 'HOLD_MONITOR_UNRECOVERED_FAILURE'; END IF;
 IF (SELECT c.enabled FROM tradego_session_api.cleanup_control c WHERE singleton) IS DISTINCT FROM false OR EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed') OR EXISTS(SELECT 1 FROM tradego_session_api.security_mail_outbox WHERE state IN ('pending','claimed','uncertain')) OR EXISTS(SELECT 1 FROM tradego_session_api.cleanup_finalization_context) OR has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE') OR has_table_privilege('authenticated','public.trades','DELETE') OR has_schema_privilege('authenticated','cron','USAGE') OR has_schema_privilege('anon','cron','USAGE') OR EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') THEN RAISE EXCEPTION 'HOLD_MONITOR_SAFETY_GATE'; END IF;
END;
  RAISE SQLSTATE 'TG901';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'HOLD_MONITOR_INACTIVE_OR_MISSING' THEN RAISE; END IF;
 END;
END $test$;
-- Only terminal execution metadata of the three named HOLD jobs. Keep latest success/failure for each.
WITH ranked AS (
 SELECT d.runid,d.jobid,d.status,d.end_time,row_number() OVER(PARTITION BY d.jobid,d.status ORDER BY d.end_time DESC,d.runid DESC) AS rn
 FROM cron.job_run_details d JOIN cron.job j ON j.jobid=d.jobid
 WHERE j.jobname IN ('tradego2-hold-health-44-9-9-16','tradego2-hold-watchdog','tradego2-hold-log-retention') AND d.status IN ('succeeded','failed') AND d.end_time IS NOT NULL
), expired AS (
 SELECT runid,jobid FROM ranked WHERE rn>1 AND end_time<now()-CASE WHEN status='succeeded' THEN interval '30 days' ELSE interval '90 days' END
)
DELETE FROM cron.job_run_details d USING expired e WHERE d.runid=e.runid AND d.jobid=e.jobid;
DO $$ BEGIN
 IF (SELECT array_agg(runid ORDER BY runid) FROM cron.job_run_details WHERE runid BETWEEN -108 AND -101)
 IS DISTINCT FROM ARRAY[-108,-107,-106,-104,-103,-101]::bigint[] THEN RAISE EXCEPTION 'Retention scope or latest-failure protection failed'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: watchdog stale/inactive/unrecovered alert and named log retention, latest status and unrelated logs retained' AS result;
