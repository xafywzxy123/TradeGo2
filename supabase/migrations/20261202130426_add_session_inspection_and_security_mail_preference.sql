-- Phase A: additive session inspection and optional mail preference; no new business RLS or revocation endpoint.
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

-- Preference for optional future TradeGo-owned mail only, not Auth verification or recovery.
ALTER TABLE public.user_settings ADD COLUMN optional_security_email boolean NOT NULL DEFAULT true;
NOTIFY pgrst,'reload schema';
