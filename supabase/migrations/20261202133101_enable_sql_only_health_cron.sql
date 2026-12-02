-- SQL-only monitoring. No pg_net, secrets, scheduled network requests or business mutations.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
REVOKE ALL ON SCHEMA cron FROM PUBLIC,anon,authenticated;
DO $$
BEGIN
 IF has_schema_privilege('anon','cron','USAGE') OR has_schema_privilege('authenticated','cron','USAGE') THEN RAISE EXCEPTION 'Client cron schema access remains'; END IF;
 IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net') THEN RAISE EXCEPTION 'Unexpected pg_net'; END IF;
END $$;
