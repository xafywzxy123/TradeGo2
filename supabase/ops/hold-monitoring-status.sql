-- Operator-only, read-only aggregate status. No command contents or secrets.
-- RECENT_SUCCESS includes initial rehearsals; confirm aligned production runs separately.
WITH expected(jobname,schedule,max_age) AS (VALUES
 ('tradego2-hold-health-44-9-9-16','*/15 * * * *',interval '35 minutes'),
 ('tradego2-hold-watchdog','5,20,35,50 * * * *',interval '35 minutes'),
 ('tradego2-hold-log-retention','20 2 * * *',interval '26 hours')
), observed AS (
 SELECT e.jobname,e.schedule AS expected_schedule,e.max_age,j.jobid,j.active,j.schedule AS actual_schedule,j.username,
 count(d.runid) FILTER(WHERE d.status='succeeded') AS successes,
 count(d.runid) FILTER(WHERE d.status='failed') AS failures,
 max(d.end_time) FILTER(WHERE d.status='succeeded') AS last_success,
 max(d.end_time) FILTER(WHERE d.status='failed') AS last_failure
 FROM expected e LEFT JOIN cron.job j ON j.jobname=e.jobname LEFT JOIN cron.job_run_details d ON d.jobid=j.jobid
 GROUP BY e.jobname,e.schedule,e.max_age,j.jobid,j.active,j.schedule,j.username
)
SELECT jobname,expected_schedule,actual_schedule,active,username,successes,failures,last_success,last_failure,
 CASE WHEN jobid IS NULL THEN 'MISSING'
 WHEN active IS DISTINCT FROM true THEN 'INACTIVE'
 WHEN actual_schedule IS DISTINCT FROM expected_schedule THEN 'WRONG_CADENCE'
 WHEN last_failure IS NOT NULL AND (last_success IS NULL OR last_failure>=last_success) THEN 'UNRECOVERED_FAILURE'
 WHEN last_success IS NULL THEN 'NO_SUCCESS'
 WHEN last_success<now()-max_age THEN 'STALE'
 ELSE 'RECENT_SUCCESS' END AS status
FROM observed ORDER BY jobname;
