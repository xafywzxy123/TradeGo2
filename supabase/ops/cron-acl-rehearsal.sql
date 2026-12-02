-- MANUAL HOSTED REHEARSAL ONLY, not a migration. Do not run as a scheduled job.
-- Observed managed net grants in tradego2 survive postgres REVOKE. No credential creation here.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
REVOKE ALL ON SCHEMA net,cron FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA net,cron FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA net,cron FROM PUBLIC,anon,authenticated;
DO $$
BEGIN
 IF has_schema_privilege('anon','net','USAGE') OR has_schema_privilege('authenticated','net','USAGE')
 OR has_schema_privilege('anon','cron','USAGE') OR has_schema_privilege('authenticated','cron','USAGE')
 OR has_table_privilege('anon','net.http_request_queue','SELECT')
 OR has_table_privilege('authenticated','net.http_request_queue','SELECT')
 OR has_table_privilege('authenticated','net._http_response','SELECT')
 THEN RAISE EXCEPTION 'Client grants remain; stop, rollback, do not put credentials in pg_net'; END IF;
END $$;
ROLLBACK;
-- If the assertion fails, explicitly ROLLBACK in the same session; verify installed count remains zero.
