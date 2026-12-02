-- Disposable CI only. Validate privileges, not merely successful DDL.
DO $test$
DECLARE f oid; item record; role_name text; privilege_name text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('public.my_report_publication_state(uuid)',false,'authenticated'),
 ('public.reserve_my_report_publication(uuid,text,uuid,text)',false,'authenticated'),
 ('public.commit_my_report_publication(uuid,uuid,bigint)',false,'authenticated'),
 ('public.retired_report_objects()',false,'service_role'),
 ('public.report_gc_remaining(text[])',false,'service_role'),
 ('tradego_session_api.publication_state(uuid)',true,'authenticated'),
 ('tradego_session_api.reserve_publication(uuid,text,uuid,text)',true,'authenticated'),
 ('tradego_session_api.commit_publication(uuid,uuid,bigint)',true,'authenticated'),
 ('tradego_session_api.retired_report_objects()',true,'service_role'),
 ('tradego_session_api.report_gc_remaining(text[])',true,'service_role')
 ) AS checks(signature,definer,permitted) LOOP
  f:=to_regprocedure(item.signature);
  IF f IS NULL OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND prosecdef=item.definer AND proconfig @> ARRAY['search_path=""']) THEN
   RAISE EXCEPTION 'Report function mode/search_path mismatch: %',item.signature;
  END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF has_function_privilege(role_name,f,'EXECUTE') IS DISTINCT FROM (role_name=item.permitted) THEN
    RAISE EXCEPTION 'Unexpected report RPC grant: %, %',item.signature,role_name;
   END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
   WHERE p.oid=f AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
   RAISE EXCEPTION 'PUBLIC execute granted: %',item.signature;
  END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='tradego_session_api.report_publications'::regclass AND relrowsecurity) THEN
  RAISE EXCEPTION 'Report publication RLS disabled';
 END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
   IF has_table_privilege(role_name,'tradego_session_api.report_publications',privilege_name) THEN
    RAISE EXCEPTION 'Unexpected direct report table privilege: %, %',role_name,privilege_name;
   END IF;
  END LOOP;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
 AND policyname='tradego_report_publication_immutable' AND permissive='RESTRICTIVE' AND cmd='UPDATE'
 AND roles @> ARRAY['authenticated']::name[] AND qual IS NOT NULL AND with_check IS NOT NULL) THEN
  RAISE EXCEPTION 'Immutable report Storage update fence absent';
 END IF;
 RAISE NOTICE 'PASS: report candidate ACL, RLS, invoker/definer separation and immutable Storage fence';
END
$test$;

-- Exercise the permission predicate, not just its catalog metadata.
-- Random nonexistent cycle mimics the legacy Storage API regression fixture.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',true);
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000901","role":"authenticated"}',true);
DO $test$
DECLARE prefix text:='00000000-0000-4000-8000-000000000901/00000000-0000-4000-8000-000000000902/';
BEGIN
 IF tradego_session_api.report_path_allowed(prefix||'report.pdf',false) IS DISTINCT FROM true
 OR tradego_session_api.report_path_allowed(prefix||'report.pdf',true) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Legacy report permission unexpectedly denied';
 END IF;
 IF tradego_session_api.report_path_allowed(prefix||'report-pub-00000000-0000-4000-8000-000000000903.pdf',true) IS DISTINCT FROM false THEN
  RAISE EXCEPTION 'Unreserved generation allowed';
 END IF;
 IF tradego_session_api.report_path_allowed('00000000-0000-4000-8000-000000000904/00000000-0000-4000-8000-000000000902/report.pdf',false) IS DISTINCT FROM false THEN
  RAISE EXCEPTION 'Foreign path allowed';
 END IF;
 RAISE NOTICE 'PASS: actual report path predicate legacy read/write, unreserved and foreign rejection';
END
$test$;
ROLLBACK;
