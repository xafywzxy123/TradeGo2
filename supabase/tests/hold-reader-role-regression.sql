-- Isolated CI only. Candidate read-only snapshot design, NOT a hosted migration.
BEGIN;
DO $guard$ BEGIN
 IF current_user <> 'postgres' OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
 OR EXISTS(SELECT 1 FROM auth.users)
 OR EXISTS(SELECT 1 FROM cron.job WHERE jobname LIKE 'tradego2-hold-%')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='tradego_hold_ci_reader')
 OR to_regnamespace('tradego_hold_ci') IS NOT NULL THEN
  RAISE EXCEPTION 'Expected disposable empty replay database';
 END IF;
END $guard$;
CREATE ROLE tradego_hold_ci_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA tradego_hold_ci AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA tradego_hold_ci FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE tradego_hold_ci.snapshot (
 job text PRIMARY KEY CHECK(job IN ('health','watchdog','retention')),
 status text NOT NULL CHECK(status IN ('RECENT_SUCCESS','MISSING','INACTIVE','WRONG_CADENCE','UNRECOVERED_FAILURE','NO_SUCCESS','STALE')),
 checked_at timestamptz NOT NULL,
 last_success timestamptz,
 hold_safe boolean NOT NULL
);
REVOKE ALL ON TABLE tradego_hold_ci.snapshot FROM PUBLIC,anon,authenticated,service_role,tradego_hold_ci_reader;
ALTER TABLE tradego_hold_ci.snapshot ENABLE ROW LEVEL SECURITY;
CREATE POLICY reader_select ON tradego_hold_ci.snapshot FOR SELECT TO tradego_hold_ci_reader USING (true);
GRANT USAGE ON SCHEMA tradego_hold_ci TO tradego_hold_ci_reader;
GRANT SELECT ON TABLE tradego_hold_ci.snapshot TO tradego_hold_ci_reader;
INSERT INTO tradego_hold_ci.snapshot SELECT job,'RECENT_SUCCESS',now(),now(),true FROM (VALUES ('health'),('watchdog'),('retention')) AS x(job);
DO $acl$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='tradego_hold_ci_reader' AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='tradego_hold_ci_reader'))
 OR has_schema_privilege('tradego_hold_ci_reader','cron','USAGE')
 OR has_schema_privilege('tradego_hold_ci_reader','tradego_session_api','USAGE')
 OR has_schema_privilege('tradego_hold_ci_reader','tradego_private','USAGE')
 OR has_function_privilege('tradego_hold_ci_reader','public.finalize_trade_cleanup(uuid)','EXECUTE')
 OR has_table_privilege('tradego_hold_ci_reader','public.trades','SELECT,INSERT,UPDATE,DELETE')
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name) WHERE has_schema_privilege(r.role_name,'tradego_hold_ci','USAGE') OR has_table_privilege(r.role_name,'tradego_hold_ci.snapshot','SELECT,INSERT,UPDATE,DELETE'))
 THEN RAISE EXCEPTION 'HOLD snapshot role ACL failure'; END IF;
END $acl$;
-- PostgreSQL 16+ CREATEROLE does not imply SET on newly created roles.
-- Grant the disposable CI session explicit switch-only membership; never grant postgres to reader.
GRANT tradego_hold_ci_reader TO postgres WITH SET TRUE;
GRANT tradego_hold_ci_reader TO postgres WITH INHERIT FALSE;
DO $membership$ BEGIN
 IF NOT pg_has_role('postgres','tradego_hold_ci_reader','SET')
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles WHERE rolname='tradego_hold_ci_reader') AND member<>(SELECT oid FROM pg_roles WHERE rolname='postgres'))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='tradego_hold_ci_reader'))
 THEN RAISE EXCEPTION 'Invalid CI-only role membership'; END IF;
END $membership$;
SET LOCAL ROLE tradego_hold_ci_reader;
DO $test$ BEGIN
 IF current_user <> 'tradego_hold_ci_reader' THEN RAISE EXCEPTION 'Incorrect active test role'; END IF;
 IF (SELECT count(*) FROM tradego_hold_ci.snapshot WHERE hold_safe AND status='RECENT_SUCCESS')<>3 THEN RAISE EXCEPTION 'Reader cannot access exact aggregate rows'; END IF;
 BEGIN
  INSERT INTO tradego_hold_ci.snapshot VALUES ('health','STALE',now(),NULL,false);
  RAISE EXCEPTION 'Reader could insert snapshot';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE tradego_hold_ci.snapshot SET hold_safe=false;
  RAISE EXCEPTION 'Reader could update snapshot';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  DELETE FROM tradego_hold_ci.snapshot;
  RAISE EXCEPTION 'Reader could delete snapshot';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM public.trades LIMIT 1;
  RAISE EXCEPTION 'Reader could read trades';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM auth.users LIMIT 1;
  RAISE EXCEPTION 'Reader could read auth users';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM storage.objects LIMIT 1;
  RAISE EXCEPTION 'Reader could read storage';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM cron.job LIMIT 1;
  RAISE EXCEPTION 'Reader could read raw scheduler';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM tradego_session_api.security_mail_outbox LIMIT 1;
  RAISE EXCEPTION 'Reader could read mail';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $deny$ BEGIN
 BEGIN
  PERFORM 1 FROM tradego_hold_ci.snapshot LIMIT 1;
  RAISE EXCEPTION 'Authenticated can read operator snapshot';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $deny$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $deny$ BEGIN
 BEGIN
  PERFORM 1 FROM tradego_hold_ci.snapshot LIMIT 1;
  RAISE EXCEPTION 'Anon can read operator snapshot';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $deny$;
RESET ROLE;
ROLLBACK;
DO $rollback$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='tradego_hold_ci_reader') OR to_regnamespace('tradego_hold_ci') IS NOT NULL THEN
  RAISE EXCEPTION 'CI test objects survived rollback';
 END IF;
END $rollback$;
SELECT 'PASS: dedicated no-login HOLD reader, aggregate-only SELECT, raw data/write denied, no inherited roles, rollback' AS result;
