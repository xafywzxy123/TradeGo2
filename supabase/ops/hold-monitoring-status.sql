-- Operator-only aggregate status. No command contents or secrets.
SELECT j.jobname,j.active,j.schedule,
 count(d.runid) FILTER(WHERE d.status='succeeded') AS successes,
 count(d.runid) FILTER(WHERE d.status='failed') AS failures,
 max(d.end_time) FILTER(WHERE d.status='succeeded') AS last_success,
 max(d.end_time) FILTER(WHERE d.status='failed') AS last_failure
FROM cron.job j LEFT JOIN cron.job_run_details d ON j.jobid=d.jobid
WHERE j.jobname IN ('tradego2-hold-health-44-9-9-16','tradego2-hold-watchdog','tradego2-hold-log-retention')
GROUP BY j.jobname,j.active,j.schedule ORDER BY j.jobname;
