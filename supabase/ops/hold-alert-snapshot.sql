-- Operator-only read-only snapshot; never grant raw Cron or business table access.
WITH expected(job,jobname,schedule,max_age) AS (VALUES
 ('health','tradego2-hold-health-44-9-9-16','*/15 * * * *',interval '35 minutes'),
 ('watchdog','tradego2-hold-watchdog','5,20,35,50 * * * *',interval '35 minutes'),
 ('retention','tradego2-hold-log-retention','20 2 * * *',interval '26 hours')
), observed AS (
 SELECT e.job,e.schedule,e.max_age,j.jobid,j.active,j.schedule AS actual_schedule,
 max(d.end_time) FILTER(WHERE d.status='succeeded') AS last_success,
 max(d.end_time) FILTER(WHERE d.status='failed') AS last_failure
 FROM expected e LEFT JOIN cron.job j ON j.jobname=e.jobname
 LEFT JOIN cron.job_run_details d ON d.jobid=j.jobid
 GROUP BY e.job,e.schedule,e.max_age,j.jobid,j.active,j.schedule
), safety AS (
 SELECT (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) IS FALSE
 AND NOT EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed')
 AND NOT EXISTS(SELECT 1 FROM tradego_session_api.security_mail_outbox WHERE state IN ('pending','claimed','uncertain'))
 AND NOT EXISTS(SELECT 1 FROM tradego_session_api.cleanup_finalization_context)
 AND NOT has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE')
 AND NOT has_table_privilege('authenticated','public.trades','DELETE')
 AND NOT has_schema_privilege('anon','cron','USAGE')
 AND NOT has_schema_privilege('authenticated','cron','USAGE')
 AND NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net')
 AND current_setting('cron.log_run',true) IS NOT DISTINCT FROM 'on' AS hold_safe
)
SELECT job,CASE WHEN jobid IS NULL THEN 'MISSING'
 WHEN active IS DISTINCT FROM true THEN 'INACTIVE'
 WHEN actual_schedule IS DISTINCT FROM schedule THEN 'WRONG_CADENCE'
 WHEN last_failure IS NOT NULL AND (last_success IS NULL OR last_failure>=last_success) THEN 'UNRECOVERED_FAILURE'
 WHEN last_success IS NULL THEN 'NO_SUCCESS'
 WHEN last_success<now()-max_age THEN 'STALE'
 ELSE 'RECENT_SUCCESS' END AS status,
 to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS checked_at,
 to_char(last_success AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_success,
 hold_safe
FROM observed CROSS JOIN safety ORDER BY job;
