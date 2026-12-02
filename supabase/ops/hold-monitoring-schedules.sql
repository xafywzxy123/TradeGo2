-- OPERATOR ONLY: already active in hosted tradego2; never execute on old TradeGo.
SELECT cron.schedule('tradego2-hold-log-retention','20 2 * * *',$cmd$-- Only terminal execution metadata of the three named HOLD jobs. Keep latest success/failure for each.
WITH ranked AS (
 SELECT d.runid,d.jobid,d.status,d.end_time,row_number() OVER(PARTITION BY d.jobid,d.status ORDER BY d.end_time DESC,d.runid DESC) AS rn
 FROM cron.job_run_details d JOIN cron.job j ON j.jobid=d.jobid
 WHERE j.jobname IN ('tradego2-hold-health-44-9-9-16','tradego2-hold-watchdog','tradego2-hold-log-retention') AND d.status IN ('succeeded','failed') AND d.end_time IS NOT NULL
), expired AS (
 SELECT runid,jobid FROM ranked WHERE rn>1 AND end_time<now()-CASE WHEN status='succeeded' THEN interval '30 days' ELSE interval '90 days' END
)
DELETE FROM cron.job_run_details d USING expired e WHERE d.runid=e.runid AND d.jobid=e.jobid;$cmd$);

-- OPERATOR ONLY: already active in hosted tradego2; never execute on old TradeGo.
SELECT cron.schedule('tradego2-hold-watchdog','5,20,35,50 * * * *',$cmd$BEGIN READ ONLY;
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
COMMIT;$cmd$);
