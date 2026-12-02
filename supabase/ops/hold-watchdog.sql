BEGIN READ ONLY;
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
COMMIT;
