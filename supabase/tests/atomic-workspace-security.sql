-- Candidate security assertions, disposable environment only.
DO $test$
DECLARE f oid:= 'public.my_tradego_workspace_snapshot(boolean)'::regprocedure;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND provolatile='s' AND NOT prosecdef AND proconfig @> ARRAY['search_path=""']) THEN
  RAISE EXCEPTION 'snapshot must be STABLE invoker with empty search_path';
 END IF;
 IF has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('service_role',f,'EXECUTE') OR NOT has_function_privilege('authenticated',f,'EXECUTE') THEN
  RAISE EXCEPTION 'unexpected snapshot API grants';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=f AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'PUBLIC execute granted'; END IF;
END
$test$;
