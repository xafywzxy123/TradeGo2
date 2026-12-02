-- Operator only; no command texts or user data. Health runs are operational metadata.
SELECT j.jobid,j.jobname,j.schedule,j.active,j.username,
 (SELECT count(*) FROM cron.job_run_details d WHERE d.jobid=j.jobid AND status='succeeded') AS successes,
 (SELECT count(*) FROM cron.job_run_details d WHERE d.jobid=j.jobid AND status='failed') AS failures,
 (SELECT max(end_time) FROM cron.job_run_details d WHERE d.jobid=j.jobid AND status='succeeded') AS last_success,
 (SELECT max(end_time) FROM cron.job_run_details d WHERE d.jobid=j.jobid AND status='failed') AS last_failure,
 (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) AS cleanup_enabled,
 (SELECT count(*) FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed') AS unfinished_cleanup,
 (SELECT count(*) FROM tradego_session_api.security_mail_outbox WHERE state IN ('pending','claimed','uncertain')) AS unresolved_mail,
 EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') AS pg_net_installed
FROM cron.job j WHERE j.jobname='tradego2-hold-health-44-9-9-16';
-- Zero rows, inactive, failure, or last_success older than 35 minutes require review.
-- Pause only this job before changing HOLD conditions; do not touch other jobs.
-- SELECT cron.alter_job(job_id:=j.jobid,active:=false) FROM cron.job j WHERE j.jobname='tradego2-hold-health-44-9-9-16';
