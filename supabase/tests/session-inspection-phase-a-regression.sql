DO $$
DECLARE u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); sid2 uuid:=gen_random_uuid(); foreign_sid uuid:=gen_random_uuid(); n bigint;
BEGIN
 BEGIN
  IF has_function_privilege('anon','public.list_my_login_sessions()','EXECUTE')
   OR has_function_privilege('anon','public.current_tradego_session_allowed()','EXECUTE')
   OR has_table_privilege('authenticated','tradego_session_api.revoked_sessions','SELECT')
   OR has_table_privilege('authenticated','auth.sessions','SELECT')
   OR has_table_privilege('authenticated','public.trades','DELETE')
   OR to_regprocedure('public.revoke_my_other_tradego_session(uuid)') IS NOT NULL
   OR to_regprocedure('public.lock_my_trade_cleanup(uuid,integer,text)') IS NOT NULL
   OR EXISTS(SELECT 1 FROM pg_policies WHERE policyname='tradego_live_session') THEN
    RAISE EXCEPTION 'Unexpected phase A permissions'; END IF;
  INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES
   (u,u::text||'@example.invalid','{}','{}'),(v,v::text||'@example.invalid','{}','{}');
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at,user_agent,not_after) VALUES
   (sid,u,now(),now(),'Android fixture',now()+interval '1 hour'),
   (sid2,u,now(),now(),'Windows fixture',now()+interval '1 hour'),
   (foreign_sid,v,now(),now(),'Android fixture',now()+interval '1 hour');
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',sid,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  IF NOT public.current_tradego_session_allowed() THEN RAISE EXCEPTION 'Valid session denied'; END IF;
  SELECT count(*) INTO n FROM public.list_my_login_sessions();
  IF n<>2 OR (SELECT count(*) FROM public.list_my_login_sessions() WHERE is_current AND session_id=sid)<>1
   OR EXISTS(SELECT 1 FROM public.list_my_login_sessions() WHERE session_id=foreign_sid)
   THEN RAISE EXCEPTION 'Session list isolation failed'; END IF;
  IF (SELECT optional_security_email FROM public.user_settings WHERE user_id=u) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Default preference missing'; END IF;
  UPDATE public.user_settings SET optional_security_email=false WHERE user_id=u;
  IF NOT FOUND OR (SELECT optional_security_email FROM public.user_settings WHERE user_id=u) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Opt out failed'; END IF;
  UPDATE public.user_settings SET optional_security_email=false WHERE user_id=v;
  IF FOUND THEN RAISE EXCEPTION 'Foreign preference update matched'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',foreign_sid,'role','authenticated')::text,true);
  IF public.current_tradego_session_allowed() THEN RAISE EXCEPTION 'Foreign session accepted'; END IF;
  BEGIN PERFORM public.list_my_login_sessions(); RAISE SQLSTATE 'TG901'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF (SELECT optional_security_email FROM public.user_settings WHERE user_id=v) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Foreign preference changed'; END IF;
  RAISE SQLSTATE 'TG011';
 EXCEPTION WHEN SQLSTATE 'TG011' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE id IN (u,v)) OR EXISTS(SELECT 1 FROM auth.sessions WHERE id IN (sid,sid2,foreign_sid)) THEN RAISE EXCEPTION 'Fixture rollback failed'; END IF;
END $$;
SELECT 'PASS: phase A session isolation, preference, restricted grants and rollback' AS result;
