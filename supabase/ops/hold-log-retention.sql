-- Only terminal execution metadata of the three named HOLD jobs. Keep latest success/failure for each.
WITH ranked AS (
 SELECT d.runid,d.jobid,d.status,d.end_time,row_number() OVER(PARTITION BY d.jobid,d.status ORDER BY d.end_time DESC,d.runid DESC) AS rn
 FROM cron.job_run_details d JOIN cron.job j ON j.jobid=d.jobid
 WHERE j.jobname IN ('tradego2-hold-health-44-9-9-16','tradego2-hold-watchdog','tradego2-hold-log-retention') AND d.status IN ('succeeded','failed') AND d.end_time IS NOT NULL
), expired AS (
 SELECT runid,jobid FROM ranked WHERE rn>1 AND end_time<now()-CASE WHEN status='succeeded' THEN interval '30 days' ELSE interval '90 days' END
)
DELETE FROM cron.job_run_details d USING expired e WHERE d.runid=e.runid AND d.jobid=e.jobid;
