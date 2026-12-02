-- Operator-only read-only query, not an API or schedule. Run in tradego2 SQL Editor.
-- No secrets, paths, email addresses or individual trade IDs returned.
SELECT
 (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) AS new_cleanup_enabled,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed') AS unfinished_cleanup,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state='retry') AS retry_jobs,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state='cleaning' AND lease_until<=now()) AS expired_leases,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state='completed' AND next_check_at<=now()) AS due_residue_checks,
 (SELECT count(*) FROM tradego_session_api.security_mail_outbox WHERE state='pending') AS pending_mail,
 (SELECT count(*) FROM tradego_session_api.security_mail_outbox WHERE state='uncertain') AS uncertain_mail,
 (SELECT count(*) FROM tradego_session_api.security_mail_outbox WHERE state='claimed' AND claimed_at<now()-interval '15 minutes') AS stale_mail_claims,
 (SELECT count(*) FROM tradego_session_api.cleanup_finalization_context) AS unexpected_open_contexts,
 EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') AS cron_installed,
 EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') AS net_installed,
 has_function_privilege('authenticated','public.trade_cleanup_worklist()','EXECUTE') AS client_can_run_worker,
 has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE') AS client_can_finalize;
-- Once Cron is explicitly installed: inspect cron.job (jobname, active, schedule only)
-- and cron.job_run_details (status, start_time, end_time only) for the specific job.
-- pg_net HTTP dispatch is not evidence of successful work. Correlate function HTTP status,
-- aggregate response and queue state. Never select command text or secret contents into logs.
