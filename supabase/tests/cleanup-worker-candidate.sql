-- ISOLATED CANDIDATE ONLY. No hosted install, no automatic runner.
ALTER TABLE tradego_session_api.trade_cleanup_jobs ADD COLUMN next_check_at timestamptz NOT NULL DEFAULT now();
CREATE FUNCTION tradego_session_api.my_cleanup_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE jobs jsonb; enabled boolean;
BEGIN
 IF NOT tradego_session_api.allowed() THEN RAISE EXCEPTION 'Valid session required' USING ERRCODE='42501'; END IF;
 SELECT c.enabled INTO enabled FROM tradego_session_api.cleanup_control c WHERE singleton;
 SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.created_at DESC),'[]'::jsonb) INTO jobs FROM (
 SELECT trade_id,cycle_id,state,attempts,created_at,completed_at FROM tradego_session_api.trade_cleanup_jobs
 WHERE user_id=auth.uid() AND state<>'completed'
 UNION ALL
 SELECT * FROM (SELECT trade_id,cycle_id,state,attempts,created_at,completed_at FROM tradego_session_api.trade_cleanup_jobs
 WHERE user_id=auth.uid() AND state='completed' ORDER BY completed_at DESC LIMIT 30) recent
 ) j;
 RETURN jsonb_build_object('enabled',coalesce(enabled,false),'jobs',jobs);
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.my_cleanup_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.my_cleanup_status() TO authenticated;
CREATE FUNCTION public.my_trade_cleanup_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.my_cleanup_status();
REVOKE ALL ON FUNCTION public.my_trade_cleanup_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_trade_cleanup_status() TO authenticated;
CREATE FUNCTION tradego_session_api.cleanup_worklist() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.next_check_at,j.trade_id),'[]'::jsonb) FROM (
 SELECT trade_id,user_id,cycle_id,state,next_check_at FROM tradego_session_api.trade_cleanup_jobs
 WHERE next_check_at<=now() AND (state<>'cleaning' OR lease_until<=now())
 ORDER BY next_check_at,trade_id LIMIT 20
) j $$;
CREATE FUNCTION tradego_session_api.claim_cleanup_work(p_trade_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; plan jsonb; reports jsonb;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id FOR UPDATE;
 IF NOT FOUND OR j.state='completed' OR (j.state='cleaning' AND j.lease_until>clock_timestamp()) THEN RETURN NULL; END IF;
 IF j.state='verified' THEN UPDATE tradego_session_api.trade_cleanup_jobs SET state='retry' WHERE trade_id=j.trade_id; END IF;
 plan:=tradego_session_api.claim_trade_cleanup(p_trade_id);
 IF plan IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(o.name ORDER BY o.name),'[]'::jsonb) INTO reports FROM storage.objects o
 WHERE o.bucket_id='trade-reports' AND starts_with(o.name,j.user_id::text||'/'||j.cycle_id::text||'/');
 RETURN plan||jsonb_build_object('report_paths',reports);
END $$;
CREATE FUNCTION tradego_session_api.defer_cleanup_check(p_trade_id uuid,p_success boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 UPDATE tradego_session_api.trade_cleanup_jobs SET next_check_at=clock_timestamp()+CASE
 WHEN state='completed' AND p_success THEN interval '5 minutes' ELSE interval '30 seconds' END WHERE trade_id=p_trade_id;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.cleanup_worklist(),tradego_session_api.claim_cleanup_work(uuid),tradego_session_api.defer_cleanup_check(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.cleanup_worklist(),tradego_session_api.claim_cleanup_work(uuid),tradego_session_api.defer_cleanup_check(uuid,boolean) TO service_role;
CREATE FUNCTION public.trade_cleanup_worklist() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.cleanup_worklist();
CREATE FUNCTION public.claim_trade_cleanup_work(p_trade_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.claim_cleanup_work(p_trade_id);
CREATE FUNCTION public.defer_trade_cleanup_check(p_trade_id uuid,p_success boolean) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.defer_cleanup_check(p_trade_id,p_success);
REVOKE ALL ON FUNCTION public.trade_cleanup_worklist(),public.claim_trade_cleanup_work(uuid),public.defer_trade_cleanup_check(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trade_cleanup_worklist(),public.claim_trade_cleanup_work(uuid),public.defer_trade_cleanup_check(uuid,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
