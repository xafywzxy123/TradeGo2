-- Hosted HOLD readiness audit. Read-only, no secrets, no user IDs, no job commands.
BEGIN READ ONLY;
SELECT (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) AS cleanup_enabled,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed') AS unfinished,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state='retry') AS retries,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state='cleaning' AND lease_until<=now()) AS expired_leases,
 (SELECT count(*) FROM tradego_session_api.cleanup_finalization_context) AS open_contexts,
 EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') AS pg_net_installed,
 EXISTS(SELECT 1 FROM pg_extension WHERE extname='supabase_vault') AS vault_installed,
 has_function_privilege('authenticated','public.trade_cleanup_worklist()','EXECUTE') AS client_can_run_worker,
 has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE') AS client_can_finalize,
 has_table_privilege('authenticated','public.trades','DELETE') AS client_can_hard_delete;
SELECT j.jobname,j.schedule,j.active,count(d.runid) AS runs_24h,
 count(*) FILTER(WHERE d.status='succeeded') AS succeeded_24h,
 count(*) FILTER(WHERE d.status='failed') AS failed_24h,max(d.end_time) AS last_end
 FROM cron.job j LEFT JOIN cron.job_run_details d ON d.jobid=j.jobid AND d.start_time>=now()-interval '24 hours'
 GROUP BY j.jobname,j.schedule,j.active ORDER BY j.jobname;
COMMIT;
