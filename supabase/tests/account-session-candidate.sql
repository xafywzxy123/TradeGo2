-- Candidate only. Install on disposable local CI after full migration replay.
-- Do not apply to hosted projects before isolated verification and migration review.
CREATE SCHEMA tradego_session_api;
REVOKE ALL ON SCHEMA tradego_session_api FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA tradego_session_api TO authenticated;
-- App-specific denylist. No mutation of GoTrue managed auth tables.
CREATE TABLE tradego_session_api.revoked_sessions (
 session_id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 revoked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tradego_session_api.revoked_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tradego_session_api.revoked_sessions FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION tradego_session_api.allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
   SELECT 1 FROM auth.sessions s
   WHERE s.user_id=auth.uid() AND s.id::text=auth.jwt()->>'session_id'
   AND (s.not_after IS NULL OR s.not_after>now())
   AND NOT EXISTS (SELECT 1 FROM tradego_session_api.revoked_sessions r WHERE r.session_id=s.id AND r.user_id=s.user_id)
 )
$$;
REVOKE ALL ON FUNCTION tradego_session_api.allowed() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.allowed() TO authenticated;
CREATE FUNCTION public.current_tradego_session_allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT tradego_session_api.allowed() $$;
REVOKE ALL ON FUNCTION public.current_tradego_session_allowed() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.current_tradego_session_allowed() TO authenticated;
CREATE FUNCTION tradego_session_api.revoke_own_other_session(p_session_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF NOT tradego_session_api.allowed() THEN RAISE EXCEPTION 'Valid own session required' USING ERRCODE='42501'; END IF;
 IF p_session_id IS NULL OR p_session_id::text=auth.jwt()->>'session_id' THEN
   RAISE EXCEPTION 'Use local logout for current session' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p_session_id AND s.user_id=auth.uid()) THEN
   RAISE EXCEPTION 'Session unavailable' USING ERRCODE='42501';
 END IF;
 INSERT INTO tradego_session_api.revoked_sessions(session_id,user_id) VALUES(p_session_id,auth.uid()) ON CONFLICT(session_id) DO NOTHING;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.revoke_own_other_session(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.revoke_own_other_session(uuid) TO authenticated;
CREATE FUNCTION public.revoke_my_other_tradego_session(p_session_id uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT tradego_session_api.revoke_own_other_session(p_session_id) $$;
REVOKE ALL ON FUNCTION public.revoke_my_other_tradego_session(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.revoke_my_other_tradego_session(uuid) TO authenticated;
CREATE FUNCTION tradego_session_api.list_own_sessions()
RETURNS TABLE(session_id uuid,device_label text,created_at timestamptz,last_refreshed_at timestamptz,is_current boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE uid uuid:=auth.uid(); sid text:=auth.jwt()->>'session_id';
BEGIN
 IF NOT tradego_session_api.allowed() THEN
   RAISE EXCEPTION 'Valid own session required' USING ERRCODE='42501';
 END IF;
 RETURN QUERY SELECT s.id,CASE
   WHEN s.user_agent ILIKE '%Android%' THEN 'Android 浏览器'
   WHEN s.user_agent ILIKE '%iPhone%' OR s.user_agent ILIKE '%iPad%' THEN 'iOS 浏览器'
   WHEN s.user_agent ILIKE '%Windows%' THEN 'Windows 浏览器'
   WHEN s.user_agent ILIKE '%Macintosh%' THEN 'macOS 浏览器'
   ELSE '其他浏览器或客户端' END,
   s.created_at,coalesce(s.refreshed_at AT TIME ZONE 'UTC',s.updated_at),s.id::text=sid
 FROM auth.sessions s WHERE s.user_id=uid AND (s.not_after IS NULL OR s.not_after>now())
 AND NOT EXISTS(SELECT 1 FROM tradego_session_api.revoked_sessions r WHERE r.session_id=s.id AND r.user_id=uid)
 ORDER BY (s.id::text=sid) DESC,s.created_at DESC;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.list_own_sessions() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.list_own_sessions() TO authenticated;
CREATE FUNCTION public.list_my_login_sessions()
RETURNS TABLE(session_id uuid,device_label text,created_at timestamptz,last_refreshed_at timestamptz,is_current boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$ SELECT * FROM tradego_session_api.list_own_sessions() $$;
REVOKE ALL ON FUNCTION public.list_my_login_sessions() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_my_login_sessions() TO authenticated;
NOTIFY pgrst,'reload schema';

-- Restrictive policy is ANDed with existing owner policies; it never grants ownership.
-- Only these known application relations, not arbitrary schemas.
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['accounts','cash_transactions','mistake_tags','profiles','strategies','symbols','trade_images','trade_mistake_tags','trade_stop_history','trade_strategies','trades','trading_cycles','user_settings'] LOOP
   EXECUTE format('CREATE POLICY tradego_live_session ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT tradego_session_api.allowed())) WITH CHECK ((SELECT tradego_session_api.allowed()))',tab);
 END LOOP;
END $$;
CREATE POLICY tradego_live_session ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
 USING (bucket_id NOT IN ('trade-images','trade-reports') OR (SELECT tradego_session_api.allowed()))
 WITH CHECK (bucket_id NOT IN ('trade-images','trade-reports') OR (SELECT tradego_session_api.allowed()));
-- The two cycle wrappers call privileged internal functions; check explicitly before delegation.
-- Prefer SQL-standard parsed wrapper definitions to preserve prior private schema ACL.
-- Keep public wrappers SECURITY INVOKER. The helper asserts instead of returning false.
CREATE FUNCTION tradego_session_api.require_allowed()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=''
AS $$ BEGIN
 IF NOT tradego_session_api.allowed() THEN RAISE EXCEPTION 'Valid own session required' USING ERRCODE='42501'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.require_allowed() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.require_allowed() TO authenticated;
CREATE OR REPLACE FUNCTION public.archive_trading_cycle(p_cycle_id uuid)
RETURNS public.trading_cycles LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN CASE WHEN tradego_session_api.require_allowed() THEN tradego_private.archive_trading_cycle(p_cycle_id) END;
CREATE OR REPLACE FUNCTION public.create_trading_cycle(p_account_id uuid,p_capital_mode text,p_initial_capital numeric DEFAULT NULL,p_trade_limit integer DEFAULT NULL,p_name text DEFAULT NULL)
RETURNS public.trading_cycles LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN CASE WHEN tradego_session_api.require_allowed() THEN tradego_private.create_trading_cycle(p_account_id,p_capital_mode,p_initial_capital,p_trade_limit,p_name) END;
-- Preserve historical soft-delete behavior and close physical DELETE bypass.
REVOKE DELETE ON public.trades FROM PUBLIC,anon,authenticated;
-- Data lifecycle preflight is read-only, never grants a delete or exposes paths.
CREATE FUNCTION public.preview_trade_permanent_delete(p_trade_id uuid,p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=''
AS $$
DECLARE t public.trades%ROWTYPE; screenshots bigint;
BEGIN
 IF NOT tradego_session_api.allowed() THEN RAISE EXCEPTION 'Valid own session required' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.trades WHERE id=p_trade_id AND user_id=auth.uid();
 IF NOT FOUND OR t.deleted_at IS NULL OR t.version IS DISTINCT FROM p_expected_version OR NOT EXISTS(
   SELECT 1 FROM public.trading_cycles c WHERE c.id=t.cycle_id AND c.user_id=t.user_id AND c.status='active'
 ) THEN RAISE EXCEPTION 'Trade unavailable, not recycled, stale, or archived' USING ERRCODE='42501'; END IF;
 SELECT count(*) INTO screenshots FROM public.trade_images i WHERE i.trade_id=t.id AND i.user_id=t.user_id;
 RETURN jsonb_build_object('trade_id',t.id,'version',t.version,'screenshots',screenshots,'execute_enabled',false);
END $$;
REVOKE ALL ON FUNCTION public.preview_trade_permanent_delete(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.preview_trade_permanent_delete(uuid,integer) TO authenticated;
-- Preference for optional future TradeGo-owned mail only, not Auth verification or recovery.
ALTER TABLE public.user_settings ADD COLUMN optional_security_email boolean NOT NULL DEFAULT true;
NOTIFY pgrst,'reload schema';
